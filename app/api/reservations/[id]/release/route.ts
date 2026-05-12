import { NextRequest } from "next/server";
import { apiError, json } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { releaseExpiredReservations, reservationWithDetailsPayload } from "@/lib/reservations";

type Params = {
  params: { id: string };
};

export async function POST(_request: NextRequest, { params }: Params) {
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
      return null;
    }

    if (reservation.status !== "PENDING") {
      const confirmedUnits = await tx.reservation.aggregate({
        where: { inventoryId: reservation.inventoryId, status: "CONFIRMED" },
        _sum: { quantity: true }
      });

      return {
        responseCode: 200,
        responseBody: { reservation: reservationWithDetailsPayload(reservation, confirmedUnits._sum.quantity ?? 0) }
      };
    }

    const updatedCount = await tx.reservation.updateMany({
      where: { id: reservation.id, status: "PENDING" },
      data: {
        status: "RELEASED",
        releasedAt: new Date(),
        releaseReason: "cancelled"
      }
    });

    if (updatedCount.count === 1) {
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
      responseCode: 200,
      responseBody: { reservation: reservationWithDetailsPayload(updated, confirmedUnits._sum.quantity ?? 0) }
    };
  });

  if (!result) {
    return apiError("NOT_FOUND", "Reservation was not found.", 404);
  }

  await releaseExpiredReservations();

  return json(result.responseBody, result.responseCode);
}
