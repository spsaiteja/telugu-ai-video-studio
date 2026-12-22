import { assertNoForbiddenEnv } from "@/lib/config";
import { resolveSandboxCredentials, SANDBOX_ARCHITECTURE, SANDBOX_BASE_IMAGE } from "@/lib/sandbox-runner";

export interface ParlerTestClip {
  id: string;
  speaker: string;
  text_te: string;
  description: string;
  wavBuffer: Buffer;
  bytes: number;
  synthWallMs: number;
}

export interface ParlerTestResult {
  clips: ParlerTestClip[];
  timings: {
    createMs: number;
    installMs: number;
    modelLoadMs: number;
    totalWallMs: number;
    totalCpuSeconds: number;
    peakRssKb: number;
  };
  sampleRate: number;
}

export const PARLER_TEST_LINES = [
  {
    id: "thatha_prakash",
    speaker: "Prakash (Thatha)",
    text_te: "అయ్యో బంటి! నా కళ్లద్దాలు ఎక్కడా కనిపించడం లేదు!",
    description:
      "Prakash speaks in a warm, surprised, expressive tone at a natural conversational pace with very clear studio audio and no background noise.",
  },
  {
    id: "banti_lalitha",
    speaker: "Lalitha (Banti)",
    text_te: "హాహాహా! తాత, ఒకసారి అద్దంలో చూడు! కళ్లద్దాలు నీ తల మీదే ఉన్నాయి!",
    description:
      "Lalitha speaks in a lively, cheerful, playful tone at a natural conversational pace with very clear studio audio and no background noise.",
  },
] as const;

const PARLER_PY = `
import json, os, resource, sys, time
import torch
import soundfile as sf
from parler_tts import ParlerTTSForConditionalGeneration
from transformers import AutoTokenizer

payload = json.loads(open("/tmp/parler_input.json", "r", encoding="utf-8").read())
token = os.environ.get("HF_TOKEN") or None
repo_id = "ai4bharat/indic-parler-tts"
device = "cpu"

t_load = time.monotonic()
model = ParlerTTSForConditionalGeneration.from_pretrained(repo_id, token=token).to(device)
tokenizer = AutoTokenizer.from_pretrained(repo_id, token=token)
description_tokenizer = AutoTokenizer.from_pretrained(
    model.config.text_encoder._name_or_path, token=token
)
model_load_ms = int((time.monotonic() - t_load) * 1000)

results = []
for item in payload["lines"]:
    t0 = time.monotonic()
    desc_ids = description_tokenizer(item["description"], return_tensors="pt").to(device)
    prompt_ids = tokenizer(item["text_te"], return_tensors="pt").to(device)
    with torch.no_grad():
        generation = model.generate(
            input_ids=desc_ids.input_ids,
            attention_mask=desc_ids.attention_mask,
            prompt_input_ids=prompt_ids.input_ids,
            prompt_attention_mask=prompt_ids.attention_mask,
        )
    audio = generation.cpu().numpy().squeeze()
    out_wav = f"/tmp/{item['id']}.wav"
    sf.write(out_wav, audio, model.config.sampling_rate)
    results.append({
        "id": item["id"],
        "synth_wall_ms": int((time.monotonic() - t0) * 1000),
        "bytes": os.path.getsize(out_wav),
    })

ru = resource.getrusage(resource.RUSAGE_SELF)
print(json.dumps({
    "model_load_ms": model_load_ms,
    "sample_rate": int(model.config.sampling_rate),
    "cpu_seconds": round(ru.ru_utime + ru.ru_stime, 3),
    "peak_rss_kb": int(ru.ru_maxrss),
    "results": results,
}))
`;

/**
 * Isolated 2-line cloud test of AI4Bharat Indic Parler-TTS (Apache 2.0).
 * Runs in a fresh non-persistent 4-vCPU Sandbox (no snapshot saved, zero impact
 * on existing Phase 1 snapshot or Hobby 15 GB lifetime quota).
 */
