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
    // 1. Ensure base directories and optional system tools (fontconfig, curl, espeak-ng, xz) exist
    const prepRes = await sandbox.runCommand("bash", [
      "-lc",
      [
        "mkdir -p /opt/studio/bin /opt/studio/fonts /opt/studio/voices /tmp/studio",
        "SUDO=\"\"; [ \"$(id -u)\" -ne 0 ] && command -v sudo >/dev/null && SUDO=\"sudo\"",
        "if command -v apt-get >/dev/null; then $SUDO apt-get update -qq && DEBIAN_FRONTEND=noninteractive $SUDO apt-get install -y -qq xz-utils fontconfig curl espeak-ng >/dev/null || true; " +
          "elif command -v dnf >/dev/null; then $SUDO dnf install -y -q xz fontconfig curl espeak-ng >/dev/null || true; fi",
        "cat /etc/os-release | head -n 3 || true",
      ].join("; "),
    ]);
    const osLine = (await prepRes.stdout()).trim().replace(/\s+/g, " ");
    if (osLine) {
      notes.push(`Sandbox OS: ${osLine}`);
    }

    // 2. Download & SHA256-verify pinned static FFmpeg 7.0.2 (extract via Python tarfile r:xz — no external xz needed)
    const ffmpegRes = await sandbox.runCommand("bash", [
      "-lc",
      [
        "set -euo pipefail",
        `curl -fsSL "${PINNED_FFMPEG.url}" -o /tmp/ffmpeg.tar.xz`,
        `echo "${PINNED_FFMPEG.sha256}  /tmp/ffmpeg.tar.xz" | sha256sum -c -`,
        "python3 -c \"import tarfile; t=tarfile.open('/tmp/ffmpeg.tar.xz','r:xz'); t.extractall('/tmp'); t.close()\"",
        `mv /tmp/ffmpeg-${PINNED_FFMPEG.version}-amd64-static/ffmpeg /opt/studio/bin/ffmpeg`,
        `mv /tmp/ffmpeg-${PINNED_FFMPEG.version}-amd64-static/ffprobe /opt/studio/bin/ffprobe`,
        "chmod +x /opt/studio/bin/ffmpeg /opt/studio/bin/ffprobe",
        "(ln -sf /opt/studio/bin/ffmpeg /usr/local/bin/ffmpeg 2>/dev/null || sudo ln -sf /opt/studio/bin/ffmpeg /usr/local/bin/ffmpeg 2>/dev/null || true)",
        "(ln -sf /opt/studio/bin/ffprobe /usr/local/bin/ffprobe 2>/dev/null || sudo ln -sf /opt/studio/bin/ffprobe /usr/local/bin/ffprobe 2>/dev/null || true)",
        "rm -rf /tmp/ffmpeg.tar.xz /tmp/ffmpeg-*",
      ].join(" && "),
    ]);
    if (ffmpegRes.exitCode !== 0) {
      throw new Error(`FFmpeg install/verify failed: ${await ffmpegRes.stderr()}`);
    }

    // 3. Install Noto Sans Telugu font & rebuild fontconfig cache (with user-local fallback)
    const fontRes = await sandbox.runCommand("bash", [
      "-lc",
      [
        "set -euo pipefail",
        `curl -fsSL "${PINNED_NOTO_TELUGU_FONT.url}" -o "/opt/studio/fonts/${PINNED_NOTO_TELUGU_FONT.filename}"`,
        "FONT_DIR=/usr/local/share/fonts/noto-telugu; (mkdir -p \"$FONT_DIR\" 2>/dev/null || { FONT_DIR=\"$HOME/.local/share/fonts/noto-telugu\"; mkdir -p \"$FONT_DIR\"; })",
        `cp "/opt/studio/fonts/${PINNED_NOTO_TELUGU_FONT.filename}" "$FONT_DIR/"`,
        "(command -v fc-cache >/dev/null && fc-cache -f >/dev/null || true)",
      ].join(" && "),
    ]);
    if (fontRes.exitCode !== 0) {
      throw new Error(`Font install failed: ${await fontRes.stderr()}`);
    }

    // 4. Install Python binary wheels (Python 3.14 compatible) + Piper TTS (server-side only inside Sandbox)
    const pyCoreRes = await sandbox.runCommand("bash", [
      "-lc",
      "python3 -m pip install --no-cache-dir --only-binary=:all: -q pillow numpy && python3 -c \"import PIL, numpy; print('pillow=' + PIL.__version__, 'numpy=' + numpy.__version__)\"",
    ]);
    if (pyCoreRes.exitCode === 0) {
      notes.push(`Python deps: ${(await pyCoreRes.stdout()).trim()}`);
    } else {
      notes.push(`Core Python deps warning: ${(await pyCoreRes.stderr()).slice(0, 300)}`);
    }

    const piperRes = await sandbox.runCommand("bash", [
      "-lc",
      "python3 -m pip install --no-cache-dir -q piper-tts && python3 -c \"import piper; print('piper-ok')\"",
    ]);
    if (piperRes.exitCode === 0) {
      notes.push(`piper-tts: ${(await piperRes.stdout()).trim()}`);
    } else {
      notes.push(`piper-tts install warning: ${(await piperRes.stderr()).slice(0, 400)}`);
    }

    // 5. Pre-download approved free-tier Piper te_IN voices + MODEL_CARDs (verify non-empty files!)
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
        `test -s "${modelOut}"`,
        `test -s "${configOut}"`,
        rawCardUrl ? `(curl -fsSL "${rawCardUrl}" -o "${cardOut}" || true)` : "true",
        `stat -c '%s' "${modelOut}"`,
      ].join(" && ");

      const dlRes = await sandbox.runCommand("bash", ["-lc", dlCmd]);
      if (dlRes.exitCode === 0) {
        const sizeBytes = (await dlRes.stdout()).trim();
        downloadedVoices.push(candidate.id);
        notes.push(`Voice ${candidate.id}: ${sizeBytes} bytes`);
      } else {
        notes.push(`Voice download failed for ${candidate.id}: ${(await dlRes.stderr()).slice(0, 300)}`);
      }
    }

    // 6. Verify FFmpeg & Telugu font before snapshotting
    const ffVer = await sandbox.runCommand("/opt/studio/bin/ffmpeg", ["-version"]);
    const ffVerOut = await ffVer.stdout();
    const ffVerLine = ffVerOut.split(/\r?\n/)[0] ?? "";
    const ffFilters = await (await sandbox.runCommand("/opt/studio/bin/ffmpeg", ["-filters"])).stdout();
    const fcList = await (
      await sandbox.runCommand("bash", ["-lc", "(command -v fc-list >/dev/null && fc-list | grep -i telugu) || ls -l /opt/studio/fonts/ || true"])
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
