import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { QuotaExhaustedError } from "@/lib/gemini-script";
import { sanitizeWorkerEnv } from "@/lib/sandbox-runner";
import { generateGuardedScript } from "@/lib/script-runner";
import { SupabaseStorageAdapter } from "@/lib/storage";
import pocFixture from "@/worker/fixtures/poc_script.json";

function makeMockDb(opts: { killSwitch?: boolean; geminiUsed?: number; groqUsed?: number } = {}) {
  const usageInserts: Array<Record<string, unknown>> = [];
  const client = {
    from: vi.fn((table: string) => {
      if (table === "app_flags") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { value: { on: Boolean(opts.killSwitch), reason: "" } },
              }),
            }),
          }),
        };
      }
      if (table === "provider_limits") {
        return {
          select: () => ({
            eq: (_col: string, provider: string) => ({
              single: async () => ({
                data: {
                  provider,
                  unit: "requests",
                  period: "day",
                  budget_limit: 50,
                  safety_margin: 0.8,
                  enabled: true,
                  free_tier: true,
                  billing_allowed: false,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "provider_usage") {
        return {
          insert: async (row: Record<string, unknown>) => {
            usageInserts.push(row);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
    rpc: vi.fn(async (name: string, args: { p_provider?: string }) => {
      if (name === "usage_in_period") {
        return { data: args.p_provider === "gemini" ? opts.geminiUsed ?? 0 : opts.groqUsed ?? 0 };
      }
      return { data: 0 };
    }),
  } as unknown as SupabaseClient;

  return { client, usageInserts };
}

describe("Agent A Phase 7 E2E wiring", () => {
  it("creates signed upload URLs for private per-job Sandbox uploads (OQ-03)", async () => {
    const createSignedUploadUrl = vi.fn().mockResolvedValue({
      data: {
        signedUrl: "https://example.supabase.co/storage/v1/object/upload/sign/test",
        token: "tok_123",
        path: "users/u1/jobs/j1/final.mp4",
      },
      error: null,
    });
    const client = {
      storage: { from: vi.fn().mockReturnValue({ createSignedUploadUrl }) },
    } as unknown as SupabaseClient;

    const adapter = new SupabaseStorageAdapter(client);
    const out = await adapter.createSignedUploadUrl("users/u1/jobs/j1/final.mp4");
    expect(out.signedUrl).toContain("/upload/sign/");
    expect(out.path).toBe("users/u1/jobs/j1/final.mp4");
    expect(createSignedUploadUrl).toHaveBeenCalledWith("users/u1/jobs/j1/final.mp4", { upsert: true });
  });

  it("falls back from Gemini free tier to Groq free tier on 429 through guardedCall()", async () => {
    const { client, usageInserts } = makeMockDb();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(pocFixture) } }] }),
          { status: 200 },
        ),
      );

    const out = await generateGuardedScript({
      idea: "తాత కళ్లద్దాలు",
      characters: ["banti", "thatha"],
      sceneCount: 3,
      jobId: "job-42",
      serviceClient: client,
      env: { GEMINI_API_KEY: "gem_k", GROQ_API_KEY: "gsk_k" },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(out.provider).toBe("groq");
    expect(out.script.scenes).toHaveLength(3);
    expect(usageInserts.map((u) => [u.provider, u.ok])).toEqual([
      ["gemini", false],
      ["groq", true],
    ]);
  });

  it("throws QuotaExhaustedError when both free-tier LLM ledgers are full", async () => {
    const { client } = makeMockDb({ geminiUsed: 40, groqUsed: 40 });
    await expect(
      generateGuardedScript({
        idea: "తాత",
        characters: ["banti", "thatha"],
        sceneCount: 3,
        jobId: "job-99",
        serviceClient: client,
        env: { GEMINI_API_KEY: "gem_k", GROQ_API_KEY: "gsk_k" },
      }),
    ).rejects.toBeInstanceOf(QuotaExhaustedError);
  });

  it("refuses privileged secrets from entering Sandbox worker env", () => {
    expect(() => sanitizeWorkerEnv({ SUPABASE_SERVICE_ROLE_KEY: "x" })).toThrow();
    expect(() => sanitizeWorkerEnv({ VERCEL_TOKEN: "x" })).toThrow();
    expect(() => sanitizeWorkerEnv({ GOOGLE_BILLING_ACCOUNT: "x" })).toThrow();
    expect(sanitizeWorkerEnv({ JOB_ID: "j1", DEGRADED_BACKGROUNDS: "1" })).toEqual({
      JOB_ID: "j1",
      DEGRADED_BACKGROUNDS: "1",
    });
  });
});
