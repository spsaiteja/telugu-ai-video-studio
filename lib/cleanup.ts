/**
 * Storage cleanup selection helper (AC-HARD-4 — manual admin action, NO cron per OQ-01).
 * Deletes intermediates and expired non-kept videos while ALWAYS preserving `keep = true`.
 */

export const DEFAULT_RETENTION_DAYS = 60;

export interface MediaAssetCandidate {
  id: string;
  kind: string;
  storage_key: string;
  bytes: number;
  keep: boolean;
  created_at: string;
  job_status?: string | null;
}

const INTERMEDIATE_KINDS = new Set([
  "background",
  "audio_line",
  "audio_mix",
  "frame_preview",
  "timeline",
]);

export function selectExpiredAssetsForCleanup(
  assets: readonly MediaAssetCandidate[],
  retentionDays = DEFAULT_RETENTION_DAYS,
  nowMs = Date.now(),
): MediaAssetCandidate[] {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 24 * 60 * 60 * 1000;

  return assets.filter((asset) => {
    // Character packs and user-starred ("keep") videos are NEVER deleted automatically
    if (asset.kind === "character_pack" || asset.keep) {
      return false;
    }

    // Intermediates belonging to succeeded/failed/cancelled jobs can be deleted immediately
    if (
      INTERMEDIATE_KINDS.has(asset.kind) &&
      (asset.job_status === "succeeded" ||
        asset.job_status === "failed" ||
        asset.job_status === "cancelled")
    ) {
      return true;
    }

    // Non-kept videos/subtitles older than retentionDays
    const createdMs = Date.parse(asset.created_at);
    return !Number.isNaN(createdMs) && createdMs < cutoffMs;
  });
}

/**
 * Degraded background preset selector (AC-HARD-2).
 * When image generation quota is exhausted, maps background prompt cleanly
 * to a deterministic built-in cartoon scene preset without failing the job.
 */
export function selectPresetBackground(prompt: string, sceneIdx: number): "living_room" | "garden" | "kitchen" {
  const low = prompt.toLowerCase();
  if (/garden|courtyard|tree|park|outdoor|mango/.test(low)) return "garden";
  if (/kitchen|dining|mirror|food|cook/.test(low)) return "kitchen";
  if (sceneIdx % 3 === 1) return "garden";
  if (sceneIdx % 3 === 2) return "kitchen";
  return "living_room";
}
