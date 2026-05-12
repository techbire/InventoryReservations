"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Toast } from "@/components/toast";

type WarehouseStock = {
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  city: string;
  totalUnits: number;
  reservedUnits: number;
  pendingUnits: number;
  availableUnits: number;
};

type Product = {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  warehouses: WarehouseStock[];
};

type ProductsResponse = {
  products: Product[];
};

type ReservationsResponse = {
  count: number;
};

function cleanWarehouseName(name: string) {
  return name.replace(/\s*Fulfillment\s*$/i, "");
}

function getErrorMessage(body: unknown, fallback: string) {
  if (
    body &&
    typeof body === "object" &&
    "error" in body &&
    body.error &&
    typeof body.error === "object" &&
    "message" in body.error &&
    typeof body.error.message === "string"
  ) {
    return body.error.message;
  }

  return fallback;
}

export function ProductList() {
  const router = useRouter();
  const [products, setProducts] = useState<Product[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reservingKey, setReservingKey] = useState<string | null>(null);
  const reservingKeyRef = useRef<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<"info" | "error" | "success">("info");

  const showToast = useCallback((message: string, tone: "info" | "error" | "success" = "info") => {
    setToast(message);
    setToastTone(tone);
  }, []);

  const loadDashboard = useCallback(async () => {
    const [productsResponse, reservationsResponse] = await Promise.all([
      fetch("/api/products", { cache: "no-store" }),
      fetch("/api/reservations?status=pending", { cache: "no-store" })
    ]);
    const productsBody = await productsResponse.json();
    const reservationsBody = await reservationsResponse.json();

    if (!productsResponse.ok) {
      throw new Error(getErrorMessage(productsBody, "Could not load products."));
    }

    if (!reservationsResponse.ok) {
      throw new Error(getErrorMessage(reservationsBody, "Could not load pending reservations."));
    }

    if (reservingKeyRef.current !== null) {
      return;
    }

    setProducts((productsBody as ProductsResponse).products);
    setPendingCount((reservationsBody as ReservationsResponse).count);
  }, []);

  useEffect(() => {
    const notice = window.sessionStorage.getItem("inventory-toast");

    if (notice) {
      showToast(notice, "success");
      window.sessionStorage.removeItem("inventory-toast");
    }

    loadDashboard()
      .catch((error) => showToast(error.message, "error"))
      .finally(() => setLoading(false));
  }, [loadDashboard, showToast]);

  useEffect(() => {
    if (reservingKey !== null) {
      return;
    }

    const timer = window.setInterval(() => {
      loadDashboard().catch((error) => showToast(error.message, "error"));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [loadDashboard, showToast, reservingKey]);

  const totals = useMemo(
    () =>
      products.reduce(
        (summary, product) => {
          for (const stock of product.warehouses) {
            summary.onHand += stock.totalUnits;
            summary.reserved += stock.reservedUnits;
            summary.pendingUnits += stock.pendingUnits;
            summary.available += stock.availableUnits;
          }

          return summary;
        },
        { onHand: 0, reserved: 0, pendingUnits: 0, available: 0 }
      ),
    [products]
  );

  function applyReservedChange(productId: string, warehouseId: string, reservedUnitDelta: number, pendingOrderDelta: number) {
    setProducts((currentProducts) =>
      currentProducts.map((product) => {
        if (product.id !== productId) {
          return product;
        }

        return {
          ...product,
          warehouses: product.warehouses.map((warehouse) => {
            if (warehouse.warehouseId !== warehouseId) {
              return warehouse;
            }

            return {
              ...warehouse,
              pendingUnits: Math.max(0, warehouse.pendingUnits + reservedUnitDelta),
              availableUnits: Math.max(0, warehouse.availableUnits - reservedUnitDelta)
            };
          })
        };
      })
    );
    setPendingCount((currentCount) => Math.max(0, currentCount + pendingOrderDelta));
  }

  async function reserve(productId: string, stock: WarehouseStock) {
    const key = `${productId}:${stock.warehouseId}`;
    setToast(null);
    reservingKeyRef.current = key;
    setReservingKey(key);
    applyReservedChange(productId, stock.warehouseId, 1, 1);

    try {
      const response = await fetch("/api/reservations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID()
        },
        body: JSON.stringify({
          productId,
          warehouseId: stock.warehouseId,
          quantity: 1
        })
      });
      const body = await response.json();

      if (!response.ok) {
        showToast(getErrorMessage(body, "Reservation failed."), "error");
        applyReservedChange(productId, stock.warehouseId, -1, -1);
        reservingKeyRef.current = null;
        await loadDashboard();
        return;
      }

      reservingKeyRef.current = null;
      await loadDashboard();
      router.push(`/reservations/${body.reservation.id}`);
    } catch {
      applyReservedChange(productId, stock.warehouseId, -1, -1);
      showToast("Reservation failed. Please try again.", "error");
      reservingKeyRef.current = null;
      await loadDashboard().catch(() => undefined);
    } finally {
      reservingKeyRef.current = null;
      setReservingKey(null);
    }
  }

  return (
    <div className="space-y-6">
      <Toast message={toast} tone={toastTone} onClose={() => setToast(null)} />

      <header className="flex flex-col gap-3 border-b border-border pb-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm font-medium text-muted">Inventory</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-normal text-ink">Available products</h1>
          </div>
          <Link
            className="focus-ring rounded border border-border bg-white px-3 py-2 text-sm font-medium"
            href="/reservations"
          >
            Complete Pending Reservations
          </Link>
        </div>

        <div className="grid gap-3 sm:grid-cols-5">
          <div className="rounded border border-border bg-white px-4 py-3 text-sm">
            <span className="block text-muted">On hand</span>
            <strong className="text-ink">{loading ? "..." : totals.onHand}</strong>
          </div>
          <div className="rounded border border-border bg-white px-4 py-3 text-sm">
            <span className="block text-muted">Reserved</span>
            <strong className="text-ink">{loading ? "..." : totals.reserved}</strong>
          </div>
          <div className="rounded border border-border bg-white px-4 py-3 text-sm">
            <span className="block text-muted">Pending units</span>
            <strong className="text-ink">{loading ? "..." : totals.pendingUnits}</strong>
          </div>
          
          <div className="rounded border border-border bg-white px-4 py-3 text-sm">
            <span className="block text-muted">Available</span>
            <strong className="text-ink">{loading ? "..." : totals.available}</strong>
          </div>
        </div>
      </header>

      {loading ? (
        <div className="rounded border border-border bg-white p-6 text-sm text-muted">Loading products...</div>
      ) : (
        <div className="grid gap-4">
          {products.map((product) => (
            <section key={product.id} className="rounded border border-border bg-white p-5">
              <div>
                <h2 className="text-lg font-semibold text-ink">{product.name}</h2>
                <p className="text-sm text-muted">
                  {product.sku}
                  {product.description ? ` - ${product.description}` : ""}
                </p>
              </div>

              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase tracking-normal text-muted">
                      <th className="py-2 pr-4 font-semibold">Region</th>
                      <th className="py-2 pr-4 font-semibold">City</th>
                      <th className="py-2 pr-4 font-semibold">On hand</th>
                      <th className="py-2 pr-4 font-semibold">Reserved</th>
                      <th className="py-2 pr-4 font-semibold">Pending</th>
                      <th className="py-2 pr-4 font-semibold">Available</th>
                      <th className="py-2 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {product.warehouses.map((stock) => {
                      const key = `${product.id}:${stock.warehouseId}`;
                      const disabled = stock.availableUnits <= 0 || reservingKey === key;

                      return (
                        <tr key={stock.warehouseId} className="border-b border-slate-100 last:border-b-0">
                          <td className="py-3 pr-4 font-medium text-ink">{cleanWarehouseName(stock.warehouseName)}</td>
                          <td className="py-3 pr-4 text-muted">{stock.city}</td>
                          <td className="py-3 pr-4">{stock.totalUnits}</td>
                          <td className="py-3 pr-4">{stock.reservedUnits}</td>
                          <td className="py-3 pr-4">{stock.pendingUnits}</td>
                          <td className="py-3 pr-4 font-semibold">{stock.availableUnits}</td>
                          <td className="py-3 text-right">
                            <button
                              className="focus-ring rounded bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:bg-slate-300"
                              disabled={disabled}
                              onClick={() => reserve(product.id, stock)}
                            >
                              {reservingKey === key ? "Creating" : "Reserve"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
