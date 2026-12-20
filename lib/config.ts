export const ALLOWED_STORAGE_BACKENDS = ["supabase", "r2"] as const;
export type StorageBackend = (typeof ALLOWED_STORAGE_BACKENDS)[number];

export const ALLOWED_WORKER_BACKENDS = ["sandbox", "gpu"] as const;
export type WorkerBackend = (typeof ALLOWED_WORKER_BACKENDS)[number];

const FORBIDDEN_ENV_PATTERN = /(BILLING|PAID)/i;

export interface AppRuntimeConfig {
  storageBackend: StorageBackend;
  workerBackend: WorkerBackend;
  cronEnabled: false;
  sandboxPersistent: false;
  commitSha: string;
  environment: string;
}

/**
 * Hard guard: refuses any environment variable whose name implies billing or paid fallback.
 * Enforces owner decision: zero paid APIs, zero automatic paid fallback.
 */
export function findForbiddenEnvKeys(
  env: Record<string, string | undefined>,
): string[] {
  return Object.keys(env).filter((key) => FORBIDDEN_ENV_PATTERN.test(key));
}

export function assertNoForbiddenEnv(
  env: Record<string, string | undefined> = process.env,
): void {
  const forbidden = findForbiddenEnvKeys(env);
  if (forbidden.length > 0) {
    throw new Error(
      `Forbidden paid/billing environment variable(s) detected: ${forbidden.join(", ")}`,
    );
  }
}

export function resolveStorageBackend(raw?: string): StorageBackend {
  // OQ-09 owner decision: default to Supabase Storage (no credit card required for MVP).
  if (!raw || raw.trim() === "") {
    return "supabase";
  }
  const normalized = raw.trim().toLowerCase();
  if ((ALLOWED_STORAGE_BACKENDS as readonly string[]).includes(normalized)) {
    return normalized as StorageBackend;
  }
  throw new Error(
    `Unsupported STORAGE_BACKEND "${raw}". Allowed: ${ALLOWED_STORAGE_BACKENDS.join(", ")}`,
  );
}

export function resolveWorkerBackend(raw?: string): WorkerBackend {
  if (!raw || raw.trim() === "") {
    return "sandbox";
  }
  const normalized = raw.trim().toLowerCase();
  if ((ALLOWED_WORKER_BACKENDS as readonly string[]).includes(normalized)) {
    return normalized as WorkerBackend;
  }
  throw new Error(
    `Unsupported WORKER_BACKEND "${raw}". Allowed: ${ALLOWED_WORKER_BACKENDS.join(", ")}`,
  );
}

export function getAppRuntimeConfig(
  env: Record<string, string | undefined> = process.env,
): AppRuntimeConfig {
  assertNoForbiddenEnv(env);
  return {
    storageBackend: resolveStorageBackend(env.STORAGE_BACKEND),
    workerBackend: resolveWorkerBackend(env.WORKER_BACKEND),
    // OQ-01 owner decision: no cron dependency.
    cronEnabled: false,
    // OQ-10 owner decision: always use non-persistent Vercel Sandboxes.
    sandboxPersistent: false,
    commitSha:
      env.VERCEL_GIT_COMMIT_SHA ??
      env.GITHUB_SHA ??
      env.NEXT_PUBLIC_APP_COMMIT_SHA ??
      "local-dev",
    environment: env.VERCEL_ENV ?? env.NODE_ENV ?? "development",
  };
}
