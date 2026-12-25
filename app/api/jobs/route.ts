import { NextResponse } from "next/server";
import { z } from "zod";
import { canUserUseCharacterInJob, clampVoiceSpeed, semitonesToPitchFactor } from "@/lib/character-pack";
import { getErrorMessage } from "@/lib/errors";
import { QuotaExhaustedError } from "@/lib/gemini-script";
import {
  buildInitialStages,
  DEFAULT_MONTHLY_CPU_BUDGET_S,
  DEFAULT_STORAGE_CAP_BYTES,
  dubaiDayStartIso,
  evaluateJobCreationGates,
  reconcileStaleJob,
} from "@/lib/job-machine";
import type { JobStatus } from "@/lib/job-states";
import { KillSwitchActiveError, nextQuotaResumeIso } from "@/lib/provider-guard";
import { logSafe } from "@/lib/safe-log";
import { checkIdeaSafety, sanitizeStoryIdea } from "@/lib/safety";
import type { CharacterSlug } from "@/lib/script-schema";
import { generateGuardedScript } from "@/lib/script-runner";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";
import { issueWorkerToken } from "@/lib/worker-token";
import { dispatchDetachedJobWorker, type CharacterPackDownload } from "@/sandbox/dispatch_job";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CreateJobSchema = z.object({
  idea: z.string().trim().min(1).max(500),
  language: z.enum(["te", "en"]).default("te"),
  characterIds: z.array(z.string().uuid()).min(1).max(3),
  sceneCount: z.number().int().min(1).max(6).default(3),
  targetSeconds: z.number().int().min(8).max(30).default(20),
});

export async function GET(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { user, serviceClient } = auth.ctx;
  const { data: jobs, error } = await serviceClient
    .from("generation_jobs")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  // Enrich jobs with `title_te` (from stories.script) and `keep` (from output media_assets)
  // so Agent B's Library UI renders real titles and keep stars directly.
  const storyIds = Array.from(
    new Set((jobs ?? []).map((j) => j.story_id as string | null).filter((id): id is string => Boolean(id))),
  );
  const assetIds = Array.from(
    new Set((jobs ?? []).map((j) => j.output_asset_id as string | null).filter((id): id is string => Boolean(id))),
  );

  const [{ data: stories }, { data: assets }] = await Promise.all([
    storyIds.length
      ? serviceClient.from("stories").select("id, idea, script").in("id", storyIds)
      : Promise.resolve({ data: [] as Array<{ id: string; idea: string; script: { title_te?: string } | null }> }),
    assetIds.length
      ? serviceClient.from("media_assets").select("id, keep").in("id", assetIds)
      : Promise.resolve({ data: [] as Array<{ id: string; keep: boolean }> }),
  ]);

  const titleByStory = new Map<string, string>();
  for (const s of stories ?? []) {
    const titleTe = (s.script as { title_te?: string } | null)?.title_te;
    titleByStory.set(s.id as string, titleTe?.trim() || (s.idea as string));
  }
  const keepByAsset = new Map<string, boolean>();
  for (const a of assets ?? []) {
    keepByAsset.set(a.id as string, Boolean(a.keep));
  }

  // Lazy watchdog reconcile (no cron, OQ-01; marks stale >90s as `failed_stale`, OQ-02)
  const reconciled = [];
  for (const job of jobs ?? []) {
    const rec = reconcileStaleJob({
      id: job.id as string,
      status: job.status as JobStatus,
      heartbeat_at: (job.heartbeat_at as string | null) ?? null,
      auto_resumes: (job.auto_resumes as number) ?? 0,
    });
    const extra = {
      title_te: job.story_id ? titleByStory.get(job.story_id as string) ?? null : null,
      keep: job.output_asset_id ? keepByAsset.get(job.output_asset_id as string) ?? false : false,
    };
    if (rec.changed) {
      const msg = getErrorMessage("STALE_JOB");
      await serviceClient
        .from("generation_jobs")
        .update({
          status: rec.nextStatus,
          user_message_te: msg.te,
          user_message_en: msg.en,
          error_detail: rec.reason ?? "Heartbeat stale",
        })
        .eq("id", job.id);
      reconciled.push({
        ...job,
        ...extra,
        status: rec.nextStatus,
        user_message_te: msg.te,
        user_message_en: msg.en,
      });
    } else {
      reconciled.push({ ...job, ...extra });
    }
  }

  return NextResponse.json({ ok: true, jobs: reconciled }, { status: 200 });
}

