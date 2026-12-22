import { describe, expect, it } from "vitest";
import { hashWorkerToken, issueWorkerToken, verifyWorkerTokenHash } from "@/lib/worker-token";

describe("least-privilege worker tokens (OQ-03)", () => {
  it("issues opaque token and stores only matching SHA-256 hash", () => {
    const issued = issueWorkerToken(60_000, Date.parse("2026-12-22T00:00:00Z"));
    expect(issued.plaintextToken.startsWith("wrk_")).toBe(true);
    expect(issued.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(issued.tokenHash).not.toBe(issued.plaintextToken);
    expect(hashWorkerToken(issued.plaintextToken)).toBe(issued.tokenHash);
    expect(issued.expiresAt).toBe("2026-12-22T00:01:00.000Z");
  });

  it("verifies token hash in constant time and rejects mismatches", () => {
    const issued = issueWorkerToken();
    expect(verifyWorkerTokenHash(issued.plaintextToken, issued.tokenHash)).toBe(true);
    expect(verifyWorkerTokenHash("wrk_wrong_token", issued.tokenHash)).toBe(false);
  });
});
