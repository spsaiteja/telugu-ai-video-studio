import {
  buildSnapshotSandboxOptions,
  PINNED_FFMPEG,
  PINNED_NOTO_TELUGU_FONT,
} from "@/lib/sandbox-runner";
import { TTS_BAKEOFF_CANDIDATES } from "@/lib/tts-bakeoff";

export interface BuildSnapshotResult {
  snapshotId: string;
  sizeBytes: number;
  expiresAt: string | null;
  indefiniteExpirationSupported: boolean;
  ffmpegVersionLine: string;
  hasLibass: boolean;
  hasLibx264: boolean;
  teluguFonts: string;
  downloadedVoices: string[];
  timings: {
    createMs: number;
    installMs: number;
    snapshotMs: number;
    totalMs: number;
  };
  notes: string[];
}

/**
 * Builds the pinned Phase 1 Vercel Sandbox snapshot:
 * - Static FFmpeg 7.0.2 (SHA256 verified) with libass + HarfBuzz + libx264
 * - Noto Sans Telugu font
 * - Pinned Python packages (pillow, numpy) + piper-tts
 * - Pre-downloaded Piper te_IN voices (padmavathi, venkatesh) + MODEL_CARDs
 *
 * Uses `persistent: false` (OQ-10) so no stray auto-snapshots consume Hobby 15 GB quota.
 */
