import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const DEFAULT_WORKER_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

export interface IssuedWorkerToken {
  plaintextToken: string;
  tokenHash: string;
  expiresAt: string;
}

export function hashWorkerToken(plaintextToken: string): string {
  return createHash("sha256").update(plaintextToken, "utf8").digest("hex");
}

/**
 * Generates an opaque per-job worker token (OQ-03).
 * Store ONLY `tokenHash` in Postgres `worker_tokens`; inject ONLY `plaintextToken`
 * into the Sandbox so the worker can call narrow SECURITY DEFINER RPCs without
 * ever possessing `SUPABASE_SERVICE_ROLE_KEY`.
 */
export function issueWorkerToken(
  ttlMs = DEFAULT_WORKER_TOKEN_TTL_MS,
  nowMs = Date.now(),
): IssuedWorkerToken {
  const plaintextToken = `wrk_${randomBytes(32).toString("base64url")}`;
  return {
    plaintextToken,
    tokenHash: hashWorkerToken(plaintextToken),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
  };
}

export function verifyWorkerTokenHash(
  suppliedPlaintext: string,
  expectedHash: string,
): boolean {
  const actualBuf = Buffer.from(hashWorkerToken(suppliedPlaintext), "hex");
  const expectedBuf = Buffer.from(expectedHash, "hex");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}
