import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const SNAPSHOT_FLAG_KEY = "sandbox_snapshot_id";

export interface ActiveSnapshotRecord {
  snapshotId: string;
  updatedAt?: string;
  source: "database" | "env";
  metadata?: Record<string, unknown>;
}

/**
 * Minimal Supabase client factory for server-only DB flag reads/writes.
 * Handles inactive/paused Supabase projects gracefully (OQ-01: no cron dependency).
 */
export function createServerFlagsClient(
  env: Record<string, string | undefined> = process.env,
): SupabaseClient | null {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return null;
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function isLikelyPausedDatabaseError(err: unknown): boolean {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err);
  return /ECONNREFUSED|ENOTFOUND|fetch failed|503|54000|paused|Project is paused|timeout/i.test(
    message,
  );
}

/**
 * Reads the active Sandbox snapshot ID from `app_flags` (owner decision OQ-10).
 * Falls back to `SANDBOX_SNAPSHOT_ID` env var only if DB is not yet seeded.
 */
export async function getActiveSnapshotId(
  client: SupabaseClient | null = createServerFlagsClient(),
  env: Record<string, string | undefined> = process.env,
): Promise<ActiveSnapshotRecord | null> {
  if (client) {
    const { data, error } = await client
      .from("app_flags")
      .select("value, updated_at")
      .eq("key", SNAPSHOT_FLAG_KEY)
      .maybeSingle();

    if (error) {
      if (isLikelyPausedDatabaseError(error)) {
        throw new Error("DB_PAUSED");
      }
      throw new Error(`Failed reading ${SNAPSHOT_FLAG_KEY}: ${error.message}`);
    }

    const value = data?.value as { snapshot_id?: string; [k: string]: unknown } | null;
    if (value?.snapshot_id && typeof value.snapshot_id === "string") {
      return {
        snapshotId: value.snapshot_id,
        updatedAt: data?.updated_at as string | undefined,
        source: "database",
        metadata: value,
      };
    }
  }

  const fallback = env.SANDBOX_SNAPSHOT_ID?.trim();
  if (fallback) {
    return { snapshotId: fallback, source: "env" };
  }

  return null;
}

/**
 * Saves the newly built active Sandbox snapshot ID into `app_flags` (OQ-10),
 * avoiding Vercel redeploys whenever snapshots are rebuilt.
 */
export async function setActiveSnapshotId(
  snapshotId: string,
  metadata: Record<string, unknown> = {},
  client: SupabaseClient | null = createServerFlagsClient(),
): Promise<{ storedInDatabase: boolean }> {
  if (!client) {
    return { storedInDatabase: false };
  }

  const { error } = await client.from("app_flags").upsert(
    {
      key: SNAPSHOT_FLAG_KEY,
      value: {
        ...metadata,
        snapshot_id: snapshotId,
      },
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" },
  );

  if (error) {
    if (isLikelyPausedDatabaseError(error)) {
      throw new Error("DB_PAUSED");
    }
    throw new Error(`Failed saving ${SNAPSHOT_FLAG_KEY}: ${error.message}`);
  }

  return { storedInDatabase: true };
}
