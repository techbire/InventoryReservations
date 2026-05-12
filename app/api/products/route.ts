import { releaseExpiredReservations } from "@/lib/reservations";
import { json } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export async function GET() {
  await releaseExpiredReservations();

  const products = await prisma.product.findMany({
    orderBy: { name: "asc" },
    include: {
      inventories: {
        orderBy: { warehouse: { name: "asc" } },
        include: { warehouse: true }
      }
    }
  });
  const inventoryIds = products.flatMap((product) => product.inventories.map((inventory) => inventory.id));
  const confirmedReservations = await prisma.reservation.groupBy({
    by: ["inventoryId"],
    where: {
      inventoryId: { in: inventoryIds },
      status: "CONFIRMED"
    },
    _sum: { quantity: true }
  });
  const confirmedByInventoryId = new Map(
    confirmedReservations.map((reservation) => [reservation.inventoryId, reservation._sum.quantity ?? 0])
  );

  return json({
    products: products.map((product) => ({
      id: product.id,
      sku: product.sku,
      name: product.name,
      description: product.description,
      warehouses: product.inventories.map((inventory) => ({
        inventoryId: inventory.id,
        warehouseId: inventory.warehouseId,
        warehouseCode: inventory.warehouse.code,
        warehouseName: inventory.warehouse.name,
        city: inventory.warehouse.city,
        totalUnits: inventory.totalUnits,
        reservedUnits: confirmedByInventoryId.get(inventory.id) ?? 0,
        pendingUnits: inventory.reservedUnits,
        availableUnits: Math.max(0, inventory.totalUnits - inventory.reservedUnits)
      }))
    }))
  });
}
