import { NextResponse } from "next/server";
import {
  DEFAULT_RETENTION_DAYS,
  selectExpiredAssetsForCleanup,
  type MediaAssetCandidate,
} from "@/lib/cleanup";
import { logSafe } from "@/lib/safe-log";
import { DEFAULT_MEDIA_BUCKET } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

/**
 * Manual admin-only storage cleanup endpoint (AC-HARD-4; NO cron per OQ-01).
 * Deletes expired non-kept videos and intermediates while preserving `keep = true`
 * and all `character_pack` assets.
 */
export async function POST(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.ctx.role !== "admin") {
    return NextResponse.json({ ok: false, error: "Admin role required." }, { status: 403 });
  }

  const { serviceClient } = auth.ctx;
  const { data: retRow } = await serviceClient
    .from("app_flags")
    .select("value")
    .eq("key", "media_retention_days")
    .maybeSingle();

  const rawRet = retRow?.value as { days?: number } | number | null;
  const retentionDays =
    typeof rawRet === "number"
      ? rawRet
      : typeof rawRet?.days === "number"
        ? rawRet.days
        : DEFAULT_RETENTION_DAYS;

  const { data: assets, error } = await serviceClient
    .from("media_assets")
    .select("id, kind, storage_key, bytes, keep, created_at, job_id")
    .limit(500);

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  const candidates = selectExpiredAssetsForCleanup(
    (assets ?? []) as MediaAssetCandidate[],
    retentionDays,
  );

  if (candidates.length === 0) {
    return NextResponse.json(
      { ok: true, deleted_count: 0, freed_bytes: 0, retention_days: retentionDays },
      { status: 200 },
    );
  }

  const bucket = process.env.SUPABASE_STORAGE_BUCKET ?? DEFAULT_MEDIA_BUCKET;
  const keys = candidates.map((c) => c.storage_key);
  await serviceClient.storage.from(bucket).remove(keys);

  const ids = candidates.map((c) => c.id);
  await serviceClient.from("media_assets").delete().in("id", ids);

  const freedBytes = candidates.reduce((acc, c) => acc + Number(c.bytes ?? 0), 0);
  logSafe("info", "admin_cleanup_completed", { deletedCount: ids.length, freedBytes });

  return NextResponse.json(
    {
      ok: true,
      deleted_count: ids.length,
      freed_bytes: freedBytes,
      retention_days: retentionDays,
    },
    { status: 200 },
  );
}
