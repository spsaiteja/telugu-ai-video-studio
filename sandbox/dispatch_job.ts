import { readFileSync } from "node:fs";
import path from "node:path";
import { assertNoForbiddenEnv } from "@/lib/config";
import { getErrorMessage } from "@/lib/errors";
import { logSafe } from "@/lib/safe-log";
import {
  DEFAULT_SANDBOX_TIMEOUT_MS,
  DEFAULT_SANDBOX_VCPUS,
  resolveSandboxCredentials,
  sanitizeWorkerEnv,
} from "@/lib/sandbox-runner";
import type { VideoScript } from "@/lib/script-schema";
import { getActiveSnapshotId, setActiveSnapshotId } from "@/lib/snapshot-store";
import { buildPhase1Snapshot } from "@/sandbox/build_snapshot";

export interface CharacterPackDownload {
  slug: string;
  expression: string;
  mouth: string;
  signedUrl: string;
}

export interface CharacterVoiceOverride {
  voice_id: string;
  pitch_factor: number;
  speed_factor: number;
}

export interface DispatchJobInput {
  jobId: string;
  script: VideoScript;
  workerTokenPlaintext: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  uploadSignedUrl: string;
  storageKey: string;
  userId: string;
  degradedBackgrounds: boolean;
  characterPackUrls?: CharacterPackDownload[];
  voiceProfiles?: Record<string, CharacterVoiceOverride>;
}

const JOB_WRAPPER_PY = `
import hashlib, json, os, subprocess, threading, urllib.request
from pathlib import Path

cfg = json.loads(open("/tmp/job_cfg.json", "r", encoding="utf-8").read())
supabase_url = cfg["supabase_url"].rstrip("/")
anon_key = cfg["supabase_anon_key"]
worker_token = cfg["worker_token"]
upload_url = cfg["upload_signed_url"]
token_hash = hashlib.sha256(worker_token.encode("utf-8")).hexdigest()
current_stage = "backgrounds"

def rpc(fn_name, body):
    req = urllib.request.Request(
        f"{supabase_url}/rest/v1/rpc/{fn_name}",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "apikey": anon_key,
            "Authorization": f"Bearer {anon_key}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8").strip()
        return json.loads(raw) if raw else None

stop_hb = threading.Event()
def heartbeat_loop():
    while not stop_hb.is_set():
        try:
            rpc("worker_heartbeat", {"p_token_hash": token_hash, "p_stage": current_stage})
        except Exception:
            pass
        stop_hb.wait(10.0)

hb = threading.Thread(target=heartbeat_loop, daemon=True)
hb.start()

try:
    if rpc("worker_check_killswitch", {"p_token_hash": token_hash}):
        rpc("worker_fail_job", {
            "p_token_hash": token_hash,
            "p_error_detail": "Stopped by kill switch.",
            "p_user_message_te": cfg["msg_killswitch_te"],
            "p_user_message_en": cfg["msg_killswitch_en"],
            "p_status": "paused_killswitch",
        })
        raise SystemExit(0)

    # Download owner-approved character PNGs via short-lived signed GET URLs (zero admin keys)
    packs_dir = Path("/tmp/char_packs")
    packs_dir.mkdir(parents=True, exist_ok=True)
    for item in cfg.get("character_pack_urls", []):
        target_dir = packs_dir / item["slug"]
        target_dir.mkdir(parents=True, exist_ok=True)
        dest = target_dir / f"{item['expression']}_{item['mouth']}.png"
        try:
            urllib.request.urlretrieve(item["signedUrl"], str(dest))
        except Exception:
            pass

    vp_path = Path("/tmp/voice_profiles.json")
    vp_path.write_text(json.dumps(cfg.get("voice_profiles", {})), encoding="utf-8")

    current_stage = "compose"
    rpc("worker_update_stage", {"p_token_hash": token_hash, "p_stage": "backgrounds", "p_status": "running"})
    proc = subprocess.run(
        [
            "python3", "/tmp/poc_render.py", "/tmp/job_script.json",
            "--packs-dir", str(packs_dir),
            "--voice-profiles", str(vp_path),
        ],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        rpc("worker_update_stage", {"p_token_hash": token_hash, "p_stage": "compose", "p_status": "failed"})
        raise RuntimeError(proc.stderr[-600:])

    result = json.loads(proc.stdout.strip().splitlines()[-1])

    # Re-check kill switch before final upload
    if rpc("worker_check_killswitch", {"p_token_hash": token_hash}):
        rpc("worker_fail_job", {
            "p_token_hash": token_hash,
            "p_error_detail": "Stopped by kill switch before upload.",
            "p_user_message_te": cfg["msg_killswitch_te"],
            "p_user_message_en": cfg["msg_killswitch_en"],
            "p_status": "paused_killswitch",
        })
        raise SystemExit(0)

    current_stage = "upload"
    rpc("worker_update_stage", {"p_token_hash": token_hash, "p_stage": "upload", "p_status": "running"})
    mp4_bytes = open(result["output_path"], "rb").read()

    # Upload directly to private Supabase Storage via per-job signed PUT URL (OQ-03)
    put_req = urllib.request.Request(
        upload_url,
        data=mp4_bytes,
        headers={"Content-Type": "video/mp4"},
        method="PUT",
    )
    with urllib.request.urlopen(put_req, timeout=60) as put_resp:
        if put_resp.status >= 300:
            raise RuntimeError(f"Signed upload failed: HTTP {put_resp.status}")

    for stage_item in result.get("stages", []):
        if stage_item["stage"] in ("story", "script"):
            continue
        rpc("worker_update_stage", {
            "p_token_hash": token_hash,
            "p_stage": stage_item["stage"],
            "p_status": "done",
            "p_output": {"ms": stage_item["ms"]},
        })

    rpc("worker_record_usage", {
        "p_token_hash": token_hash,
        "p_provider": "sandbox",
        "p_stage": "compose",
        "p_units": float(result.get("cpu_seconds_est", 0)),
        "p_ok": True,
    })

    # Atomically insert media_assets row, set status='succeeded', and revoke worker_token
    rpc("worker_finish_job", {
        "p_token_hash": token_hash,
        "p_storage_key": cfg["storage_key"],
        "p_bytes": int(result.get("mp4_bytes", len(mp4_bytes))),
        "p_mime": "video/mp4",
        "p_cpu_seconds_est": float(result.get("cpu_seconds_est", 0)),
        "p_duration_ms": int(result.get("duration_ms", 0)),
    })
except SystemExit:
    pass
except Exception as exc:
    try:
        rpc("worker_fail_job", {
            "p_token_hash": token_hash,
            "p_error_detail": str(exc)[:900],
            "p_user_message_te": cfg["msg_failed_te"],
            "p_user_message_en": cfg["msg_failed_en"],
            "p_status": "failed",
        })
    except Exception:
        pass
finally:
    stop_hb.set()
`;

