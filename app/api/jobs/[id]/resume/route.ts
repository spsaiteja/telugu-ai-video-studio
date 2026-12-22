import { NextResponse } from "next/server";
import { getErrorMessage } from "@/lib/errors";
import { getNextPendingStage, MAX_AUTO_RESUMES, type StageRecord } from "@/lib/job-machine";
import { isResumableJobStatus, type JobStatus } from "@/lib/job-states";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";
import { issueWorkerToken } from "@/lib/worker-token";

export const dynamic = "force-dynamic";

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
      .select("id, user_id, status, auto_resumes, resume_after")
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

  const nextAutoCount =
    job.status === "failed_stale" ? Number(job.auto_resumes ?? 0) + 1 : Number(job.auto_resumes ?? 0);

  await serviceClient.from("worker_tokens").update({ revoked: true }).eq("job_id", id);
  const newToken = issueWorkerToken();
  await serviceClient.from("worker_tokens").insert({
    job_id: id,
    token_hash: newToken.tokenHash,
    expires_at: newToken.expiresAt,
  });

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
