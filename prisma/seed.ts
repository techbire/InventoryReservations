import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  await prisma.idempotencyEntry.deleteMany();
  await prisma.reservation.deleteMany();

  const [north, west, south] = await Promise.all([
    prisma.warehouse.upsert({
      where: { code: "NORTH" },
      update: { name: "North", city: "Delhi" },
      create: { code: "NORTH", name: "North", city: "Delhi" }
    }),
    prisma.warehouse.upsert({
      where: { code: "WEST" },
      update: { name: "West", city: "Delhi" },
      create: { code: "WEST", name: "West", city: "Delhi" }
    }),
    prisma.warehouse.upsert({
      where: { code: "SOUTH" },
      update: { name: "South", city: "Delhi" },
      create: { code: "SOUTH", name: "South", city: "Delhi" }
    })
  ]);

  const products = await Promise.all([
    prisma.product.upsert({
      where: { sku: "GLUCO-MON-01" },
      update: {},
      create: {
        sku: "GLUCO-MON-01",
        name: "Glucose Monitor",
        description: "Bluetooth-enabled monitor kit"
      }
    }),
    prisma.product.upsert({
      where: { sku: "PULSE-OX-02" },
      update: {},
      create: {
        sku: "PULSE-OX-02",
        name: "Pulse Oximeter",
        description: "Compact fingertip oxygen reader"
      }
    }),
    prisma.product.upsert({
      where: { sku: "BP-CUFF-03" },
      update: {},
      create: {
        sku: "BP-CUFF-03",
        name: "Blood Pressure Cuff",
        description: "Upper-arm cuff with digital display"
      }
    })
  ]);

  const stocks = [
    [products[0].id, north.id, 8],
    [products[0].id, west.id, 2],
    [products[1].id, north.id, 4],
    [products[1].id, south.id, 6],
    [products[2].id, west.id, 5],
    [products[2].id, south.id, 3]
  ] as const;

  for (const [productId, warehouseId, totalUnits] of stocks) {
    await prisma.inventory.upsert({
      where: { productId_warehouseId: { productId, warehouseId } },
      update: { totalUnits, reservedUnits: 0 },
      create: { productId, warehouseId, totalUnits, reservedUnits: 0 }
    });
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
