# Inventory Reservations

A small Next.js App Router application for reserving inventory by product and warehouse. It uses PostgreSQL through Prisma and keeps the UI intentionally simple: a stock table, a reservation checkout page, and visible API errors.

## Stack

- Next.js App Router
- TypeScript
- Prisma with PostgreSQL
- Tailwind CSS
- Zod for request validation

## Setup

1. Create a hosted PostgreSQL database. Supabase, Neon, Railway, or any managed Postgres provider will work.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` and `DIRECT_URL`.
3. Install dependencies:

```bash
npm install
```

4. Create the schema and seed sample data:

```bash
npm run prisma:migrate
npm run prisma:seed
```

5. Start the app:

```bash
npm run dev
```

## Data Model

The important tables are:

- `Product`: SKU, name, and description.
- `Warehouse`: warehouse code, name, and city.
- `Inventory`: one row per product and warehouse. It stores on-hand stock in `totalUnits` and pending hold units in `reservedUnits`.
- `Reservation`: quantity, status (`PENDING`, `CONFIRMED`, `RELEASED`), and `expiresAt`.
- `IdempotencyEntry`: stores the response for supported idempotent endpoints.

Available stock is derived as:

```text
availableUnits = totalUnits - reservedUnits
```

When a reservation is pending, database `reservedUnits` is incremented, but the UI shows that quantity under `Pending`. The pending reservation count is separate again: it counts reservation/order records, not units.

The UI `Reserved` value means confirmed/placed order units. It is calculated from `Reservation` rows with status `CONFIRMED`. When a reservation is confirmed, the item is treated as sold, so the app decrements both `totalUnits` and the database pending hold count. When a reservation is released or expires, only the pending hold count is decremented.

## API

| Method | Path | Behavior |
| --- | --- | --- |
| `GET` | `/api/products` | Lists products with stock per warehouse. |
| `GET` | `/api/warehouses` | Lists warehouses. |
| `GET` | `/api/reservations?status=pending` | Lists pending reservations for the queue page. |
| `POST` | `/api/reservations` | Reserves units. Returns `409` when stock is unavailable. |
| `GET` | `/api/reservations/:id` | Fetches reservation details for the checkout page. |
| `POST` | `/api/reservations/:id/confirm` | Confirms a pending reservation. Returns `410` if expired. |
| `POST` | `/api/reservations/:id/release` | Releases a pending reservation early. |

## Concurrency

The reservation endpoint protects the last-unit case with one atomic PostgreSQL statement inside a Prisma transaction:

```sql
UPDATE "Inventory"
SET "reservedUnits" = "reservedUnits" + $quantity
WHERE "productId" = $productId
  AND "warehouseId" = $warehouseId
  AND "totalUnits" - "reservedUnits" >= $quantity
RETURNING *
```

Postgres takes a row lock for the update. If two clients try to reserve the final unit at the same time, one update succeeds and increments `reservedUnits`; the other sees that the condition no longer holds and gets a `409`.

Confirm and release also use conditional updates on the reservation status so the same reservation cannot be confirmed or released twice in a way that double-adjusts stock.

## Expiry

This project uses lazy cleanup on API reads and reservation creation. `releaseExpiredReservations()` runs before product reads, pending reservation reads, reservation detail reads, and before creating new reservations. It moves expired pending reservations to `RELEASED` and decrements `reservedUnits`.

The checkout page also watches the live countdown. When it reaches zero, it immediately reloads the reservation detail endpoint so the UI shows the released state and displays an expiry toast without waiting for a manual refresh.

## Idempotency

`POST /api/reservations` and `POST /api/reservations/:id/confirm` support an `Idempotency-Key` header.

The server hashes the request body, stores the original response, and returns that response on retry with the same key. If a client reuses a key with a different body, the API returns `409 IDEMPOTENCY_CONFLICT`.

The reserve endpoint stores the idempotency row in the same transaction as the inventory update and reservation insert. If the idempotency insert conflicts, the transaction rolls back and the request reads the already-stored response instead of repeating the side effect.

## Tradeoffs

- No Redis lock is used. The database row update is the source of truth and is simpler to reason about for this scope.
- There is no auth or tenant model. Those would be required before exposing this as a real multi-user service.
- The UI is a lightweight internal-product style interface. It avoids a component framework to keep the code small and easy to inspect.
