import { readFileSync } from "node:fs";
import path from "node:path";
import { buildEphemeralSnapshotRunOptions } from "@/lib/sandbox-runner";
import type { VideoScript } from "@/lib/script-schema";

export interface PocRenderStage {
  stage: string;
  status: string;
  ms: number;
}

export interface PocVideoRenderResult {
  snapshotId: string;
  title_te: string;
  mp4Buffer: Buffer;
  mp4Bytes: number;
  durationMs: number;
  sceneCount: number;
  lineCount: number;
  totalFrames: number;
  cpuSecondsEst: number;
  peakRssKb: number;
  coldStartMs: number;
  renderWallMs: number;
  totalWallMs: number;
  stages: PocRenderStage[];
  ffprobe: Record<string, unknown>;
}

/**
 * Runs the full Phase 2 motion-comic pipeline inside a non-persistent,
 * deny-all Vercel Sandbox microVM (zero secrets injected, zero local compute).
 */
export async function runPhase2PocVideo(
  snapshotId: string,
  script: VideoScript,
  env: Record<string, string | undefined> = process.env,
): Promise<PocVideoRenderResult> {
  const startedAt = Date.now();
  const options = buildEphemeralSnapshotRunOptions(snapshotId, env, 10 * 60 * 1000);
  const workerSource = readFileSync(
    path.resolve(process.cwd(), "worker/poc_render.py"),
    "utf8",
  );

  const { Sandbox } = await import("@vercel/sandbox");
  const sandbox = await Sandbox.create(options);
  const coldStartMs = Date.now() - startedAt;

  try {
    await sandbox.writeFiles([
      { path: "/tmp/poc_render.py", content: Buffer.from(workerSource, "utf8") },
      { path: "/tmp/poc_script.json", content: Buffer.from(JSON.stringify(script), "utf8") },
    ]);

    const res = await sandbox.runCommand("python3", [
      "/tmp/poc_render.py",
      "/tmp/poc_script.json",
    ]);

    if (res.exitCode !== 0) {
      throw new Error(
        `POC render failed (exit ${res.exitCode}): ${(await res.stderr()).slice(0, 800)}`,
      );
    }

    const stdout = (await res.stdout()).trim();
    const lastLine = stdout.split(/\r?\n/).pop() ?? "";
    const parsed = JSON.parse(lastLine) as {
      ok: boolean;
      title_te: string;
      output_path: string;
      mp4_bytes: number;
      duration_ms: number;
      scene_count: number;
      line_count: number;
      total_frames: number;
      cpu_seconds_est: number;
      peak_rss_kb: number;
      total_wall_ms: number;
      stages: PocRenderStage[];
      ffprobe: Record<string, unknown>;
    };

    const mp4Buffer = await sandbox.readFileToBuffer({ path: parsed.output_path });
    if (!mp4Buffer || mp4Buffer.byteLength === 0) {
      throw new Error("POC MP4 output was missing or empty.");
    }

    return {
      snapshotId,
      title_te: parsed.title_te,
      mp4Buffer,
      mp4Bytes: mp4Buffer.byteLength,
      durationMs: parsed.duration_ms,
      sceneCount: parsed.scene_count,
      lineCount: parsed.line_count,
      totalFrames: parsed.total_frames,
      cpuSecondsEst: parsed.cpu_seconds_est,
      peakRssKb: parsed.peak_rss_kb,
      coldStartMs,
      renderWallMs: parsed.total_wall_ms,
      totalWallMs: Date.now() - startedAt,
      stages: parsed.stages,
      ffprobe: parsed.ffprobe,
    };
  } finally {
    try {
      await sandbox.delete();
    } catch {
      // Ensure ephemeral Sandbox never lingers or auto-snapshots.
    }
  }
}
