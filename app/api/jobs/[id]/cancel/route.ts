import { NextResponse } from "next/server";
import { isTerminalJobStatus, type JobStatus } from "@/lib/job-states";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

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

  const { data: job } = await serviceClient
    .from("generation_jobs")
    .select("id, user_id, status")
    .eq("id", id)
    .maybeSingle();

  if (!job) {
    return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
  }
  if (job.user_id !== user.id && role !== "admin") {
    return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }
  if (isTerminalJobStatus(job.status as JobStatus)) {
    return NextResponse.json({ ok: false, error: `Job already ${job.status}.` }, { status: 409 });
  }

  await serviceClient
    .from("generation_jobs")
    .update({ status: "cancelled", finished_at: new Date().toISOString() })
    .eq("id", id);

  // Immediately revoke any active worker tokens for this job (OQ-03)
  await serviceClient.from("worker_tokens").update({ revoked: true }).eq("job_id", id);

  return NextResponse.json({ ok: true, jobId: id, status: "cancelled" }, { status: 200 });
}
