import { assertNoForbiddenEnv } from "@/lib/config";
import { QuotaExhaustedError } from "@/lib/gemini-script";

export type BudgetPeriod = "day" | "month";

export interface ProviderSpec {
  name: string;
  kind: "llm" | "image" | "tts" | "sandbox";
  free_tier: boolean;
  billing_allowed: boolean;
  unit: string;
  period: BudgetPeriod;
}

export interface ProviderLimitRow {
  provider: string;
  unit: string;
  period: BudgetPeriod;
  budget_limit: number;
  safety_margin: number;
  enabled: boolean;
  free_tier: boolean;
  billing_allowed: boolean;
}

export class KillSwitchActiveError extends Error {
  readonly code = "KILL_SWITCH";
  constructor(reason = "") {
    super(reason ? `Kill switch is active: ${reason}` : "Kill switch is active.");
    this.name = "KillSwitchActiveError";
  }
}

export class DisallowedProviderError extends Error {
  constructor(providerName: string, reason: string) {
    super(`Provider "${providerName}" blocked: ${reason}`);
    this.name = "DisallowedProviderError";
  }
}

export interface GuardedCallContext {
  env?: Record<string, string | undefined>;
  provider: ProviderSpec;
  estimatedUnits: number;
  jobId?: string;
  stage?: string;
  isKillSwitchOn: () => Promise<{ on: boolean; reason?: string }>;
  getLimit: (provider: string) => Promise<ProviderLimitRow>;
  getUsedInPeriod: (provider: string) => Promise<number>;
  recordUsage: (entry: {
    provider: string;
    jobId?: string;
    stage?: string;
    units: number;
    ok: boolean;
  }) => Promise<void>;
  /** Maps actual units consumed (defaults to estimatedUnits). */
  extractActualUnits?: (result: unknown) => number;
}

export function assertFreeTierProvider(spec: ProviderSpec): void {
  if (!spec.free_tier) {
    throw new DisallowedProviderError(spec.name, "free_tier must be true.");
  }
  if (spec.billing_allowed) {
    throw new DisallowedProviderError(spec.name, "billing_allowed must be false.");
  }
}

export function nextQuotaResumeIso(period: BudgetPeriod, now = new Date()): string {
  if (period === "month") {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0)).toISOString();
  }
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)).toISOString();
}

/**
 * Canonical guarded_call() wrapper mandated by AGENTS.md Hard Rule 4:
 *   0. Verify no BILLING/PAID env vars & provider is strictly free-tier.
 *   1. Kill switch check.
 *   2. Quota ledger check (supports daily AND monthly periods — NEW-01).
 *   3. Invoke provider call.
 *   4. Record usage row (even on 429/failure).
 *   5. Map 429/quota errors to QuotaExhaustedError (zero paid fallback).
 */
export async function guardedCall<T>(
  ctx: GuardedCallContext,
  fn: () => Promise<T>,
): Promise<{ result: T; unitsRecorded: number }> {
  assertNoForbiddenEnv(ctx.env ?? process.env);
  assertFreeTierProvider(ctx.provider);

  const ks = await ctx.isKillSwitchOn();
  if (ks.on) {
    throw new KillSwitchActiveError(ks.reason);
  }

  const limit = await ctx.getLimit(ctx.provider.name);
  if (!limit.free_tier || limit.billing_allowed) {
    throw new DisallowedProviderError(ctx.provider.name, "DB limit row violates free-tier policy.");
  }
  if (!limit.enabled) {
    throw new QuotaExhaustedError(`Provider "${ctx.provider.name}" is disabled.`);
  }

  const used = await ctx.getUsedInPeriod(ctx.provider.name);
  const ceiling = limit.budget_limit * limit.safety_margin;
  if (used + ctx.estimatedUnits > ceiling) {
    const label = limit.period === "month" ? "monthly" : "daily";
    throw new QuotaExhaustedError(
      `${ctx.provider.name} ${label} free budget reached (${used}/${limit.budget_limit} ${limit.unit}, margin ${limit.safety_margin}). Resume after ${nextQuotaResumeIso(limit.period)}.`,
    );
  }

  try {
    const result = await fn();
    const unitsRecorded = ctx.extractActualUnits
      ? Math.max(0, ctx.extractActualUnits(result))
      : ctx.estimatedUnits;
    await ctx.recordUsage({
      provider: ctx.provider.name,
      jobId: ctx.jobId,
      stage: ctx.stage,
      units: unitsRecorded,
      ok: true,
    });
    return { result, unitsRecorded };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isQuotaErr =
      err instanceof QuotaExhaustedError ||
      /\b429\b|quota|RESOURCE_EXHAUSTED|rate_limit/i.test(msg);

    await ctx.recordUsage({
      provider: ctx.provider.name,
      jobId: ctx.jobId,
      stage: ctx.stage,
      units: ctx.estimatedUnits,
      ok: false,
    });

    if (isQuotaErr) {
      throw err instanceof QuotaExhaustedError
        ? err
        : new QuotaExhaustedError(
            `${ctx.provider.name} returned quota limit error. Resume after ${nextQuotaResumeIso(limit.period)}.`,
          );
    }
    throw err;
  }
}