export async function buildPhase1Snapshot(
  env: Record<string, string | undefined> = process.env,
): Promise<BuildSnapshotResult> {
  const startedAt = Date.now();
  const options = buildSnapshotSandboxOptions(env);
  const notes: string[] = [];

  const { Sandbox } = await import("@vercel/sandbox");
  const sandbox = await Sandbox.create(options);
  const createMs = Date.now() - startedAt;
  const installStart = Date.now();

  try {
    // 1. Ensure base directories and system tools (xz, fontconfig, curl) exist
    await sandbox.runCommand("bash", [
      "-lc",
      "mkdir -p /opt/studio/bin /opt/studio/fonts /opt/studio/voices /tmp/studio && " +
        "(command -v xz >/dev/null && command -v fc-list >/dev/null && command -v curl >/dev/null || " +
        "(apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq xz-utils fontconfig curl espeak-ng >/dev/null))",
    ]);

    // 2. Download & SHA256-verify pinned static FFmpeg 7.0.2
    const ffmpegRes = await sandbox.runCommand("bash", [
      "-lc",
      [
        "set -euo pipefail",
        `curl -fsSL "${PINNED_FFMPEG.url}" -o /tmp/ffmpeg.tar.xz`,
        `echo "${PINNED_FFMPEG.sha256}  /tmp/ffmpeg.tar.xz" | sha256sum -c -`,
        "tar -xf /tmp/ffmpeg.tar.xz -C /tmp",
        `mv /tmp/ffmpeg-${PINNED_FFMPEG.version}-amd64-static/ffmpeg /opt/studio/bin/ffmpeg`,
        `mv /tmp/ffmpeg-${PINNED_FFMPEG.version}-amd64-static/ffprobe /opt/studio/bin/ffprobe`,
        "chmod +x /opt/studio/bin/ffmpeg /opt/studio/bin/ffprobe",
        "ln -sf /opt/studio/bin/ffmpeg /usr/local/bin/ffmpeg",
        "ln -sf /opt/studio/bin/ffprobe /usr/local/bin/ffprobe",
        "rm -rf /tmp/ffmpeg.tar.xz /tmp/ffmpeg-*",
      ].join(" && "),
    ]);
    if (ffmpegRes.exitCode !== 0) {
      throw new Error(`FFmpeg install/verify failed: ${await ffmpegRes.stderr()}`);
    }

    // 3. Install Noto Sans Telugu font & rebuild fontconfig cache
    const fontRes = await sandbox.runCommand("bash", [
      "-lc",
      [
        "set -euo pipefail",
        `curl -fsSL "${PINNED_NOTO_TELUGU_FONT.url}" -o "/opt/studio/fonts/${PINNED_NOTO_TELUGU_FONT.filename}"`,
        "mkdir -p /usr/local/share/fonts/noto-telugu",
        `cp "/opt/studio/fonts/${PINNED_NOTO_TELUGU_FONT.filename}" /usr/local/share/fonts/noto-telugu/`,
        "fc-cache -f >/dev/null",
      ].join(" && "),
    ]);
    if (fontRes.exitCode !== 0) {
      throw new Error(`Font install failed: ${await fontRes.stderr()}`);
    }

    // 4. Install pinned Python libs + Piper TTS (server-side only inside Sandbox)
    const pipRes = await sandbox.runCommand("bash", [
      "-lc",
      "set -euo pipefail && python3 -m pip install --no-cache-dir -q pillow==11.1.0 numpy==2.2.3 piper-tts",
    ]);
    if (pipRes.exitCode !== 0) {
      throw new Error(`Python pip install failed: ${await pipRes.stderr()}`);
    }

    // 5. Pre-download approved free-tier Piper te_IN voices + MODEL_CARDs
    const downloadedVoices: string[] = [];
    for (const candidate of TTS_BAKEOFF_CANDIDATES) {
      if (candidate.engine !== "piper" || !candidate.modelUrl || !candidate.configUrl) {
        continue;
      }
      const modelOut = `/opt/studio/voices/${candidate.modelFilename}`;
      const configOut = `/opt/studio/voices/${candidate.configFilename}`;
      const cardOut = `/opt/studio/voices/${candidate.id}.MODEL_CARD`;
      const rawCardUrl = candidate.modelCardUrl?.replace("/blob/", "/resolve/");

      const dlCmd = [
        "set -euo pipefail",
        `curl -fsSL "${candidate.modelUrl}" -o "${modelOut}"`,
        `curl -fsSL "${candidate.configUrl}" -o "${configOut}"`,
        rawCardUrl ? `curl -fsSL "${rawCardUrl}" -o "${cardOut}" || true` : "true",
      ].join(" && ");

      const dlRes = await sandbox.runCommand("bash", ["-lc", dlCmd]);
      if (dlRes.exitCode === 0) {
        downloadedVoices.push(candidate.id);
      } else {
        notes.push(`Voice download failed for ${candidate.id}: ${(await dlRes.stderr()).slice(0, 200)}`);
      }
    }

    // 6. Verify FFmpeg & Telugu font before snapshotting
    const ffVer = await sandbox.runCommand("ffmpeg", ["-version"]);
    const ffVerOut = await ffVer.stdout();
    const ffVerLine = ffVerOut.split(/\r?\n/)[0] ?? "";
    const ffFilters = await (await sandbox.runCommand("ffmpeg", ["-filters"])).stdout();
    const fcList = await (
      await sandbox.runCommand("bash", ["-lc", "fc-list | grep -i telugu || true"])
    ).stdout();

    const installMs = Date.now() - installStart;
    const snapStart = Date.now();

    // 7. Create snapshot; test `expiration: 0` (indefinite retention on Hobby)
    let indefiniteExpirationSupported = true;
    let snapshot;
    try {
      snapshot = await sandbox.snapshot({ expiration: 0 });
    } catch (err) {
      indefiniteExpirationSupported = false;
      notes.push(
        `expiration: 0 rejected (${err instanceof Error ? err.message : String(err)}); fell back to default expiration.`,
      );
      snapshot = await sandbox.snapshot();
    }

    const snapshotMs = Date.now() - snapStart;

    return {
      snapshotId: snapshot.snapshotId,
      sizeBytes: snapshot.sizeBytes,
      expiresAt: snapshot.expiresAt ? snapshot.expiresAt.toISOString() : null,
      indefiniteExpirationSupported,
      ffmpegVersionLine: ffVerLine,
      hasLibass: /\bass\b/.test(ffFilters) || /enable-libass/.test(ffVerOut),
      hasLibx264: /libx264/.test(ffVerOut),
      teluguFonts: fcList.trim(),
      downloadedVoices,
      timings: {
        createMs,
        installMs,
        snapshotMs,
        totalMs: Date.now() - startedAt,
      },
      notes,
    };
  } catch (err) {
    try {
      await sandbox.delete();
    } catch {
      // Best-effort cleanup so Hobby quota is preserved.
    }
    throw err;
  }
}