/**
 * Resolves the active snapshot ID from DB, rebuilding once automatically on miss (AC-HARD-1).
 */
export async function resolveOrRebuildSnapshotId(
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  const existing = await getActiveSnapshotId(undefined, env);
  if (existing?.snapshotId) {
    return existing.snapshotId;
  }
  logSafe("warn", "snapshot_missing_rebuilding", {});
  const built = await buildPhase1Snapshot(env);
  await setActiveSnapshotId(built.snapshotId, {
    size_bytes: built.sizeBytes,
    expires_at: built.expiresAt,
    rebuilt_automatically: true,
    created_at: new Date().toISOString(),
  });
  return built.snapshotId;
}

/**
 * Launches a detached, non-persistent Vercel Sandbox worker for a job (OQ-03, OQ-10).
 * Injects ONLY the short-lived per-job `worker_token` + single-file signed PUT URL
 * + short-lived signed GET URLs for approved character PNGs.
 * NEVER injects `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, or `VERCEL_TOKEN`.
 */
export async function dispatchDetachedJobWorker(
  input: DispatchJobInput,
  env: Record<string, string | undefined> = process.env,
): Promise<{ sandboxId: string; snapshotId: string }> {
  assertNoForbiddenEnv(env);
  const snapshotId = await resolveOrRebuildSnapshotId(env);
  const supabaseHost = new URL(input.supabaseUrl).hostname;
  const vcpus = Math.min(Math.max(Number(env.SANDBOX_VCPUS ?? DEFAULT_SANDBOX_VCPUS) || 2, 1), 4);
  const workerSource = readFileSync(
    path.resolve(process.cwd(), "worker/poc_render.py"),
    "utf8",
  );

  // Explicit guard proving zero privileged secrets enter Sandbox env
  const safeEnv = sanitizeWorkerEnv({
    JOB_ID: input.jobId,
    DEGRADED_BACKGROUNDS: input.degradedBackgrounds ? "1" : "0",
  });

  const { Sandbox } = await import("@vercel/sandbox");
  const sandbox = await Sandbox.create({
    source: { type: "snapshot", snapshotId },
    persistent: false,
    resources: { vcpus },
    timeout: Math.min(DEFAULT_SANDBOX_TIMEOUT_MS, 40 * 60 * 1000),
    networkPolicy: { allow: [supabaseHost] },
    env: safeEnv,
    ...resolveSandboxCredentials(env),
  });

  const ksMsg = getErrorMessage("KILL_SWITCH");
  const failMsg = getErrorMessage("RENDER_FAILED");
  const jobCfg = {
    job_id: input.jobId,
    supabase_url: input.supabaseUrl,
    supabase_anon_key: input.supabaseAnonKey,
    worker_token: input.workerTokenPlaintext,
    upload_signed_url: input.uploadSignedUrl,
    storage_key: input.storageKey,
    character_pack_urls: input.characterPackUrls ?? [],
    voice_profiles: input.voiceProfiles ?? {},
    msg_killswitch_te: ksMsg.te,
    msg_killswitch_en: ksMsg.en,
    msg_failed_te: failMsg.te,
    msg_failed_en: failMsg.en,
  };

  await sandbox.writeFiles([
    { path: "/tmp/poc_render.py", content: Buffer.from(workerSource, "utf8") },
    { path: "/tmp/job_script.json", content: Buffer.from(JSON.stringify(input.script), "utf8") },
    { path: "/tmp/job_cfg.json", content: Buffer.from(JSON.stringify(jobCfg), "utf8") },
    { path: "/tmp/job_worker.py", content: Buffer.from(JOB_WRAPPER_PY, "utf8") },
  ]);

  await sandbox.runCommand({
    cmd: "python3",
    args: ["/tmp/job_worker.py"],
    detached: true,
  });

  logSafe("info", "sandbox_job_dispatched", { jobId: input.jobId, snapshotId });
  return { sandboxId: sandbox.name, snapshotId };
}
