import { describe, expect, it } from "vitest";
import { verifyAdminPocToken } from "@/lib/admin-auth";

describe("verifyAdminPocToken (fail-closed admin guard)", () => {
  it("returns 503 when ADMIN_POC_TOKEN is not configured", () => {
    const res = verifyAdminPocToken("Bearer secret", {});
    expect(res.ok).toBe(false);
    expect(res.status).toBe(503);
  });

  it("returns 401 when Authorization header is missing or malformed", () => {
    expect(verifyAdminPocToken(null, { ADMIN_POC_TOKEN: "abc123" }).status).toBe(401);
    expect(verifyAdminPocToken("Basic abc123", { ADMIN_POC_TOKEN: "abc123" }).status).toBe(401);
    expect(verifyAdminPocToken("Bearer   ", { ADMIN_POC_TOKEN: "abc123" }).status).toBe(401);
  });

  it("returns 403 for wrong tokens (including length mismatch)", () => {
    expect(verifyAdminPocToken("Bearer wrong", { ADMIN_POC_TOKEN: "abc123" }).status).toBe(403);
    expect(verifyAdminPocToken("Bearer abc124", { ADMIN_POC_TOKEN: "abc123" }).status).toBe(403);
  });

  it("accepts exact matching Bearer token", () => {
    const res = verifyAdminPocToken("Bearer super-secret-token", {
      ADMIN_POC_TOKEN: "super-secret-token",
    });
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
  });
});
