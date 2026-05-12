import { Inventory } from "@prisma/client";
import { NextRequest } from "next/server";
import { apiError, json } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import {
  RESERVATION_TTL_SECONDS,
  findIdempotentResponse,
  hashBody,
  isUniqueConstraintError,
  releaseExpiredReservations,
  reservationWithDetailsPayload
} from "@/lib/reservations";
import { createReservationSchema } from "@/lib/validation";

export async function GET(request: NextRequest) {
  await releaseExpiredReservations();

  const status = request.nextUrl.searchParams.get("status");
  const where = status === "pending" ? { status: "PENDING" as const } : undefined;

  const reservations = await prisma.reservation.findMany({
    where,
    orderBy: { expiresAt: "asc" },
    include: {
      inventory: {
        include: {
          product: true,
          warehouse: true
        }
      }
    }
  });

  return json({
    reservations: reservations.map(reservationWithDetailsPayload),
    count: reservations.length
  });
}

export async function POST(request: NextRequest) {
  await releaseExpiredReservations();

  const body = await request.json().catch(() => null);
  const parsed = createReservationSchema.safeParse(body);

  if (!parsed.success) {
    return apiError("BAD_REQUEST", "Reservation request is invalid.", 400);
  }

  const idempotencyKey = request.headers.get("Idempotency-Key");
  const path = "/api/reservations";
  const requestHash = hashBody(parsed.data);
  const existing = await findIdempotentResponse(idempotencyKey, "POST", path, requestHash);

  if (existing) {
    return json(existing.responseBody, existing.responseCode);
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const [inventory] = await tx.$queryRaw<Inventory[]>`
        UPDATE "Inventory"
        SET "reservedUnits" = "reservedUnits" + ${parsed.data.quantity}
        WHERE "productId" = ${parsed.data.productId}
          AND "warehouseId" = ${parsed.data.warehouseId}
          AND "totalUnits" - "reservedUnits" >= ${parsed.data.quantity}
        RETURNING *
      `;

      if (!inventory) {
        return {
          responseCode: 409,
          responseBody: {
            error: {
              code: "CONFLICT",
              message: "Not enough stock is available for this product at that warehouse."
            }
          }
        };
      }

      const reservation = await tx.reservation.create({
        data: {
          inventoryId: inventory.id,
          quantity: parsed.data.quantity,
          expiresAt: new Date(Date.now() + RESERVATION_TTL_SECONDS * 1000)
        },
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
        where: { inventoryId: reservation.inventoryId, status: "CONFIRMED" },
        _sum: { quantity: true }
      });

      const responseBody = {
        reservation: reservationWithDetailsPayload(reservation, confirmedUnits._sum.quantity ?? 0)
      };

      const response = { responseCode: 201, responseBody };

      if (idempotencyKey) {
        await tx.idempotencyEntry.create({
          data: {
            key: idempotencyKey,
            method: "POST",
            path,
            requestHash,
            responseCode: response.responseCode,
            responseBody: response.responseBody,
            reservationId: reservation.id
          }
        });
      }

      return response;
    });

    return json(result.responseBody, result.responseCode);
  } catch (error) {
    if (isUniqueConstraintError(error) && idempotencyKey) {
      const stored = await findIdempotentResponse(idempotencyKey, "POST", path, requestHash);

      if (stored) {
        return json(stored.responseBody, stored.responseCode);
      }
    }

    throw error;
  }
}
