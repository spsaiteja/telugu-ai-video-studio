import type { SupabaseClient } from "@supabase/supabase-js";
import { generateScriptWithGemini, QuotaExhaustedError } from "@/lib/gemini-script";
import { generateScriptWithGroq } from "@/lib/groq-script";
import {
  guardedCall,
  KillSwitchActiveError,
  type ProviderLimitRow,
  type ProviderSpec,
} from "@/lib/provider-guard";
import type { CharacterSlug, VideoScript } from "@/lib/script-schema";

const GEMINI_SPEC: ProviderSpec = {
  name: "gemini",
  kind: "llm",
  free_tier: true,
  billing_allowed: false,
  unit: "requests",
  period: "day",
};

const GROQ_SPEC: ProviderSpec = {
  name: "groq",
  kind: "llm",
  free_tier: true,
  billing_allowed: false,
  unit: "requests",
  period: "day",
};

export interface GuardedScriptRequest {
  idea: string;
  characters: readonly CharacterSlug[];
  sceneCount: number;
  jobId: string;
  serviceClient: SupabaseClient;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

export interface GuardedScriptResult {
  script: VideoScript;
  provider: "gemini" | "groq";
  model: string;
  attempts: number;
}

function makeDbGuardCallbacks(serviceClient: SupabaseClient, jobId: string) {
  return {
    jobId,
    stage: "story",
    isKillSwitchOn: async () => {
      const { data } = await serviceClient
        .from("app_flags")
        .select("value")
        .eq("key", "kill_switch")
        .maybeSingle();
      const val = (data?.value as { on?: boolean; reason?: string } | null) ?? {};
      return { on: Boolean(val.on), reason: val.reason };
    },
    getLimit: async (provider: string): Promise<ProviderLimitRow> => {
      const { data, error } = await serviceClient
        .from("provider_limits")
        .select("provider, unit, period, budget_limit, safety_margin, enabled, free_tier, billing_allowed")
        .eq("provider", provider)
        .single();
      if (error || !data) {
        throw new Error(`Missing provider_limits row for "${provider}".`);
      }
      return data as ProviderLimitRow;
    },
    getUsedInPeriod: async (provider: string): Promise<number> => {
      const { data } = await serviceClient.rpc("usage_in_period", { p_provider: provider });
      return Number(data ?? 0);
    },
    recordUsage: async (entry: {
      provider: string;
      jobId?: string;
      stage?: string;
      units: number;
      ok: boolean;
    }) => {
      await serviceClient.from("provider_usage").insert({
        provider: entry.provider,
        job_id: entry.jobId ?? jobId,
        stage: entry.stage ?? "story",
        units: entry.units,
        ok: entry.ok,
      });
    },
  };
}

/**
 * Generates a Telugu motion-comic script strictly server-side through `guardedCall()`.
 * LLM API keys NEVER enter the Vercel Sandbox microVM (OQ-03).
 * Tries Gemini free tier first; on quota exhaustion falls back to Groq free tier ONLY.
 */
export async function generateGuardedScript(
  req: GuardedScriptRequest,
): Promise<GuardedScriptResult> {
  const env = req.env ?? process.env;
  const hasGemini = Boolean(env.GEMINI_API_KEY?.trim());
  const hasGroq = Boolean(env.GROQ_API_KEY?.trim());

  if (!hasGemini && !hasGroq) {
    throw new Error(
      "No free-tier LLM key configured (GEMINI_API_KEY or GROQ_API_KEY). Add one in Vercel Production env vars.",
    );
  }

  const callbacks = makeDbGuardCallbacks(req.serviceClient, req.jobId);
  let lastQuotaErr: QuotaExhaustedError | null = null;

  if (hasGemini) {
    try {
      const { result } = await guardedCall(
        { env, provider: GEMINI_SPEC, estimatedUnits: 1, ...callbacks },
        () =>
          generateScriptWithGemini({
            idea: req.idea,
            characters: req.characters,
            sceneCount: req.sceneCount,
            env,
            fetchImpl: req.fetchImpl,
          }),
      );
      return {
        script: result.script,
        provider: "gemini",
        model: result.model,
        attempts: result.attempts,
      };
    } catch (err) {
      if (err instanceof KillSwitchActiveError) throw err;
      if (err instanceof QuotaExhaustedError) {
        lastQuotaErr = err;
      } else {
        throw err;
      }
    }
  }

  if (hasGroq) {
    const { result } = await guardedCall(
      { env, provider: GROQ_SPEC, estimatedUnits: 1, ...callbacks },
      () =>
        generateScriptWithGroq({
          idea: req.idea,
          characters: req.characters,
          sceneCount: req.sceneCount,
          env,
          fetchImpl: req.fetchImpl,
        }),
    );
    return {
      script: result.script,
      provider: "groq",
      model: result.model,
      attempts: result.attempts,
    };
  }

  throw lastQuotaErr ?? new QuotaExhaustedError("All free-tier LLM quotas exhausted.");
}
