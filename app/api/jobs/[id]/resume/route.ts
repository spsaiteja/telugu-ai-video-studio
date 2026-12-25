import { NextResponse } from "next/server";
import { clampVoiceSpeed, semitonesToPitchFactor } from "@/lib/character-pack";
import { getErrorMessage } from "@/lib/errors";
import { getNextPendingStage, MAX_AUTO_RESUMES, type StageRecord } from "@/lib/job-machine";
import { isResumableJobStatus, type JobStatus } from "@/lib/job-states";
import { logSafe } from "@/lib/safe-log";
import type { VideoScript } from "@/lib/script-schema";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";
import { issueWorkerToken } from "@/lib/worker-token";
import { dispatchDetachedJobWorker, type CharacterPackDownload } from "@/sandbox/dispatch_job";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { id } = await context.params;
  const { user, role, serviceClient } = auth.ctx;

  const [{ data: job }, { data: ksRow }] = await Promise.all([
    serviceClient
      .from("generation_jobs")
      .select("id, user_id, story_id, character_ids, status, auto_resumes, resume_after, attempts")
      .eq("id", id)
      .maybeSingle(),
    serviceClient.from("app_flags").select("value").eq("key", "kill_switch").maybeSingle(),
  ]);

  if (!job) {
    return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
  }
  if (job.user_id !== user.id && role !== "admin") {
    return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  const ksOn = Boolean((ksRow?.value as { on?: boolean } | null)?.on);
  if (ksOn) {
    return NextResponse.json(
      { ok: false, code: "KILL_SWITCH", message: getErrorMessage("KILL_SWITCH") },
      { status: 503 },
    );
  }

  if (!isResumableJobStatus(job.status as JobStatus)) {
    return NextResponse.json(
      { ok: false, error: `Job in status "${job.status}" cannot be resumed.` },
      { status: 409 },
    );
  }

  if (job.status === "paused_quota" && job.resume_after && Date.parse(job.resume_after as string) > Date.now()) {
    return NextResponse.json(
      { ok: false, code: "QUOTA_DAILY", message: getErrorMessage("QUOTA_DAILY") },
      { status: 429 },
    );
  }

  const { data: stages } = await serviceClient
    .from("job_stages")
    .select("stage, position, status, attempts")
    .eq("job_id", id)
    .order("position", { ascending: true });

  const nextStage = getNextPendingStage((stages ?? []) as StageRecord[]);
  if (!nextStage) {
    return NextResponse.json({ ok: false, error: "All stages already completed." }, { status: 409 });
  }

  // Reload stored script so resuming NEVER double-spends LLM quota
  const { data: story } = job.story_id
    ? await serviceClient.from("stories").select("script").eq("id", job.story_id).maybeSingle()
    : { data: null };
  const script = (story?.script as VideoScript | null) ?? null;

  const nextAutoCount =
    job.status === "failed_stale" ? Number(job.auto_resumes ?? 0) + 1 : Number(job.auto_resumes ?? 0);

  await serviceClient.from("worker_tokens").update({ revoked: true }).eq("job_id", id);
  const newToken = issueWorkerToken();
  await serviceClient.from("worker_tokens").insert({
    job_id: id,
    token_hash: newToken.tokenHash,
    expires_at: newToken.expiresAt,
  });

  if (!script) {
    await serviceClient
      .from("generation_jobs")
      .update({
        status: "queued",
        current_stage: nextStage,
        auto_resumes: nextAutoCount,
        user_message_te: null,
        user_message_en: null,
      })
      .eq("id", id);

    return NextResponse.json(
      {
        ok: true,
        jobId: id,
        status: "queued",
        resume_from_stage: nextStage,
        auto_resumes: nextAutoCount,
        max_auto_resumes: MAX_AUTO_RESUMES,
      },
      { status: 200 },
    );
  }

  const storage = createStorageAdapter();
  const storageKey = `users/${job.user_id as string}/jobs/${id}/final.mp4`;
  const uploadTarget = await storage.createSignedUploadUrl(storageKey);

  const charIds = (job.character_ids as string[]) ?? [];
  const [{ data: chars }, { data: charAssets }] = await Promise.all([
    charIds.length
      ? serviceClient
          .from("characters")
          .select("id, slug, voice_id, voice_pitch_semitones, voice_speed")
          .in("id", charIds)
      : Promise.resolve({
          data: [] as Array<{
            id: string;
            slug: string;
            voice_id: string | null;
            voice_pitch_semitones: number | null;
            voice_speed: number | null;
          }>,
        }),
    charIds.length
      ? serviceClient
          .from("character_assets")
          .select("character_id, expression, mouth, storage_key")
          .in("character_id", charIds)
      : Promise.resolve({ data: [] as Array<{ character_id: string; expression: string; mouth: string; storage_key: string }> }),
  ]);

  const slugById = new Map((chars ?? []).map((c) => [c.id, c.slug]));
  const characterPackUrls: CharacterPackDownload[] = [];
  for (const asset of charAssets ?? []) {
    const slug = slugById.get(asset.character_id);
    if (!slug) continue;
    try {
      const signedUrl = await storage.createSignedGetUrl(asset.storage_key, MAX_SIGNED_URL_SECONDS);
      characterPackUrls.push({
        slug,
        expression: asset.expression,
        mouth: asset.mouth,
        signedUrl,
      });
    } catch {
      // Optional asset missing — fallback to placeholder sprite
    }
  }

  const voiceProfiles: Record<string, { voice_id: string; pitch_factor: number; speed_factor: number }> = {};
  for (const c of chars ?? []) {
    voiceProfiles[c.slug] = {
      voice_id: c.voice_id ?? "piper_padmavathi",
      pitch_factor: semitonesToPitchFactor(Number(c.voice_pitch_semitones ?? 0)),
      speed_factor: clampVoiceSpeed(Number(c.voice_speed ?? 1.0)),
    };
  }

  const dispatched = await dispatchDetachedJobWorker({
    jobId: id,
    script,
    workerTokenPlaintext: newToken.plaintextToken,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!,
    supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    uploadSignedUrl: uploadTarget.signedUrl,
    storageKey,
    userId: job.user_id as string,
    degradedBackgrounds: true,
    characterPackUrls,
    voiceProfiles,
  });

  await serviceClient
    .from("generation_jobs")
    .update({
      status: "running",
      current_stage: nextStage,
      sandbox_id: dispatched.sandboxId,
      heartbeat_at: new Date().toISOString(),
      auto_resumes: nextAutoCount,
      attempts: Number(job.attempts ?? 0) + 1,
      user_message_te: null,
      user_message_en: null,
    })
    .eq("id", id);

  logSafe("info", "job_resumed_and_dispatched", { jobId: id, nextStage, nextAutoCount });

  return NextResponse.json(
    {
      ok: true,
      jobId: id,
      status: "running",
      resume_from_stage: nextStage,
      auto_resumes: nextAutoCount,
      max_auto_resumes: MAX_AUTO_RESUMES,
    },
    { status: 200 },
  );
}
