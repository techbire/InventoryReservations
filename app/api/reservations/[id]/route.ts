import { NextRequest } from "next/server";
import { apiError, json } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { releaseExpiredReservations, reservationWithDetailsPayload } from "@/lib/reservations";

type Params = {
  params: { id: string };
};

export async function GET(_request: NextRequest, { params }: Params) {
  await releaseExpiredReservations();

  const reservation = await prisma.reservation.findUnique({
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
    return apiError("NOT_FOUND", "Reservation was not found.", 404);
  }

  const confirmedUnits = await prisma.reservation.aggregate({
    where: { inventoryId: reservation.inventoryId, status: "CONFIRMED" },
    _sum: { quantity: true }
  });

  return json({
    reservation: reservationWithDetailsPayload(reservation, confirmedUnits._sum.quantity ?? 0)
  });
}
