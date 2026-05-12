import { NextResponse } from "next/server";

export type ApiErrorCode =
  | "BAD_REQUEST"
  | "NOT_FOUND"
  | "CONFLICT"
  | "GONE"
  | "IDEMPOTENCY_CONFLICT";

export function json<T>(body: T, status = 200) {
  return NextResponse.json(body, { status });
}

export function apiError(code: ApiErrorCode, message: string, status: number) {
  return json({ error: { code, message } }, status);
}