export async function runIndicParlerTest(
  env: Record<string, string | undefined> = process.env,
): Promise<ParlerTestResult> {
  assertNoForbiddenEnv(env);
  const hfToken = env.HF_TOKEN?.trim();
  if (!hfToken) {
    throw new Error(
      "HF_TOKEN is not configured. Accept the Apache 2.0 gate at huggingface.co/ai4bharat/indic-parler-tts and add a free Read token as HF_TOKEN in Vercel.",
    );
  }

  const startedAt = Date.now();
  const { Sandbox } = await import("@vercel/sandbox");
  const sandbox = await Sandbox.create({
    image: SANDBOX_BASE_IMAGE,
    architecture: SANDBOX_ARCHITECTURE,
    persistent: false,
    resources: { vcpus: 4 },
    timeout: 10 * 60 * 1000,
    env: {
      HF_TOKEN: hfToken,
      TOKENIZERS_PARALLELISM: "false",
    },
    ...resolveSandboxCredentials(env),
  });
  const createMs = Date.now() - startedAt;

  try {
    const tInstall = Date.now();
    // Use uv + Python 3.12 venv so torch/transformers/tokenizers/parler-tts install
    // instant prebuilt binary wheels (avoids compiling Rust tokenizers on Python 3.14).
    const installRes = await sandbox.runCommand("bash", [
      "-lc",
      [
        "set -euo pipefail",
        "curl -LsSf https://astral.sh/uv/install.sh | sh >/dev/null 2>&1",
        'export PATH="$HOME/.local/bin:$PATH"',
        "uv venv -p 3.12 /tmp/parler_venv >/dev/null 2>&1",
        // Force pure-CPU torch & torchaudio in a single resolve so parler-tts/dac cannot pull CUDA wheels (libcudart.so.13)
        "uv pip install --python /tmp/parler_venv/bin/python --no-cache -q " +
          "--index-strategy unsafe-best-match " +
          "--extra-index-url https://download.pytorch.org/whl/cpu " +
          "'torch==2.5.1+cpu' 'torchaudio==2.5.1+cpu' " +
          "soundfile 'transformers==4.46.1' 'sentencepiece==0.2.0' git+https://github.com/huggingface/parler-tts.git",
        "/tmp/parler_venv/bin/python -c \"import torch; print('torch=' + torch.__version__, 'cuda=' + str(torch.cuda.is_available()))\"",
      ].join(" && "),
    ]);
    if (installRes.exitCode !== 0) {
      throw new Error(
        `Indic Parler-TTS install failed: ${(await installRes.stderr()).slice(0, 800)}`,
      );
    }
    const installMs = Date.now() - tInstall;

    await sandbox.writeFiles([
      { path: "/tmp/parler_input.json", content: Buffer.from(JSON.stringify({ lines: PARLER_TEST_LINES }), "utf8") },
      { path: "/tmp/parler_run.py", content: Buffer.from(PARLER_PY, "utf8") },
    ]);

    const runRes = await sandbox.runCommand("/tmp/parler_venv/bin/python", [
      "-W",
      "ignore::SyntaxWarning",
      "/tmp/parler_run.py",
    ]);
    if (runRes.exitCode !== 0) {
      const errOut = await runRes.stderr();
      throw new Error(`Indic Parler-TTS generation failed: ${errOut.slice(-1200)}`);
    }

    const stdout = (await runRes.stdout()).trim();
    const lastLine = stdout.split(/\r?\n/).pop() ?? "";
    const parsed = JSON.parse(lastLine) as {
      model_load_ms: number;
      sample_rate: number;
      cpu_seconds: number;
      peak_rss_kb: number;
      results: Array<{ id: string; synth_wall_ms: number; bytes: number }>;
    };

    const clips: ParlerTestClip[] = [];
    for (const line of PARLER_TEST_LINES) {
      const meta = parsed.results.find((r) => r.id === line.id);
      const wavBuffer = await sandbox.readFileToBuffer({ path: `/tmp/${line.id}.wav` });
      if (!wavBuffer || wavBuffer.byteLength === 0) {
        throw new Error(`Missing WAV output for ${line.id}`);
      }
      clips.push({
        id: line.id,
        speaker: line.speaker,
        text_te: line.text_te,
        description: line.description,
        wavBuffer,
        bytes: wavBuffer.byteLength,
        synthWallMs: meta?.synth_wall_ms ?? 0,
      });
    }

    return {
      clips,
      sampleRate: parsed.sample_rate,
      timings: {
        createMs,
        installMs,
        modelLoadMs: parsed.model_load_ms,
        totalWallMs: Date.now() - startedAt,
        totalCpuSeconds: parsed.cpu_seconds,
        peakRssKb: parsed.peak_rss_kb,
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
