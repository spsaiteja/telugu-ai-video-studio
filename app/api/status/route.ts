import { NextResponse } from "next/server";
import {
  DEFAULT_MONTHLY_CPU_BUDGET_S,
  DEFAULT_STORAGE_CAP_BYTES,
  dubaiDayStartIso,
} from "@/lib/job-machine";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { user, role, dailyJobCap, serviceClient } = auth.ctx;

  const [{ data: ksRow }, { data: capRow }, { count: jobsTodayCount }, { data: storageUsed }, { data: cpuUsed }, { data: cpuLimitRow }] =
    await Promise.all([
      serviceClient.from("app_flags").select("value").eq("key", "kill_switch").maybeSingle(),
      serviceClient.from("app_flags").select("value").eq("key", "storage_cap_bytes").maybeSingle(),
      serviceClient
        .from("generation_jobs")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .gte("created_at", dubaiDayStartIso()),
      serviceClient.rpc("storage_used"),
      serviceClient.rpc("usage_in_period", { p_provider: "sandbox" }),
      serviceClient.from("provider_limits").select("budget_limit, safety_margin").eq("provider", "sandbox").maybeSingle(),
    ]);

  const killSwitch = (ksRow?.value as { on?: boolean; reason?: string } | null) ?? { on: false, reason: "" };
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
  const jobsToday = jobsTodayCount ?? 0;

  return NextResponse.json(
    {
      ok: true,
      role,
      kill_switch_on: Boolean(killSwitch.on),
      kill_switch_reason: killSwitch.reason ?? "",
      daily_job_cap: dailyJobCap,
      jobs_today: jobsToday,
      remaining_today: Math.max(0, dailyJobCap - jobsToday),
      storage_used_bytes: Number(storageUsed ?? 0),
      storage_cap_bytes: storageCapBytes,
      storage_cap_reached: Number(storageUsed ?? 0) >= storageCapBytes,
      sandbox_cpu_used_s: Number(cpuUsed ?? 0),
      sandbox_cpu_budget_s: sandboxCpuBudgetS,
      cpu_budget_reached: Number(cpuUsed ?? 0) >= sandboxCpuBudgetS,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