export async function POST(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  let parsedBody: z.infer<typeof CreateJobSchema>;
  try {
    const parsed = CreateJobSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "Invalid job request.", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    parsedBody = parsed.data;
  } catch {
    return NextResponse.json({ ok: false, error: "Malformed JSON body." }, { status: 400 });
  }

  // Content safety & prompt-injection neutralization (AC-HARD-6, AC-HARD-7)
  const safety = checkIdeaSafety(parsedBody.idea);
  if (!safety.safe) {
    return NextResponse.json(
      {
        ok: false,
        code: "CONTENT_UNSAFE",
        message: { te: safety.messageTe, en: safety.messageEn },
      },
      { status: 400 },
    );
  }
  const cleanIdea = sanitizeStoryIdea(parsedBody.idea);

  const { user, dailyJobCap, serviceClient } = auth.ctx;

  // Gather kill switch, caps, storage, monthly Sandbox CPU budget & selected characters
  const [
    { data: ksRow },
    { data: capRow },
    { count: jobsTodayCount },
    { data: activeJobs },
    { data: storageUsed },
    { data: cpuUsed },
    { data: cpuLimitRow },
    { data: selectedChars },
  ] = await Promise.all([
    serviceClient.from("app_flags").select("value").eq("key", "kill_switch").maybeSingle(),
    serviceClient.from("app_flags").select("value").eq("key", "storage_cap_bytes").maybeSingle(),
    serviceClient
      .from("generation_jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .gte("created_at", dubaiDayStartIso()),
    serviceClient
      .from("generation_jobs")
      .select("id")
      .eq("user_id", user.id)
      .in("status", ["queued", "running"])
      .limit(1),
    serviceClient.rpc("storage_used"),
    serviceClient.rpc("usage_in_period", { p_provider: "sandbox" }),
    serviceClient
      .from("provider_limits")
      .select("budget_limit, safety_margin")
      .eq("provider", "sandbox")
      .maybeSingle(),
    serviceClient
      .from("characters")
      .select("id, slug, approved, owner_user_id, voice_id, voice_pitch_semitones, voice_speed")
      .in("id", parsedBody.characterIds),
  ]);

  const killSwitchOn = Boolean((ksRow?.value as { on?: boolean } | null)?.on);
  const capVal = capRow?.value as { bytes?: number } | number | null;
  const storageCapBytes =
    typeof capVal === "number"
      ? capVal
      : typeof capVal?.bytes === "number"
        ? capVal.bytes
        : DEFAULT_STORAGE_CAP_BYTES;
  const sandboxCpuBudgetS = cpuLimitRow
    ? Number(cpuLimitRow.budget_limit) * Number(cpuLimitRow.safety_margin)
    : DEFAULT_MONTHLY_CPU_BUDGET_S;

  const gate = evaluateJobCreationGates({
    killSwitchOn,
    jobsToday: jobsTodayCount ?? 0,
    dailyJobCap,
    hasActiveJob: (activeJobs ?? []).length > 0,
    storageUsedBytes: Number(storageUsed ?? 0),
    storageCapBytes,
    sandboxCpuUsedS: Number(cpuUsed ?? 0),
    sandboxCpuBudgetS,
  });

  if (!gate.allowed) {
    return NextResponse.json(
      { ok: false, code: gate.code, message: getErrorMessage(gate.code) },
      { status: gate.status },
    );
  }

  // Enforce AC-CHAR-2 + strict user isolation: only approved global chars or user's own approved chars
  const approvedChars = (selectedChars ?? []).filter((c) =>
    canUserUseCharacterInJob(
      {
        approved: Boolean(c.approved),
        owner_user_id: (c.owner_user_id as string | null) ?? null,
      },
      user.id,
    ),
  );
  if (approvedChars.length === 0) {
    return NextResponse.json(
      { ok: false, error: "Please select at least one approved character." },
      { status: 400 },
    );
  }
  const characterSlugs = approvedChars.map((c) => c.slug as CharacterSlug);

  // Insert story + queued job + 8 ordered stage rows + hashed least-privilege worker token (OQ-03)
  const { data: story, error: storyErr } = await serviceClient
    .from("stories")
    .insert({ user_id: user.id, idea: cleanIdea, language: parsedBody.language })
    .select("id")
    .single();

  if (storyErr || !story) {
    return NextResponse.json({ ok: false, error: storyErr?.message ?? "Story insert failed." }, { status: 500 });
  }

  const { data: job, error: jobErr } = await serviceClient
    .from("generation_jobs")
    .insert({
      user_id: user.id,
      story_id: story.id,
      status: "queued",
      current_stage: "story",
      character_ids: approvedChars.map((c) => c.id as string),
      scene_count: parsedBody.sceneCount,
      target_seconds: parsedBody.targetSeconds,
      degraded_backgrounds: true, // Phase 7 MVP uses built-in flat-cartoon presets (zero paid image calls)
    })
    .select("id, status, created_at")
    .single();

  if (jobErr || !job) {
    return NextResponse.json({ ok: false, error: jobErr?.message ?? "Job insert failed." }, { status: 500 });
  }

  const stages = buildInitialStages().map((s) => ({
    job_id: job.id,
    stage: s.stage,
    position: s.position,
    status: s.status,
    attempts: s.attempts,
  }));
  await serviceClient.from("job_stages").insert(stages);

  // Step 1+2: Generate story & script strictly server-side through guardedCall()
  // (LLM API keys NEVER enter the Sandbox microVM!)
  let generated;
  try {
    generated = await generateGuardedScript({
      idea: cleanIdea,
      characters: characterSlugs,
      sceneCount: parsedBody.sceneCount,
      jobId: job.id as string,
      serviceClient,
    });
  } catch (err) {
    if (err instanceof KillSwitchActiveError) {
      const msg = getErrorMessage("KILL_SWITCH");
      await serviceClient
        .from("generation_jobs")
        .update({ status: "paused_killswitch", user_message_te: msg.te, user_message_en: msg.en })
        .eq("id", job.id);
      return NextResponse.json({ ok: false, code: "KILL_SWITCH", message: msg, jobId: job.id }, { status: 503 });
    }
    if (err instanceof QuotaExhaustedError) {
      const msg = getErrorMessage("QUOTA_DAILY");
      await serviceClient
        .from("generation_jobs")
        .update({
          status: "paused_quota",
          resume_after: nextQuotaResumeIso("day"),
          user_message_te: msg.te,
          user_message_en: msg.en,
        })
        .eq("id", job.id);
      return NextResponse.json({ ok: false, code: "QUOTA_DAILY", message: msg, jobId: job.id }, { status: 429 });
    }
    const msg = getErrorMessage("SCRIPT_INVALID");
    await serviceClient
      .from("generation_jobs")
      .update({
        status: "failed",
        user_message_te: msg.te,
        user_message_en: msg.en,
        error_detail: err instanceof Error ? err.message.slice(0, 500) : "Script generation failed",
        finished_at: new Date().toISOString(),
      })
      .eq("id", job.id);
    return NextResponse.json({ ok: false, code: "SCRIPT_INVALID", message: msg, jobId: job.id }, { status: 500 });
  }

  // Persist generated script & mark story + script stages done atomically (idempotent resume!)
  await Promise.all([
    serviceClient.from("stories").update({ script: generated.script }).eq("id", story.id),
    serviceClient
      .from("job_stages")
      .update({
        status: "done",
        output: { provider: generated.provider, model: generated.model, title_te: generated.script.title_te },
        finished_at: new Date().toISOString(),
      })
      .eq("job_id", job.id)
      .in("stage", ["story", "script"]),
  ]);

  // Step 3: Issue least-privilege worker token + single-file signed PUT URL + signed char PNG GET URLs
  const workerToken = issueWorkerToken();
  await serviceClient.from("worker_tokens").insert({
    job_id: job.id,
    token_hash: workerToken.tokenHash,
    expires_at: workerToken.expiresAt,
  });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const storage = createStorageAdapter();
  const storageKey = `users/${user.id}/jobs/${job.id}/final.mp4`;
  const uploadTarget = await storage.createSignedUploadUrl(storageKey);

  const { data: charAssets } = await serviceClient
    .from("character_assets")
    .select("character_id, expression, mouth, storage_key")
    .in("character_id", approvedChars.map((c) => c.id as string));

  const slugById = new Map(approvedChars.map((c) => [c.id as string, c.slug as string]));
  const characterPackUrls: CharacterPackDownload[] = [];
  for (const asset of charAssets ?? []) {
    const slug = slugById.get(asset.character_id as string);
    if (!slug) continue;
    try {
      const signedUrl = await storage.createSignedGetUrl(
        asset.storage_key as string,
        MAX_SIGNED_URL_SECONDS,
      );
      characterPackUrls.push({
        slug,
        expression: asset.expression as string,
        mouth: asset.mouth as string,
        signedUrl,
      });
    } catch {
      // Optional asset missing — worker falls back cleanly to neutral/placeholder sprite
    }
  }

  const voiceProfiles: Record<string, { voice_id: string; pitch_factor: number; speed_factor: number }> = {};
  for (const c of approvedChars) {
    voiceProfiles[c.slug as string] = {
      voice_id: (c.voice_id as string | null) ?? "piper_padmavathi",
      pitch_factor: semitonesToPitchFactor(Number(c.voice_pitch_semitones ?? 0)),
      speed_factor: clampVoiceSpeed(Number(c.voice_speed ?? 1.0)),
    };
  }

  // Step 4: Launch detached non-persistent Vercel Sandbox worker
  try {
    const dispatched = await dispatchDetachedJobWorker({
      jobId: job.id as string,
      script: generated.script,
      workerTokenPlaintext: workerToken.plaintextToken,
      supabaseUrl,
      supabaseAnonKey,
      uploadSignedUrl: uploadTarget.signedUrl,
      storageKey,
      userId: user.id,
      degradedBackgrounds: true,
      characterPackUrls,
      voiceProfiles,
    });

    await serviceClient
      .from("generation_jobs")
      .update({
        status: "running",
        current_stage: "backgrounds",
        sandbox_id: dispatched.sandboxId,
        heartbeat_at: new Date().toISOString(),
        attempts: 1,
      })
      .eq("id", job.id);

    logSafe("info", "job_created_and_dispatched", {
      jobId: job.id,
      sceneCount: parsedBody.sceneCount,
      provider: generated.provider,
    });

    return NextResponse.json(
      { ok: true, jobId: job.id, status: "running", created_at: job.created_at },
      { status: 201 },
    );
  } catch (err) {
    const msg = getErrorMessage("RENDER_FAILED");
    await serviceClient
      .from("generation_jobs")
      .update({
        status: "failed_stale",
        user_message_te: msg.te,
        user_message_en: msg.en,
        error_detail: err instanceof Error ? err.message.slice(0, 500) : "Sandbox dispatch failed",
      })
      .eq("id", job.id);
    logSafe("error", "job_dispatch_failed", {
      jobId: job.id,
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ ok: false, code: "RENDER_FAILED", message: msg, jobId: job.id }, { status: 500 });
  }
}
