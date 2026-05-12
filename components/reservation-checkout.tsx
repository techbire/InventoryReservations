"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Toast } from "@/components/toast";

type Reservation = {
  id: string;
  status: "pending" | "confirmed" | "released";
  quantity: number;
  expiresAt: string;
  confirmedAt: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
  product?: {
    sku: string;
    name: string;
  };
  warehouse?: {
    code: string;
    name: string;
    city: string;
  };
  stock?: {
    totalUnits: number;
    reservedUnits: number;
    availableUnits: number;
  };
};

function cleanWarehouseName(name?: string) {
  return name?.replace(/\s*Fulfillment\s*$/i, "") ?? "Unknown";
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

function formatCountdown(ms: number) {
  const remaining = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;

  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function ReservationCheckout({ reservationId }: { reservationId: string }) {
  const router = useRouter();
  const expiryRefreshStarted = useRef(false);
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const [displayNow, setDisplayNow] = useState(Date.now());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<"confirm" | "release" | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const loadReservation = useCallback(async () => {
    const response = await fetch(`/api/reservations/${reservationId}`, { cache: "no-store" });
    const body = await response.json();

    if (!response.ok) {
      throw new Error(getErrorMessage(body, "Reservation could not be loaded."));
    }

    setReservation(body.reservation);
  }, [reservationId]);

  useEffect(() => {
    loadReservation()
      .catch((error) => setToast(error.message))
      .finally(() => setLoading(false));
  }, [loadReservation]);

  useEffect(() => {
    if (reservation?.status !== "pending") {
      return;
    }

    const timer = window.setInterval(() => {
      setDisplayNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [reservation?.status]);

  const expiresInMs = useMemo(() => {
    if (!reservation || reservation.status !== "pending") {
      return 0;
    }

    return new Date(reservation.expiresAt).getTime() - displayNow;
  }, [displayNow, reservation]);

  useEffect(() => {
    if (!reservation || reservation.status !== "pending" || expiryRefreshStarted.current) {
      return;
    }

    const remainingMs = new Date(reservation.expiresAt).getTime() - Date.now();

    if (remainingMs <= 0) {
      expiryRefreshStarted.current = true;
      loadReservation()
        .then(() => setToast("Reservation expired. The reserved stock was released."))
        .catch((error) => setToast(error.message));
      return;
    }

    const timer = window.setTimeout(() => {
      if (!expiryRefreshStarted.current) {
        expiryRefreshStarted.current = true;
        loadReservation()
          .then(() => setToast("Reservation expired. The reserved stock was released."))
          .catch((error) => setToast(error.message));
      }
    }, remainingMs);

    return () => window.clearTimeout(timer);
  }, [reservation, loadReservation]);

  async function submit(action: "confirm" | "release") {
    setToast(null);
    setSaving(action);

    try {
      const response = await fetch(`/api/reservations/${reservationId}/${action}`, {
        method: "POST",
        headers: action === "confirm" ? { "Idempotency-Key": crypto.randomUUID() } : undefined
      });
      const body = await response.json();

      if (!response.ok) {
        setToast(getErrorMessage(body, action === "confirm" ? "Purchase failed." : "Cancel failed."));
        await loadReservation().catch(() => undefined);
        return;
      }

      window.sessionStorage.setItem(
        "inventory-toast",
        action === "confirm" ? "Purchase confirmed." : "Reservation cancelled."
      );
      router.push("/");
    } catch {
      setToast(action === "confirm" ? "Purchase failed." : "Cancel failed.");
    } finally {
      setSaving(null);
    }
  }

  const canAct = reservation?.status === "pending";

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5">
      <Toast message={toast} tone="error" onClose={() => setToast(null)} />

      <div className="flex items-center justify-between border-b border-border pb-4">
        <div>
          <p className="text-sm font-medium text-muted">Checkout</p>
          <h1 className="mt-1 text-2xl font-semibold text-ink">Reservation details</h1>
        </div>
        <Link className="focus-ring rounded border border-border bg-white px-3 py-2 text-sm font-medium" href="/">
          Back to home
        </Link>
      </div>

      {loading ? (
        <div className="rounded border border-border bg-white p-6 text-sm text-muted">Loading reservation...</div>
      ) : reservation ? (
        <section className="rounded border border-border bg-white p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-ink">{reservation.product?.name ?? "Reserved item"}</h2>
              <p className="text-sm text-muted">{reservation.product?.sku ?? reservation.id}</p>
            </div>
            <span className="rounded border border-border px-3 py-1 text-sm font-medium capitalize">
              {reservation.status}
            </span>
          </div>

          <dl className="mt-6 grid gap-4 sm:grid-cols-3">
            <div className="rounded border border-border p-4">
              <dt className="text-sm text-muted">Quantity</dt>
              <dd className="mt-1 text-xl font-semibold">{reservation.quantity}</dd>
            </div>
            <div className="rounded border border-border p-4">
              <dt className="text-sm text-muted">Expires in</dt>
              <dd className="mt-1 text-xl font-semibold">{formatCountdown(expiresInMs)}</dd>
            </div>
            <div className="rounded border border-border p-4">
              <dt className="text-sm text-muted">Region</dt>
              <dd className="mt-1 text-base font-semibold">{cleanWarehouseName(reservation.warehouse?.name)}</dd>
              <dd className="text-sm text-muted">{reservation.warehouse?.city ?? "Unknown"}</dd>
            </div>
          </dl>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button
              className="focus-ring rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:bg-slate-300"
              disabled={!canAct || saving !== null}
              onClick={() => submit("confirm")}
            >
              {saving === "confirm" ? "Confirming" : "Confirm purchase"}
            </button>
            <button
              className="focus-ring rounded border border-border bg-white px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:text-slate-400"
              disabled={!canAct || saving !== null}
              onClick={() => submit("release")}
            >
              {saving === "release" ? "Cancelling" : "Cancel"}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
