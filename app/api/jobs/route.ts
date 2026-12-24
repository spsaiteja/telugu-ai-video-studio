import { NextResponse } from "next/server";
import { z } from "zod";
import { getErrorMessage } from "@/lib/errors";
import {
  buildInitialStages,
  DEFAULT_MONTHLY_CPU_BUDGET_S,
  DEFAULT_STORAGE_CAP_BYTES,
  dubaiDayStartIso,
  evaluateJobCreationGates,
  reconcileStaleJob,
} from "@/lib/job-machine";
import type { JobStatus } from "@/lib/job-states";
import { checkIdeaSafety, sanitizeStoryIdea } from "@/lib/safety";
import { logSafe } from "@/lib/safe-log";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";
import { issueWorkerToken } from "@/lib/worker-token";

export const dynamic = "force-dynamic";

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

  // Lazy watchdog reconcile (no cron, OQ-01; marks stale >90s as `failed_stale`, OQ-02)
  const reconciled = [];
  for (const job of jobs ?? []) {
    const rec = reconcileStaleJob({
      id: job.id as string,
      status: job.status as JobStatus,
      heartbeat_at: (job.heartbeat_at as string | null) ?? null,
      auto_resumes: (job.auto_resumes as number) ?? 0,
    });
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
      reconciled.push({ ...job, status: rec.nextStatus, user_message_te: msg.te, user_message_en: msg.en });
    } else {
      reconciled.push(job);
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

  // Gather kill switch, caps, storage & monthly Sandbox CPU budget
  const [{ data: ksRow }, { data: capRow }, { count: jobsTodayCount }, { data: activeJobs }, { data: storageUsed }, { data: cpuUsed }, { data: cpuLimitRow }] =
    await Promise.all([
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
      serviceClient.from("provider_limits").select("budget_limit, safety_margin").eq("provider", "sandbox").maybeSingle(),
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
      character_ids: parsedBody.characterIds,
      scene_count: parsedBody.sceneCount,
      target_seconds: parsedBody.targetSeconds,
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

  const workerToken = issueWorkerToken();
  await serviceClient.from("worker_tokens").insert({
    job_id: job.id,
    token_hash: workerToken.tokenHash,
    expires_at: workerToken.expiresAt,
  });

  logSafe("info", "job_created", { jobId: job.id, sceneCount: parsedBody.sceneCount });

  // Never return workerToken plaintext to client! Only handed to Sandbox launcher.
  return NextResponse.json(
    { ok: true, jobId: job.id, status: job.status, created_at: job.created_at },
    { status: 201 },
  );
}
