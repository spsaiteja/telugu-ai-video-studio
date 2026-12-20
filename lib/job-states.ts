/**
 * Canonical job states & stages (single TS source of truth).
 * Incorporates owner decision OQ-02: includes `failed_stale`.
 * Must stay mirrored with Postgres CHECK constraints and Python pydantic schemas.
 */
export const JOB_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "failed_stale",
  "paused_quota",
  "paused_killswitch",
  "cancelled",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export const TERMINAL_JOB_STATUSES = [
  "succeeded",
  "failed",
  "cancelled",
] as const satisfies readonly JobStatus[];

export const RESUMABLE_JOB_STATUSES = [
  "failed_stale",
  "paused_quota",
  "paused_killswitch",
] as const satisfies readonly JobStatus[];

export const JOB_STAGES = [
  "story",
  "script",
  "backgrounds",
  "tts",
  "timing",
  "compose",
  "mux",
  "upload",
] as const;

export type JobStage = (typeof JOB_STAGES)[number];

export const STAGE_STATUSES = ["pending", "running", "done", "failed"] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

export function isTerminalJobStatus(status: JobStatus): boolean {
  return (TERMINAL_JOB_STATUSES as readonly string[]).includes(status);
}

export function isResumableJobStatus(status: JobStatus): boolean {
  return (RESUMABLE_JOB_STATUSES as readonly string[]).includes(status);
}
