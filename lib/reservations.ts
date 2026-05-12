import { Prisma, Product, Reservation, ReservationStatus, Warehouse } from "@prisma/client";
import { createHash } from "crypto";
import { prisma } from "@/lib/prisma";

export const RESERVATION_TTL_SECONDS = 5 * 60;

export type StoredResponse = {
  responseCode: number;
  responseBody: Prisma.InputJsonValue;
};

export function hashBody(body: unknown) {
  return createHash("sha256").update(JSON.stringify(body ?? {})).digest("hex");
}

export async function findIdempotentResponse(
  key: string | null,
  method: string,
  path: string,
  requestHash: string
) {
  if (!key) {
    return null;
  }

  const entry = await prisma.idempotencyEntry.findUnique({
    where: { key_method_path: { key, method, path } }
  });

  if (!entry) {
    return null;
  }

  if (entry.requestHash !== requestHash) {
    return {
      responseCode: 409,
      responseBody: {
        error: {
          code: "IDEMPOTENCY_CONFLICT",
          message: "This Idempotency-Key was already used with a different request body."
        }
      }
    };
  }

  return {
    responseCode: entry.responseCode,
    responseBody: entry.responseBody
  };
}

export async function storeIdempotentResponse(
  key: string | null,
  method: string,
  path: string,
  requestHash: string,
  response: StoredResponse,
  reservationId?: string
) {
  if (!key) {
    return;
  }

  await prisma.idempotencyEntry.create({
    data: {
      key,
      method,
      path,
      requestHash,
      responseCode: response.responseCode,
      responseBody: response.responseBody,
      reservationId
    }
  });
}

export function isUniqueConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function releaseExpiredReservations() {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      WITH expired AS (
        UPDATE "Reservation"
        SET "status" = ${ReservationStatus.RELEASED}::"ReservationStatus",
            "releasedAt" = NOW(),
            "releaseReason" = 'expired'
        WHERE "status" = ${ReservationStatus.PENDING}::"ReservationStatus"
          AND "expiresAt" <= NOW()
        RETURNING "inventoryId", "quantity"
      ),
      totals AS (
        SELECT "inventoryId", SUM("quantity")::int AS "quantity"
        FROM expired
        GROUP BY "inventoryId"
      )
      UPDATE "Inventory" AS inventory
      SET "reservedUnits" = GREATEST(0, inventory."reservedUnits" - totals."quantity")
      FROM totals
      WHERE inventory."id" = totals."inventoryId"
    `;
  });
}

export function reservationPayload(reservation: Reservation) {
  return {
    id: reservation.id,
    status: reservation.status.toLowerCase(),
    quantity: reservation.quantity,
    expiresAt: reservation.expiresAt.toISOString(),
    confirmedAt: reservation.confirmedAt?.toISOString() ?? null,
    releasedAt: reservation.releasedAt?.toISOString() ?? null,
    releaseReason: reservation.releaseReason
  };
}

export function reservationWithDetailsPayload(
  reservation: Reservation & {
    inventory: {
      id: string;
      totalUnits: number;
      reservedUnits: number;
      product: Product;
      warehouse: Warehouse;
    };
  },
  confirmedUnits = 0
) {
  return {
    ...reservationPayload(reservation),
    product: {
      id: reservation.inventory.product.id,
      sku: reservation.inventory.product.sku,
      name: reservation.inventory.product.name
    },
    warehouse: {
      id: reservation.inventory.warehouse.id,
      code: reservation.inventory.warehouse.code,
      name: reservation.inventory.warehouse.name,
      city: reservation.inventory.warehouse.city
    },
    stock: {
      inventoryId: reservation.inventory.id,
      totalUnits: reservation.inventory.totalUnits,
      reservedUnits: confirmedUnits,
      pendingUnits: reservation.inventory.reservedUnits,
      availableUnits: Math.max(0, reservation.inventory.totalUnits - reservation.inventory.reservedUnits)
    }
  };
}
