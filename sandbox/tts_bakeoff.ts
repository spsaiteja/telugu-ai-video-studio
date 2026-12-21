import { buildEphemeralSnapshotRunOptions } from "@/lib/sandbox-runner";
import { getBakeoffCandidate, TTS_BAKEOFF_LINES } from "@/lib/tts-bakeoff";
import { normalizeTeluguForTts } from "@/lib/tts-normalize";

export interface BakeoffAudioArtifact {
  lineId: string;
  category: string;
  text_te: string;
  tts_text: string;
  wavBuffer: Buffer;
  bytes: number;
  synthWallMs: number;
  cpuSeconds: number;
}

export interface TtsBakeoffRunResult {
  candidateId: string;
  candidateLabel: string;
  engineLicense: string;
  phonemizerLicense: string;
  modelLicenseNote: string;
  modelCardText: string;
  artifacts: BakeoffAudioArtifact[];
  timings: {
    coldStartMs: number;
    totalWallMs: number;
    totalCpuSeconds: number;
    sandboxActiveCpuMs: number | null;
  };
}

const BAKEOFF_PY = `
import json, os, resource, subprocess, sys, time

payload = json.loads(open("/tmp/bakeoff_input.json", "r", encoding="utf-8").read())
model_path = payload["model_path"]
lines = payload["lines"]
results = []

if not os.path.exists(model_path):
    print(json.dumps({"error": f"Voice model not found in snapshot: {model_path}"}))
    sys.exit(2)

for item in lines:
    out_wav = f"/tmp/{item['id']}.wav"
    t0 = time.monotonic()
    r0 = resource.getrusage(resource.RUSAGE_CHILDREN)
    proc = subprocess.run(
        ["python3", "-m", "piper", "--model", model_path, "--output_file", out_wav],
        input=item["text_te"].encode("utf-8"),
        capture_output=True,
    )
    r1 = resource.getrusage(resource.RUSAGE_CHILDREN)
    if proc.returncode != 0:
        print(json.dumps({"error": proc.stderr.decode("utf-8", errors="replace")[:500]}))
        sys.exit(3)
    cpu_s = (r1.ru_utime - r0.ru_utime) + (r1.ru_stime - r0.ru_stime)
    results.append({
        "line_id": item["id"],
        "synth_wall_ms": int((time.monotonic() - t0) * 1000),
        "cpu_seconds": round(max(cpu_s, 0.0), 3),
        "bytes": os.path.getsize(out_wav),
    })

card_text = ""
card_path = payload.get("card_path")
if card_path and os.path.exists(card_path):
    card_text = open(card_path, "r", encoding="utf-8", errors="replace").read()[:4000]

print(json.dumps({"results": results, "model_card_text": card_text}))
`;

/**
 * Runs the 6 fixed Telugu listening bake-off lines inside an ephemeral,
 * non-persistent, deny-all Sandbox using pre-installed Piper voices.
 */
export async function runPhase1TtsBakeoff(
  snapshotId: string,
  candidateId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<TtsBakeoffRunResult> {
  const candidate = getBakeoffCandidate(candidateId);
  if (candidate.engine !== "piper" || !candidate.modelFilename) {
    throw new Error(`Engine "${candidate.engine}" is not yet wired in Phase 1 bake-off runner.`);
  }

  const startedAt = Date.now();
  const options = buildEphemeralSnapshotRunOptions(snapshotId, env);
  const { Sandbox } = await import("@vercel/sandbox");
  const sandbox = await Sandbox.create(options);
  const coldStartMs = Date.now() - startedAt;

  try {
    const normalizedLines = TTS_BAKEOFF_LINES.map((l) => ({
      id: l.id,
      text_te: l.text_te,
      tts_text: normalizeTeluguForTts(l.text_te),
    }));

    const payload = {
      model_path: `/opt/studio/voices/${candidate.modelFilename}`,
      card_path: `/opt/studio/voices/${candidate.id}.MODEL_CARD`,
      lines: normalizedLines.map((l) => ({ id: l.id, text_te: l.tts_text })),
    };

    await sandbox.writeFiles([
      { path: "/tmp/bakeoff_input.json", content: Buffer.from(JSON.stringify(payload), "utf8") },
      { path: "/tmp/bakeoff_run.py", content: Buffer.from(BAKEOFF_PY, "utf8") },
    ]);

    const res = await sandbox.runCommand("python3", ["/tmp/bakeoff_run.py"]);
    if (res.exitCode !== 0) {
      throw new Error(
        `TTS bake-off failed (${candidate.id}): ${await res.stderr()} ${await res.stdout()}`,
      );
    }

    const parsed = JSON.parse((await res.stdout()).trim()) as {
      results: Array<{
        line_id: string;
        synth_wall_ms: number;
        cpu_seconds: number;
        bytes: number;
      }>;
      model_card_text: string;
    };

    const artifacts: BakeoffAudioArtifact[] = [];
    let totalCpuSeconds = 0;

    for (const line of normalizedLines) {
      const meta = parsed.results.find((r) => r.line_id === line.id);
      const wavBuffer = await sandbox.readFileToBuffer({ path: `/tmp/${line.id}.wav` });
      if (!wavBuffer || wavBuffer.byteLength === 0) {
        throw new Error(`Missing WAV output for line ${line.id}`);
      }
      totalCpuSeconds += meta?.cpu_seconds ?? 0;
      artifacts.push({
        lineId: line.id,
        category: TTS_BAKEOFF_LINES.find((t) => t.id === line.id)?.category ?? "",
        text_te: line.text_te,
        tts_text: line.tts_text,
        wavBuffer,
        bytes: wavBuffer.byteLength,
        synthWallMs: meta?.synth_wall_ms ?? 0,
        cpuSeconds: meta?.cpu_seconds ?? 0,
      });
    }

    return {
      candidateId: candidate.id,
      candidateLabel: candidate.label,
      engineLicense: candidate.engineLicense,
      phonemizerLicense: candidate.phonemizerLicense,
      modelLicenseNote: candidate.modelLicenseNote,
      modelCardText: parsed.model_card_text ?? "",
      artifacts,
      timings: {
        coldStartMs,
        totalWallMs: Date.now() - startedAt,
        totalCpuSeconds: Math.round(totalCpuSeconds * 1000) / 1000,
        sandboxActiveCpuMs: sandbox.activeCpuUsageMs ?? null,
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
