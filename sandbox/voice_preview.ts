import { clampVoiceSpeed, semitonesToPitchFactor, type AllowedVoiceId } from "@/lib/character-pack";
import { buildEphemeralSnapshotRunOptions } from "@/lib/sandbox-runner";
import { normalizeTeluguForTts } from "@/lib/tts-normalize";

export interface VoicePreviewInput {
  snapshotId: string;
  voiceId: AllowedVoiceId;
  pitchSemitones: number;
  speed: number;
  textTe: string;
}

export interface VoicePreviewResult {
  wavBuffer: Buffer;
  bytes: number;
  normalizedText: string;
  pitchFactor: number;
  speedFactor: number;
  wallMs: number;
}

const VOICE_FILES: Record<AllowedVoiceId, string> = {
  piper_padmavathi: "/opt/studio/voices/te_IN-padmavathi-medium.onnx",
  piper_venkatesh: "/opt/studio/voices/te_IN-venkatesh-medium.onnx",
};

const PREVIEW_PY = `
import json, subprocess, sys, wave

payload = json.loads(open("/tmp/vp_in.json", "r", encoding="utf-8").read())
raw_wav = "/tmp/vp_raw.wav"
out_wav = "/tmp/vp_out.wav"
ffmpeg = "/opt/studio/bin/ffmpeg"

proc = subprocess.run(
    ["python3", "-m", "piper", "--model", payload["model"], "--output_file", raw_wav],
    input=payload["text"].encode("utf-8"),
    capture_output=True,
)
if proc.returncode != 0:
    print(proc.stderr.decode("utf-8", "replace")[:400], file=sys.stderr)
    sys.exit(2)

with wave.open(raw_wav, "rb") as wf:
    sr = wf.getframerate()

pf = float(payload["pitch_factor"])
sf = float(payload["speed_factor"])
filters = [
    "silenceremove=start_periods=1:start_silence=0.04:start_threshold=-40dB",
    "areverse",
    "silenceremove=start_periods=1:start_silence=0.06:start_threshold=-40dB",
    "areverse",
]
if abs(pf - 1.0) > 0.001:
    atempo = max(0.5, min(2.0, sf / pf))
    filters.append(f"asetrate={int(sr * pf)},aresample=48000,atempo={atempo:.4f}")
elif abs(sf - 1.0) > 0.001:
    filters.append(f"atempo={max(0.5, min(2.0, sf)):.4f},aresample=48000")
else:
    filters.append("aresample=48000")

subprocess.run(
    [ffmpeg, "-y", "-i", raw_wav, "-af", ",".join(filters), "-ac", "1", "-ar", "48000", out_wav],
    check=True,
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
)
print("OK")
`;

/**
 * Generates a short Telugu character voice preview inside a non-persistent,
 * deny-all cloud Sandbox (AC-CHAR-3, AC-CHAR-4; zero local TTS/FFmpeg).
 */
export async function runCharacterVoicePreview(
  input: VoicePreviewInput,
  env: Record<string, string | undefined> = process.env,
): Promise<VoicePreviewResult> {
  const startedAt = Date.now();
  const normalizedText = normalizeTeluguForTts(input.textTe);
  if (!normalizedText) {
    throw new Error("Preview text is empty after normalization.");
  }

  const pitchFactor = semitonesToPitchFactor(input.pitchSemitones);
  const speedFactor = clampVoiceSpeed(input.speed);
  const options = buildEphemeralSnapshotRunOptions(input.snapshotId, env, 3 * 60 * 1000);

  const { Sandbox } = await import("@vercel/sandbox");
  const sandbox = await Sandbox.create(options);

  try {
    const payload = {
      model: VOICE_FILES[input.voiceId],
      text: normalizedText,
      pitch_factor: pitchFactor,
      speed_factor: speedFactor,
    };
    await sandbox.writeFiles([
      { path: "/tmp/vp_in.json", content: Buffer.from(JSON.stringify(payload), "utf8") },
      { path: "/tmp/vp_run.py", content: Buffer.from(PREVIEW_PY, "utf8") },
    ]);

    const res = await sandbox.runCommand("python3", ["/tmp/vp_run.py"]);
    if (res.exitCode !== 0) {
      throw new Error(`Voice preview failed: ${(await res.stderr()).slice(0, 400)}`);
    }

    const wavBuffer = await sandbox.readFileToBuffer({ path: "/tmp/vp_out.wav" });
    if (!wavBuffer || wavBuffer.byteLength === 0) {
      throw new Error("Voice preview WAV was empty.");
    }

    return {
      wavBuffer,
      bytes: wavBuffer.byteLength,
      normalizedText,
      pitchFactor,
      speedFactor,
      wallMs: Date.now() - startedAt,
    };
  } finally {
    try {
      await sandbox.delete();
    } catch {
      // Ensure ephemeral Sandbox never lingers or auto-snapshots.
    }
  }
}
