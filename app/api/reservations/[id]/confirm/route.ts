import { NextRequest } from "next/server";
import { apiError, json } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import {
  findIdempotentResponse,
  hashBody,
  isUniqueConstraintError,
  releaseExpiredReservations,
  reservationPayload,
  reservationWithDetailsPayload
} from "@/lib/reservations";

type Params = {
  params: { id: string };
};

export async function POST(request: NextRequest, { params }: Params) {
  const idempotencyKey = request.headers.get("Idempotency-Key");
  const path = `/api/reservations/${params.id}/confirm`;
  const requestHash = hashBody({ id: params.id });
  const existing = await findIdempotentResponse(idempotencyKey, "POST", path, requestHash);

  if (existing) {
    return json(existing.responseBody, existing.responseCode);
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const reservation = await tx.reservation.findUnique({
        where: { id: params.id },
        include: {
          inventory: {
            include: {
              product: true,
              warehouse: true
            }
          }
        }
      });

      if (!reservation) {
        return {
          responseCode: 404,
          responseBody: {
            error: { code: "NOT_FOUND", message: "Reservation was not found." }
          }
        };
      }

      if (reservation.status === "CONFIRMED") {
        const confirmedUnits = await tx.reservation.aggregate({
          where: { inventoryId: reservation.inventoryId, status: "CONFIRMED" },
          _sum: { quantity: true }
        });

        return {
          responseCode: 200,
          responseBody: { reservation: reservationWithDetailsPayload(reservation, confirmedUnits._sum.quantity ?? 0) }
        };
      }

      if (reservation.status === "RELEASED") {
        return {
          responseCode: 410,
          responseBody: {
            error: { code: "GONE", message: "This reservation has already been released." }
          }
        };
      }

      if (reservation.expiresAt <= new Date()) {
        const released = await tx.reservation.updateMany({
          where: { id: reservation.id, status: "PENDING" },
          data: {
            status: "RELEASED",
            releasedAt: new Date(),
            releaseReason: "expired"
          }
        });

        if (released.count === 1) {
          await tx.inventory.update({
            where: { id: reservation.inventoryId },
            data: { reservedUnits: { decrement: reservation.quantity } }
          });
        }

        const updated = await tx.reservation.findUniqueOrThrow({
          where: { id: reservation.id },
          include: {
            inventory: {
              include: {
                product: true,
                warehouse: true
              }
            }
          }
        });
        const confirmedUnits = await tx.reservation.aggregate({
          where: { inventoryId: updated.inventoryId, status: "CONFIRMED" },
          _sum: { quantity: true }
        });

        return {
          responseCode: 410,
          responseBody: {
            error: {
              code: "GONE",
              message: "This reservation has expired.",
              reservation: reservationWithDetailsPayload(updated, confirmedUnits._sum.quantity ?? 0)
            }
          }
        };
      }

      const updatedCount = await tx.reservation.updateMany({
        where: { id: reservation.id, status: "PENDING" },
        data: { status: "CONFIRMED", confirmedAt: new Date() }
      });

      if (updatedCount.count !== 1) {
        return {
          responseCode: 409,
          responseBody: {
            error: { code: "CONFLICT", message: "Reservation state changed. Please refresh." }
          }
        };
      }

      await tx.inventory.update({
        where: { id: reservation.inventoryId },
        data: {
          totalUnits: { decrement: reservation.quantity },
          reservedUnits: { decrement: reservation.quantity }
        }
      });

      const updated = await tx.reservation.findUniqueOrThrow({
        where: { id: reservation.id },
        include: {
          inventory: {
            include: {
              product: true,
              warehouse: true
            }
          }
        }
      });
      const confirmedUnits = await tx.reservation.aggregate({
        where: { inventoryId: updated.inventoryId, status: "CONFIRMED" },
        _sum: { quantity: true }
      });

      return {
        responseCode: 200,
        responseBody: { reservation: reservationWithDetailsPayload(updated, confirmedUnits._sum.quantity ?? 0) }
      };
    });

    if (idempotencyKey) {
      await prisma.idempotencyEntry.create({
        data: {
          key: idempotencyKey,
          method: "POST",
          path,
          requestHash,
          responseCode: result.responseCode,
          responseBody: result.responseBody,
          reservationId: params.id
        }
      });
    }

    return json(result.responseBody, result.responseCode);
  } catch (error) {
    if (isUniqueConstraintError(error) && idempotencyKey) {
      const stored = await findIdempotentResponse(idempotencyKey, "POST", path, requestHash);

      if (stored) {
        return json(stored.responseBody, stored.responseCode);
      }
    }

    throw error;
  } finally {
    await releaseExpiredReservations();
  }
}
