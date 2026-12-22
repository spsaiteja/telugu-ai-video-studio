import { describe, expect, it } from "vitest";
import {
  buildInitialStages,
  dubaiDayStartIso,
  evaluateJobCreationGates,
  getNextPendingStage,
  reconcileStaleJob,
} from "@/lib/job-machine";

describe("job stage machine, watchdog, and caps (U7, U8, U9)", () => {
  it("builds 8 pending stages and resumes idempotently from first non-done stage (U7)", () => {
    const stages = buildInitialStages();
    expect(stages).toHaveLength(8);
    expect(getNextPendingStage(stages)).toBe("story");

    stages[0]!.status = "done";
    stages[1]!.status = "done";
    stages[2]!.status = "done";
    expect(getNextPendingStage(stages)).toBe("tts");

    for (const s of stages) s.status = "done";
    expect(getNextPendingStage(stages)).toBeNull();
  });

  it("marks running jobs stale >90s as failed_stale and caps auto-resume at 2 (U8)", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    const stale = reconcileStaleJob(
      {
        id: "j1",
        status: "running",
        heartbeat_at: "2026-12-22T11:58:00Z", // 120s old
        auto_resumes: 0,
      },
      now,
    );
    expect(stale.changed).toBe(true);
    expect(stale.nextStatus).toBe("failed_stale");
    expect(stale.canAutoResume).toBe(true);

    const exhaustedAuto = reconcileStaleJob(
      {
        id: "j2",
        status: "running",
        heartbeat_at: "2026-12-22T11:58:00Z",
        auto_resumes: 2,
      },
      now,
    );
    expect(exhaustedAuto.nextStatus).toBe("failed_stale");
    expect(exhaustedAuto.canAutoResume).toBe(false);

    const fresh = reconcileStaleJob(
      {
        id: "j3",
        status: "running",
        heartbeat_at: "2026-12-22T11:59:30Z", // 30s old
        auto_resumes: 0,
      },
      now,
    );
    expect(fresh.changed).toBe(false);
    expect(fresh.nextStatus).toBe("running");
  });

  it("computes Asia/Dubai midnight accurately (UTC+4, U9)", () => {
    // 2026-12-22 02:30 Dubai == 2026-12-21 22:30 UTC
    // Dubai midnight of 2026-12-22 == 2026-12-21 20:00:00.000Z
    expect(dubaiDayStartIso(new Date("2026-12-21T22:30:00Z"))).toBe(
      "2026-12-21T20:00:00.000Z",
    );
    // 2026-12-22 05:00 Dubai == 2026-12-22 01:00 UTC -> same Dubai midnight
    expect(dubaiDayStartIso(new Date("2026-12-22T01:00:00Z"))).toBe(
      "2026-12-21T20:00:00.000Z",
    );
  });

  it("enforces kill switch, storage cap, monthly CPU budget, and daily user cap", () => {
    const base = {
      killSwitchOn: false,
      jobsToday: 0,
      dailyJobCap: 3,
      hasActiveJob: false,
      storageUsedBytes: 100,
      storageCapBytes: 800 * 1024 * 1024,
      sandboxCpuUsedS: 100,
      sandboxCpuBudgetS: 16200,
    };

    expect(evaluateJobCreationGates(base)).toEqual({ allowed: true });
    expect(evaluateJobCreationGates({ ...base, killSwitchOn: true })).toMatchObject({
      allowed: false,
      code: "KILL_SWITCH",
    });
    expect(
      evaluateJobCreationGates({ ...base, storageUsedBytes: base.storageCapBytes }),
    ).toMatchObject({ allowed: false, code: "STORAGE_CAP" });
    expect(
      evaluateJobCreationGates({ ...base, sandboxCpuUsedS: 16200 }),
    ).toMatchObject({ allowed: false, code: "QUOTA_MONTHLY_COMPUTE" });
    expect(evaluateJobCreationGates({ ...base, jobsToday: 3 })).toMatchObject({
      allowed: false,
      code: "CAP_USER_DAILY",
    });
    expect(evaluateJobCreationGates({ ...base, hasActiveJob: true })).toMatchObject({
      allowed: false,
      code: "CAP_USER_DAILY",
    });
  });
});
