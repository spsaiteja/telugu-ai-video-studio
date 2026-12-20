import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertNoForbiddenEnv,
  findForbiddenEnvKeys,
  getAppRuntimeConfig,
  resolveStorageBackend,
  resolveWorkerBackend,
} from "@/lib/config";

describe("runtime config & billing guards", () => {
  it("defaults to Supabase Storage, Sandbox worker, no cron, non-persistent sandbox", () => {
    const cfg = getAppRuntimeConfig({});
    expect(cfg.storageBackend).toBe("supabase");
    expect(cfg.workerBackend).toBe("sandbox");
    expect(cfg.cronEnabled).toBe(false);
    expect(cfg.sandboxPersistent).toBe(false);
  });

  it("allows replaceable storage and worker backends", () => {
    expect(resolveStorageBackend("supabase")).toBe("supabase");
    expect(resolveStorageBackend("r2")).toBe("r2");
    expect(resolveWorkerBackend("sandbox")).toBe("sandbox");
    expect(resolveWorkerBackend("gpu")).toBe("gpu");
  });

  it("rejects unsupported backends", () => {
    expect(() => resolveStorageBackend("s3-paid")).toThrow();
    expect(() => resolveWorkerBackend("lambda")).toThrow();
  });

  it("detects and refuses any env variable containing BILLING or PAID", () => {
    expect(
      findForbiddenEnvKeys({
        GEMINI_API_KEY: "ok",
        GOOGLE_BILLING_ACCOUNT: "nope",
        ALLOW_PAID_PROVIDERS: "true",
      }),
    ).toEqual(["GOOGLE_BILLING_ACCOUNT", "ALLOW_PAID_PROVIDERS"]);

    expect(() =>
      assertNoForbiddenEnv({ ENABLE_PAID_FALLBACK: "1" }),
    ).toThrow(/Forbidden paid\/billing/);
  });

  it(".env.example has zero billing/paid vars and defaults to supabase", () => {
    const envExample = readFileSync(
      path.resolve(process.cwd(), ".env.example"),
      "utf8",
    );
    const keys = envExample
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => line.split("=")[0]?.trim() ?? "");

    expect(keys.filter((k) => /(BILLING|PAID)/i.test(k))).toEqual([]);
    expect(envExample).toContain("STORAGE_BACKEND=supabase");
    expect(keys).not.toContain("CRON_SECRET");
    expect(keys).not.toContain("R2_SECRET_ACCESS_KEY");
  });
});
