import type { StageRecord } from "@/lib/job-machine";
import { JOB_STAGES, type JobStage } from "@/lib/job-states";

export const LENGTH_OPTIONS = [15, 20, 30] as const;
export type VideoLengthSeconds = (typeof LENGTH_OPTIONS)[number];

export function lengthToSceneCount(seconds: VideoLengthSeconds): number {
  if (seconds === 15) return 2;
  if (seconds === 30) return 5;
  return 3;
}

export function calculateJobProgressPercent(stages: readonly Pick<StageRecord, "stage" | "status">[]): number {
  if (stages.length === 0) return 0;
  const doneCount = stages.filter((s) => s.status === "done").length;
  const runningCount = stages.filter((s) => s.status === "running").length;
  const total = Math.max(JOB_STAGES.length, stages.length);
  return Math.min(100, Math.round(((doneCount + runningCount * 0.4) / total) * 100));
}

export interface FriendlyStep {
  key: string;
  stages: readonly JobStage[];
  icon: string;
}

export const FRIENDLY_PROGRESS_STEPS: readonly FriendlyStep[] = [
  { key: "story", stages: ["story"], icon: "📖" },
  { key: "script", stages: ["script"], icon: "✍️" },
  { key: "backgrounds", stages: ["backgrounds"], icon: "🎨" },
  { key: "tts", stages: ["tts"], icon: "🎙️" },
  { key: "compose", stages: ["timing", "compose"], icon: "🎬" },
  { key: "mux", stages: ["mux", "upload"], icon: "✨" },
] as const;

export function getFriendlyStepStatus(
  step: FriendlyStep,
  stages: readonly Pick<StageRecord, "stage" | "status">[],
): "pending" | "running" | "done" | "failed" {
  const matched = step.stages
    .map((name) => stages.find((s) => s.stage === name)?.status)
    .filter((s): s is "pending" | "running" | "done" | "failed" => Boolean(s));
  if (matched.length === 0) return "pending";
  if (matched.includes("failed")) return "failed";
  if (matched.every((s) => s === "done")) return "done";
  if (matched.includes("running") || matched.includes("done")) return "running";
  return "pending";
}

export function buildWhatsAppShareUrl(titleTe: string, signedUrl: string): string {
  const text = `${titleTe}\n${signedUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
