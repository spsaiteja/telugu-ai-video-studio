import { readFileSync } from "node:fs";
import path from "node:path";
import { assertNoForbiddenEnv } from "@/lib/config";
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
}

const JOB_WRAPPER_PY = `
import json, os, subprocess, threading, time, urllib.request, urllib.error

cfg = json.loads(open("/tmp/job_cfg.json", "r", encoding="utf-8").read())
supabase_url = cfg["supabase_url"].rstrip("/")
anon_key = cfg["supabase_anon_key"]
worker_token = cfg["worker_token"]
upload_url = cfg["upload_signed_url"]

import hashlib
token_hash = hashlib.sha256(worker_token.encode("utf-8")).hexdigest()

def rpc(fn_name, body):
    req = urllib.request.Request(
        f"{supabase_url}/rest/v1/rpc/{fn_name}",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "apikey": anon_key,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = resp.read().decode("utf-8").strip()
        return json.loads(raw) if raw else None

stop_hb = threading.Event()
def heartbeat_loop():
    while not stop_hb.is_set():
        try:
            rpc("worker_heartbeat", {"p_token_hash": token_hash, "p_stage": "compose"})
        except Exception:
            pass
        stop_hb.wait(10.0)

hb = threading.Thread(target=heartbeat_loop, daemon=True)
hb.start()

try:
    if rpc("worker_check_killswitch", {"p_token_hash": token_hash}):
        raise SystemExit(0)

    rpc("worker_update_stage", {"p_token_hash": token_hash, "p_stage": "compose", "p_status": "running"})
    proc = subprocess.run(
        ["python3", "/tmp/poc_render.py", "/tmp/job_script.json"],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        rpc("worker_update_stage", {"p_token_hash": token_hash, "p_stage": "compose", "p_status": "failed"})
        raise RuntimeError(proc.stderr[-600:])

    result = json.loads(proc.stdout.strip().splitlines()[-1])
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
    rpc("worker_update_stage", {
        "p_token_hash": token_hash,
        "p_stage": "upload",
        "p_status": "done",
        "p_output": {"bytes": result.get("mp4_bytes", 0), "storage_key": cfg["storage_key"]},
    })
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
 * Injects ONLY the short-lived per-job `worker_token` + single-file signed PUT URL.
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

  const jobCfg = {
    job_id: input.jobId,
    supabase_url: input.supabaseUrl,
    supabase_anon_key: input.supabaseAnonKey,
    worker_token: input.workerTokenPlaintext,
    upload_signed_url: input.uploadSignedUrl,
    storage_key: input.storageKey,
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
