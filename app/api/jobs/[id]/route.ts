import { NextResponse } from "next/server";
import { getErrorMessage } from "@/lib/errors";
import { reconcileStaleJob } from "@/lib/job-machine";
import type { JobStatus } from "@/lib/job-states";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { id } = await context.params;
  const { user, role, serviceClient } = auth.ctx;

  const { data: job, error } = await serviceClient
    .from("generation_jobs")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  if (!job) {
    return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
  }
  if (job.user_id !== user.id && role !== "admin") {
    return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  // Lazy watchdog check (OQ-01 no cron; OQ-02 `failed_stale`)
  const rec = reconcileStaleJob({
    id: job.id as string,
    status: job.status as JobStatus,
    heartbeat_at: (job.heartbeat_at as string | null) ?? null,
    auto_resumes: (job.auto_resumes as number) ?? 0,
  });

  let updatedJob = job;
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
    updatedJob = { ...job, status: rec.nextStatus, user_message_te: msg.te, user_message_en: msg.en };
  }

  const { data: stages } = await serviceClient
    .from("job_stages")
    .select("stage, position, status, attempts, output, started_at, finished_at")
    .eq("job_id", id)
    .order("position", { ascending: true });

  // Strip admin-only technical error_detail for non-admins
  const safeJob = role === "admin" ? updatedJob : { ...updatedJob, error_detail: undefined };

  return NextResponse.json(
    { ok: true, job: safeJob, stages: stages ?? [], can_auto_resume: rec.canAutoResume },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { id } = await context.params;
  const { user, role, serviceClient } = auth.ctx;

  const { data: job } = await serviceClient
    .from("generation_jobs")
    .select("id, user_id")
    .eq("id", id)
    .maybeSingle();

  if (!job) {
    return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
  }
  if (job.user_id !== user.id && role !== "admin") {
    return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  const { error } = await serviceClient.from("generation_jobs").delete().eq("id", id);
  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, deleted: id }, { status: 200 });
}
