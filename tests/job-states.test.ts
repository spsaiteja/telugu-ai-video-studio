import { describe, expect, it } from "vitest";
import {
  isResumableJobStatus,
  isTerminalJobStatus,
  JOB_STAGES,
  JOB_STATUSES,
} from "@/lib/job-states";

describe("canonical job states & stages", () => {
  it("includes failed_stale per owner decision OQ-02", () => {
    expect(JOB_STATUSES).toContain("failed_stale");
    expect(isResumableJobStatus("failed_stale")).toBe(true);
    expect(isTerminalJobStatus("failed_stale")).toBe(false);
  });

  it("classifies terminal and resumable statuses consistently", () => {
    expect(isTerminalJobStatus("succeeded")).toBe(true);
    expect(isTerminalJobStatus("failed")).toBe(true);
    expect(isTerminalJobStatus("cancelled")).toBe(true);
    expect(isResumableJobStatus("paused_quota")).toBe(true);
    expect(isResumableJobStatus("paused_killswitch")).toBe(true);
    expect(isResumableJobStatus("running")).toBe(false);
  });

  it("defines the 8 pipeline stages in order", () => {
    expect(JOB_STAGES).toEqual([
      "story",
      "script",
      "backgrounds",
      "tts",
      "timing",
      "compose",
      "mux",
      "upload",
    ]);
  });
});
