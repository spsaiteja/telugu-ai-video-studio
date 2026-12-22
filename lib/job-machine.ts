import {
  JOB_STAGES,
  type JobStage,
  type JobStatus,
  type StageStatus,
} from "@/lib/job-states";

export const STALE_HEARTBEAT_SECONDS = 90;
export const MAX_AUTO_RESUMES = 2;
/** Default conservative storage cap: 800 MB (Supabase Free 1 GB). */
export const DEFAULT_STORAGE_CAP_BYTES = 800 * 1024 * 1024;
/** Monthly Sandbox CPU budget: 90% of 18,000 s (5 Active-CPU h). */
export const DEFAULT_MONTHLY_CPU_BUDGET_S = 16_200;

export interface StageRecord {
  stage: JobStage;
  position: number;
  status: StageStatus;
  attempts: number;
  output?: Record<string, unknown> | null;
}

export interface JobSnapshotForWatchdog {
  id: string;
  status: JobStatus;
  heartbeat_at: string | null;
  auto_resumes: number;
}

export function buildInitialStages(): StageRecord[] {
  return JOB_STAGES.map((stage, idx) => ({
    stage,
    position: idx,
    status: "pending",
    attempts: 0,
    output: null,
  }));
}

/**
 * Idempotent resume helper (U7): returns the first non-done stage in pipeline order,
 * or null if all 8 stages are already done.
 */
export function getNextPendingStage(stages: readonly StageRecord[]): JobStage | null {
  const sorted = [...stages].sort((a, b) => a.position - b.position);
  const next = sorted.find((s) => s.status !== "done");
  return next ? next.stage : null;
}

export interface WatchdogReconcileResult {
  changed: boolean;
  nextStatus: JobStatus;
  canAutoResume: boolean;
  reason?: string;
}

/**
 * Lazy watchdog (no cron, OQ-01; `failed_stale`, OQ-02):
 * If a job is `running` and `heartbeat_at` is older than 90 s, transitions to `failed_stale`.
 */
export function reconcileStaleJob(
  job: JobSnapshotForWatchdog,
  nowMs = Date.now(),
  staleThresholdSeconds = STALE_HEARTBEAT_SECONDS,
): WatchdogReconcileResult {
  if (job.status !== "running") {
    return {
      changed: false,
      nextStatus: job.status,
      canAutoResume:
        job.status === "failed_stale" && job.auto_resumes < MAX_AUTO_RESUMES,
    };
  }

  if (!job.heartbeat_at) {
    return { changed: false, nextStatus: "running", canAutoResume: false };
  }

  const lastBeatMs = Date.parse(job.heartbeat_at);
  if (Number.isNaN(lastBeatMs)) {
    return { changed: false, nextStatus: "running", canAutoResume: false };
  }

  const ageSeconds = (nowMs - lastBeatMs) / 1000;
  if (ageSeconds > staleThresholdSeconds) {
    return {
      changed: true,
      nextStatus: "failed_stale",
      canAutoResume: job.auto_resumes < MAX_AUTO_RESUMES,
      reason: `Heartbeat stale for ${Math.round(ageSeconds)}s (>${staleThresholdSeconds}s).`,
    };
  }

  return { changed: false, nextStatus: "running", canAutoResume: false };
}

/**
 * Returns the UTC ISO timestamp corresponding to midnight Asia/Dubai (UTC+4, no DST).
 * Used for per-user daily job cap (U9).
 */
export function dubaiDayStartIso(now = new Date()): string {
  const dubaiOffsetMs = 4 * 60 * 60 * 1000;
  const shifted = new Date(now.getTime() + dubaiOffsetMs);
  const midnightShiftedMs = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
    0,
    0,
    0,
    0,
  );
  return new Date(midnightShiftedMs - dubaiOffsetMs).toISOString();
}

export interface JobGateInput {
  killSwitchOn: boolean;
  jobsToday: number;
  dailyJobCap: number;
  hasActiveJob: boolean;
  storageUsedBytes: number;
  storageCapBytes: number;
  sandboxCpuUsedS: number;
  sandboxCpuBudgetS: number;
}

export type JobGateDecision =
  | { allowed: true }
  | { allowed: false; status: number; code: "KILL_SWITCH" | "CAP_USER_DAILY" | "STORAGE_CAP" | "QUOTA_MONTHLY_COMPUTE" };

export function evaluateJobCreationGates(input: JobGateInput): JobGateDecision {
  if (input.killSwitchOn) {
    return { allowed: false, status: 503, code: "KILL_SWITCH" };
  }
  if (input.storageUsedBytes >= input.storageCapBytes) {
    return { allowed: false, status: 507, code: "STORAGE_CAP" };
  }
  if (input.sandboxCpuUsedS >= input.sandboxCpuBudgetS) {
    return { allowed: false, status: 429, code: "QUOTA_MONTHLY_COMPUTE" };
  }
  if (input.hasActiveJob || input.jobsToday >= input.dailyJobCap) {
    return { allowed: false, status: 429, code: "CAP_USER_DAILY" };
  }
  return { allowed: true };
}
