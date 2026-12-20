import { describe, expect, it } from "vitest";
import { ERROR_CODES, getErrorMessage } from "@/lib/errors";

describe("localized error messages", () => {
  it("provides non-empty Telugu and English copy for every error code", () => {
    for (const code of ERROR_CODES) {
      const msg = getErrorMessage(code);
      expect(msg.te.trim().length).toBeGreaterThan(0);
      expect(msg.en.trim().length).toBeGreaterThan(0);
    }
  });

  it("includes DB_PAUSED for graceful no-cron Supabase inactivity handling", () => {
    expect(ERROR_CODES).toContain("DB_PAUSED");
  });
});
