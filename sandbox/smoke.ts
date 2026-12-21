import { buildEphemeralSnapshotRunOptions } from "@/lib/sandbox-runner";

export interface SmokeTestResult {
  snapshotId: string;
  ffmpegVersionLine: string;
  hasLibass: boolean;
  hasLibx264: boolean;
  teluguFonts: string;
  mp4Buffer: Buffer;
  framePngBuffer: Buffer | null;
  mp4Bytes: number;
  conjunctTestText: string;
  timings: {
    coldStartMs: number;
    renderWallMs: number;
    totalWallMs: number;
    sandboxActiveCpuMs: number | null;
    pythonCpuSeconds: number | null;
    peakRssKb: number | null;
  };
}

const CONJUNCT_TEST_TEXT = "క్ష్మ, స్త్రీ, శ్రీ";

const SMOKE_ASS = `[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Noto Sans Telugu,64,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,4,0,2,40,40,480,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:05.00,Default,,0,0,0,,తెలుగు పరీక్ష: ${CONJUNCT_TEST_TEXT}
`;

const SMOKE_PY = `
import json, resource, subprocess, time
t0 = time.monotonic()
cmd = [
    "/opt/studio/bin/ffmpeg", "-y",
    "-f", "lavfi", "-i", "testsrc=size=720x1280:rate=24:duration=5",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
    "-vf", "ass=/tmp/smoke.ass:fontsdir=/opt/studio/fonts",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
    "/tmp/smoke.mp4"
]
subprocess.run(cmd, check=True)
subprocess.run([
    "/opt/studio/bin/ffmpeg", "-y", "-ss", "00:00:02", "-i", "/tmp/smoke.mp4",
    "-frames:v", "1", "/tmp/smoke_frame.png"
], check=True)
ru_self = resource.getrusage(resource.RUSAGE_SELF)
ru_child = resource.getrusage(resource.RUSAGE_CHILDREN)
cpu_s = (ru_self.ru_utime + ru_self.ru_stime + ru_child.ru_utime + ru_child.ru_stime)
peak_rss_kb = max(ru_self.ru_maxrss, ru_child.ru_maxrss)
print(json.dumps({
    "render_wall_ms": int((time.monotonic() - t0) * 1000),
    "python_cpu_seconds": round(cpu_s, 3),
    "peak_rss_kb": int(peak_rss_kb),
}))
`;

/**
 * Runs Phase 1 smoke proof inside an ephemeral, non-persistent, deny-all Sandbox.
 * Zero secrets and zero `SUPABASE_SERVICE_ROLE_KEY` enter the microVM (OQ-03, OQ-10).
 */
export async function runPhase1SmokeTest(
  snapshotId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<SmokeTestResult> {
  const startedAt = Date.now();
  const options = buildEphemeralSnapshotRunOptions(snapshotId, env);

  const { Sandbox } = await import("@vercel/sandbox");
  const sandbox = await Sandbox.create(options);
  const coldStartMs = Date.now() - startedAt;

  try {
    const ffVerOut = await (await sandbox.runCommand("/opt/studio/bin/ffmpeg", ["-version"])).stdout();
    const ffmpegVersionLine = ffVerOut.split(/\r?\n/)[0] ?? "";
    const ffFilters = await (await sandbox.runCommand("/opt/studio/bin/ffmpeg", ["-filters"])).stdout();
    const teluguFonts = (
      await (await sandbox.runCommand("bash", ["-lc", "(command -v fc-list >/dev/null && fc-list | grep -i telugu) || ls -l /opt/studio/fonts/ || true"])).stdout()
    ).trim();

    await sandbox.writeFiles([
      { path: "/tmp/smoke.ass", content: Buffer.from(SMOKE_ASS, "utf8") },
      { path: "/tmp/smoke_run.py", content: Buffer.from(SMOKE_PY, "utf8") },
    ]);

    const renderRes = await sandbox.runCommand("python3", ["/tmp/smoke_run.py"]);
    if (renderRes.exitCode !== 0) {
      throw new Error(`Smoke render failed: ${await renderRes.stderr()}`);
    }

    let renderWallMs = 0;
    let pythonCpuSeconds: number | null = null;
    let peakRssKb: number | null = null;
    try {
      const stats = JSON.parse((await renderRes.stdout()).trim()) as {
        render_wall_ms?: number;
        python_cpu_seconds?: number;
        peak_rss_kb?: number;
      };
      renderWallMs = stats.render_wall_ms ?? 0;
      pythonCpuSeconds = stats.python_cpu_seconds ?? null;
      peakRssKb = stats.peak_rss_kb ?? null;
    } catch {
      // Non-fatal; timings still captured via wall clock.
    }

    const mp4Buffer = await sandbox.readFileToBuffer({ path: "/tmp/smoke.mp4" });
    if (!mp4Buffer || mp4Buffer.byteLength === 0) {
      throw new Error("Smoke MP4 output was missing or empty.");
    }
    const framePngBuffer = await sandbox.readFileToBuffer({ path: "/tmp/smoke_frame.png" });

    return {
      snapshotId,
      ffmpegVersionLine,
      hasLibass: /\bass\b/.test(ffFilters) || /enable-libass/.test(ffVerOut),
      hasLibx264: /libx264/.test(ffVerOut),
      teluguFonts,
      mp4Buffer,
      framePngBuffer,
      mp4Bytes: mp4Buffer.byteLength,
      conjunctTestText: CONJUNCT_TEST_TEXT,
      timings: {
        coldStartMs,
        renderWallMs,
        totalWallMs: Date.now() - startedAt,
        sandboxActiveCpuMs: sandbox.activeCpuUsageMs ?? null,
        pythonCpuSeconds,
        peakRssKb,
      },
    };
  } finally {
    try {
      await sandbox.delete();
    } catch {
      // Ensure ephemeral Sandbox never lingers or auto-snapshots.
    }
  }
}
