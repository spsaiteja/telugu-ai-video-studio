import type { Sandbox } from "@vercel/sandbox";
import { assertNoForbiddenEnv } from "@/lib/config";

export const SANDBOX_BASE_IMAGE = "vercel/sandbox/python:3.14" as const;
export const SANDBOX_ARCHITECTURE = "amd64" as const;
export const DEFAULT_SANDBOX_VCPUS = 2;
export const DEFAULT_SANDBOX_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Pinned static FFmpeg build for Phase 1 snapshot reproducibility (OQ-11).
 * Release 7.0.2 includes static libass 0.17.3 + libharfbuzz 3.1.1 + libx264.
 */
export const PINNED_FFMPEG = {
  version: "7.0.2",
  url: "https://johnvansickle.com/ffmpeg/releases/ffmpeg-7.0.2-amd64-static.tar.xz",
  sha256: "abda8d77ce8309141f83ab8edf0596834087c52467f6badf376a6a2a4c87cf67",
} as const;

export const PINNED_NOTO_TELUGU_FONT = {
  family: "Noto Sans Telugu",
  url: "https://github.com/google/fonts/raw/main/ofl/notosanstelugu/NotoSansTelugu%5Bwdth%2Cwght%5D.ttf",
  filename: "NotoSansTelugu.ttf",
} as const;

type SandboxCreateArg = NonNullable<Parameters<typeof Sandbox.create>[0]>;

/**
 * Optional explicit access-token credentials for Vercel Sandbox when OIDC is unavailable.
 * Returns empty object when using Vercel's built-in OIDC auth.
 */
export function resolveSandboxCredentials(
  env: Record<string, string | undefined> = process.env,
): { token: string; teamId: string; projectId: string } | Record<string, never> {
  const token = env.VERCEL_TOKEN?.trim();
  const teamId = env.VERCEL_TEAM_ID?.trim();
  const projectId = env.VERCEL_PROJECT_ID?.trim();
  if (token && teamId && projectId) {
    return { token, teamId, projectId };
  }
  return {};
}

/**
 * Returns strictly validated creation options for building a snapshot.
 * Enforces owner decision OQ-10: `persistent: false` to protect Hobby 15 GB lifetime quota.
 */
export function buildSnapshotSandboxOptions(
  env: Record<string, string | undefined> = process.env,
): SandboxCreateArg {
  assertNoForbiddenEnv(env);
  const vcpus = Math.min(Math.max(Number(env.SANDBOX_VCPUS ?? DEFAULT_SANDBOX_VCPUS) || 2, 1), 4);
  return {
    image: SANDBOX_BASE_IMAGE,
    architecture: SANDBOX_ARCHITECTURE,
    persistent: false,
    resources: { vcpus },
    timeout: 15 * 60 * 1000,
    snapshotExpiration: 0,
    ...resolveSandboxCredentials(env),
  };
}

/**
 * Returns strictly validated creation options for ephemeral Phase 1 proof sandboxes.
 * - `persistent: false` (OQ-10)
 * - `networkPolicy: "deny-all"` (Phase 1 smoke & Piper TTS need ZERO outbound network!)
 * - Zero secrets / zero `SUPABASE_SERVICE_ROLE_KEY` injected (OQ-03)
 */
export function buildEphemeralSnapshotRunOptions(
  snapshotId: string,
  env: Record<string, string | undefined> = process.env,
  timeoutMs = DEFAULT_SANDBOX_TIMEOUT_MS,
): SandboxCreateArg {
  assertNoForbiddenEnv(env);
  if (!snapshotId || !snapshotId.trim()) {
    throw new Error("Active snapshotId is required to launch an ephemeral Sandbox.");
  }
  const vcpus = Math.min(Math.max(Number(env.SANDBOX_VCPUS ?? DEFAULT_SANDBOX_VCPUS) || 2, 1), 4);
  return {
    source: { type: "snapshot", snapshotId: snapshotId.trim() },
    persistent: false,
    resources: { vcpus },
    timeout: Math.min(timeoutMs, 40 * 60 * 1000),
    networkPolicy: "deny-all",
    ...resolveSandboxCredentials(env),
  };
}

export function sanitizeWorkerEnv(
  requested: Record<string, string>,
): Record<string, string> {
  const blockedKeyPattern = /(SERVICE_ROLE|BILLING|PAID|VERCEL_TOKEN|ADMIN_POC_TOKEN)/i;
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(requested)) {
    if (blockedKeyPattern.test(key)) {
      throw new Error(`Refusing to pass forbidden env var "${key}" into Sandbox worker.`);
    }
    clean[key] = value;
  }
  return clean;
}
