"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Toast } from "@/components/toast";

type Reservation = {
  id: string;
  status: "pending" | "confirmed" | "released";
  quantity: number;
  expiresAt: string;
  product: {
    sku: string;
    name: string;
  };
  warehouse: {
    name: string;
    city: string;
  };
};

type ReservationsResponse = {
  reservations: Reservation[];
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

function formatCountdown(expiresAt: string, now: number) {
  const remaining = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;

  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function PendingReservations() {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [displayNow, setDisplayNow] = useState(Date.now());
  const [toast, setToast] = useState<string | null>(null);
  const releasedExpiredReservations = useRef(new Set<string>());

  const loadReservations = useCallback(async () => {
    const response = await fetch("/api/reservations?status=pending", { cache: "no-store" });
    const body = await response.json();

    if (!response.ok) {
      throw new Error(getErrorMessage(body, "Could not load pending reservations."));
    }

    setReservations((body as ReservationsResponse).reservations);
  }, []);

  const releaseReservation = useCallback(async (reservationId: string) => {
    const response = await fetch(`/api/reservations/${reservationId}/release`, {
      method: "POST"
    });
    const body = await response.json();

    if (!response.ok) {
      throw new Error(getErrorMessage(body, "Could not release expired reservation."));
    }

    return body.reservation as Reservation;
  }, []);

  useEffect(() => {
    loadReservations()
      .catch((error) => setToast(error.message))
      .finally(() => setLoading(false));
  }, [loadReservations]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setDisplayNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timeouts = reservations.map((reservation) => {
      if (releasedExpiredReservations.current.has(reservation.id)) {
        return null;
      }

      const remainingMs = new Date(reservation.expiresAt).getTime() - Date.now();

      const release = () => {
        if (releasedExpiredReservations.current.has(reservation.id)) return;
        releasedExpiredReservations.current.add(reservation.id);

        releaseReservation(reservation.id)
          .then(() => {
            setReservations((current) => current.filter((r) => r.id !== reservation.id));
            setToast("Expired reservations were released.");
          })
          .catch((error) => {
            releasedExpiredReservations.current.delete(reservation.id);
            setToast(error instanceof Error ? error.message : "Could not release expired reservation.");
          });
      };

      if (remainingMs <= 0) {
        release();
        return null;
      }

      return window.setTimeout(release, remainingMs);
    });

    return () => {
      timeouts.forEach((t) => t && window.clearTimeout(t));
    };
  }, [reservations, releaseReservation]);

  const reservedUnits = useMemo(
    () => reservations.reduce((sum, reservation) => sum + reservation.quantity, 0),
    [reservations]
  );

  return (
    <div className="space-y-6">
      <Toast message={toast} tone="error" onClose={() => setToast(null)} />

      <header className="flex flex-col gap-3 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-muted">Checkout queue</p>
          <h1 className="mt-1 text-3xl font-semibold text-ink">Pending reservations</h1>
        </div>
        <Link className="focus-ring rounded border border-border bg-white px-3 py-2 text-sm font-medium" href="/">
          Back to home
        </Link>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded border border-border bg-white px-4 py-3">
          <span className="block text-sm text-muted">Pending reservations</span>
          <strong className="text-xl text-ink">{loading ? "..." : reservations.length}</strong>
        </div>
        <div className="rounded border border-border bg-white px-4 py-3">
          <span className="block text-sm text-muted">Pending units</span>
          <strong className="text-xl text-ink">{loading ? "..." : reservedUnits}</strong>
        </div>
      </div>

      {loading ? (
        <div className="rounded border border-border bg-white p-6 text-sm text-muted">Loading reservations...</div>
      ) : reservations.length === 0 ? (
        <div className="rounded border border-border bg-white p-6 text-sm text-muted">No pending reservations.</div>
      ) : (
        <div className="overflow-x-auto rounded border border-border bg-white">
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase text-muted">
                <th className="px-4 py-3 font-semibold">Product</th>
                <th className="px-4 py-3 font-semibold">Region</th>
                <th className="px-4 py-3 font-semibold">Qty</th>
                <th className="px-4 py-3 font-semibold">Time left</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody>
              {reservations.map((reservation) => (
                <tr key={reservation.id} className="border-b border-slate-100 last:border-b-0">
                  <td className="px-4 py-3">
                    <div className="font-medium text-ink">{reservation.product.name}</div>
                    <div className="text-xs text-muted">{reservation.product.sku}</div>
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {cleanWarehouseName(reservation.warehouse.name)}, {reservation.warehouse.city}
                  </td>
                  <td className="px-4 py-3">{reservation.quantity}</td>
                  <td className="px-4 py-3 font-semibold">{formatCountdown(reservation.expiresAt, displayNow)}</td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      className="focus-ring rounded bg-slate-900 px-3 py-2 text-sm font-medium text-white"
                      href={`/reservations/${reservation.id}`}
                    >
                      Complete reservation
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
