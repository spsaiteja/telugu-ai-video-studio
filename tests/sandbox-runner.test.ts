import { describe, expect, it } from "vitest";
import {
  buildEphemeralSnapshotRunOptions,
  buildSnapshotSandboxOptions,
  PINNED_FFMPEG,
  sanitizeWorkerEnv,
  SANDBOX_BASE_IMAGE,
} from "@/lib/sandbox-runner";

describe("Vercel Sandbox runner guards (OQ-03, OQ-10, OQ-11)", () => {
  it("always creates snapshot builder with persistent: false, pinned image, and expiration: 0", () => {
    const opts = buildSnapshotSandboxOptions({});
    expect(opts.persistent).toBe(false);
    expect(opts.image).toBe(SANDBOX_BASE_IMAGE);
    expect(opts.snapshotExpiration).toBe(0);
    expect(opts.architecture).toBe("amd64");
    expect(PINNED_FFMPEG.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("launches ephemeral Phase 1 runs with persistent: false and deny-all network", () => {
    const opts = buildEphemeralSnapshotRunOptions("snap_abc123", {});
    expect(opts.source).toEqual({ type: "snapshot", snapshotId: "snap_abc123" });
    expect(opts.persistent).toBe(false);
    expect(opts.networkPolicy).toBe("deny-all");
  });

  it("rejects empty snapshotId and forbidden BILLING/PAID env vars", () => {
    expect(() => buildEphemeralSnapshotRunOptions("", {})).toThrow(/snapshotId/);
    expect(() =>
      buildSnapshotSandboxOptions({ GOOGLE_BILLING_KEY: "1" }),
    ).toThrow(/Forbidden paid\/billing/);
  });

  it("blocks service-role, billing, paid, and admin secrets from entering Sandbox worker env", () => {
    expect(() =>
      sanitizeWorkerEnv({ SUPABASE_SERVICE_ROLE_KEY: "secret" }),
    ).toThrow(/forbidden env var/i);
    expect(() => sanitizeWorkerEnv({ VERCEL_TOKEN: "tok" })).toThrow(/forbidden env var/i);
    expect(() => sanitizeWorkerEnv({ ADMIN_POC_TOKEN: "adm" })).toThrow(/forbidden env var/i);
    expect(sanitizeWorkerEnv({ JOB_ID: "job-1" })).toEqual({ JOB_ID: "job-1" });
  });
});
