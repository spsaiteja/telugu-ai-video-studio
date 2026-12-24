import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

const KeepSchema = z.object({
  keep: z.boolean(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const parsed = KeepSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid payload." }, { status: 400 });
  }

  const { id } = await context.params;
  const { user, role, serviceClient } = auth.ctx;

  const { data: job } = await serviceClient
    .from("generation_jobs")
    .select("id, user_id, output_asset_id")
    .eq("id", id)
    .maybeSingle();

  if (!job) {
    return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
  }
  if (job.user_id !== user.id && role !== "admin") {
    return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }
  if (!job.output_asset_id) {
    return NextResponse.json({ ok: false, error: "Job has no output video yet." }, { status: 400 });
  }

  const { error } = await serviceClient
    .from("media_assets")
    .update({ keep: parsed.data.keep })
    .eq("id", job.output_asset_id);

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, jobId: id, keep: parsed.data.keep }, { status: 200 });
}
