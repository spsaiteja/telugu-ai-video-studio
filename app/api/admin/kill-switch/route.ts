import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

const KillSwitchSchema = z.object({
  on: z.boolean(),
  reason: z.string().trim().max(200).default(""),
});

export async function GET(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { data } = await auth.ctx.serviceClient
    .from("app_flags")
    .select("value, updated_at")
    .eq("key", "kill_switch")
    .maybeSingle();

  return NextResponse.json(
    { ok: true, kill_switch: data?.value ?? { on: false, reason: "" }, updated_at: data?.updated_at ?? null },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.ctx.role !== "admin") {
    return NextResponse.json({ ok: false, error: "Admin role required." }, { status: 403 });
  }

  const parsed = KillSwitchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid kill-switch payload." }, { status: 400 });
  }

  const value = { on: parsed.data.on, reason: parsed.data.reason };
  const { error } = await auth.ctx.serviceClient.from("app_flags").upsert(
    {
      key: "kill_switch",
      value,
      updated_at: new Date().toISOString(),
      updated_by: auth.ctx.user.id,
    },
    { onConflict: "key" },
  );

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, kill_switch: value }, { status: 200 });
}
