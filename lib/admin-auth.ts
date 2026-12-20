import { timingSafeEqual } from "node:crypto";

export interface AuthCheckResult {
  ok: boolean;
  status: number;
  error?: string;
}

/**
 * Fail-closed admin guard for Phase 1 POC routes.
 * Requires server-only `ADMIN_POC_TOKEN` env var and exact Bearer token match
 * using constant-time comparison. Never exposes unauthenticated admin endpoints.
 */
export function verifyAdminPocToken(
  authHeader: string | null,
  env: Record<string, string | undefined> = process.env,
): AuthCheckResult {
  const expected = env.ADMIN_POC_TOKEN?.trim();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: "ADMIN_POC_TOKEN is not configured on the server.",
    };
  }

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      status: 401,
      error: "Missing Bearer authorization token.",
    };
  }

  const supplied = authHeader.slice("Bearer ".length).trim();
  if (!supplied) {
    return {
      ok: false,
      status: 401,
      error: "Empty Bearer authorization token.",
    };
  }

  const expectedBuf = Buffer.from(expected, "utf8");
  const suppliedBuf = Buffer.from(supplied, "utf8");
  if (
    expectedBuf.length !== suppliedBuf.length ||
    !timingSafeEqual(expectedBuf, suppliedBuf)
  ) {
    return {
      ok: false,
      status: 403,
      error: "Invalid admin token.",
    };
  }

  return { ok: true, status: 200 };
}
