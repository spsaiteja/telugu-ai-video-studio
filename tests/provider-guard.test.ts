import { describe, expect, it, vi } from "vitest";
import { QuotaExhaustedError } from "@/lib/gemini-script";
import {
  DisallowedProviderError,
  guardedCall,
  KillSwitchActiveError,
  type ProviderLimitRow,
  type ProviderSpec,
} from "@/lib/provider-guard";

const GEMINI_FREE: ProviderSpec = {
  name: "gemini",
  kind: "llm",
  free_tier: true,
  billing_allowed: false,
  unit: "requests",
  period: "day",
};

const SANDBOX_MONTHLY: ProviderSpec = {
  name: "sandbox",
  kind: "sandbox",
  free_tier: true,
  billing_allowed: false,
  unit: "cpu_seconds",
  period: "month",
};

function makeLimit(overrides: Partial<ProviderLimitRow> = {}): ProviderLimitRow {
  return {
    provider: "gemini",
    unit: "requests",
    period: "day",
    budget_limit: 50,
    safety_margin: 0.8,
    enabled: true,
    free_tier: true,
    billing_allowed: false,
    ...overrides,
  };
}

describe("guardedCall (U1 & U2)", () => {
  it("refuses when kill switch is on without calling provider", async () => {
    const providerFn = vi.fn().mockResolvedValue("ok");
    const recordUsage = vi.fn();

    await expect(
      guardedCall(
        {
          env: {},
          provider: GEMINI_FREE,
          estimatedUnits: 1,
          isKillSwitchOn: async () => ({ on: true, reason: "maintenance" }),
          getLimit: async () => makeLimit(),
          getUsedInPeriod: async () => 0,
          recordUsage,
        },
        providerFn,
      ),
    ).rejects.toBeInstanceOf(KillSwitchActiveError);

    expect(providerFn).not.toHaveBeenCalled();
    expect(recordUsage).not.toHaveBeenCalled();
  });

  it("refuses when daily ledger reaches limit * safety_margin (zero call)", async () => {
    const providerFn = vi.fn().mockResolvedValue("ok");
    await expect(
      guardedCall(
        {
          env: {},
          provider: GEMINI_FREE,
          estimatedUnits: 1,
          isKillSwitchOn: async () => ({ on: false }),
          getLimit: async () => makeLimit({ budget_limit: 50, safety_margin: 0.8 }), // ceiling 40
          getUsedInPeriod: async () => 40,
          recordUsage: vi.fn(),
        },
        providerFn,
      ),
    ).rejects.toBeInstanceOf(QuotaExhaustedError);
    expect(providerFn).not.toHaveBeenCalled();
  });

  it("enforces monthly Sandbox CPU budget (NEW-01)", async () => {
    const providerFn = vi.fn().mockResolvedValue("ok");
    await expect(
      guardedCall(
        {
          env: {},
          provider: SANDBOX_MONTHLY,
          estimatedUnits: 60,
          isKillSwitchOn: async () => ({ on: false }),
          getLimit: async () =>
            makeLimit({
              provider: "sandbox",
              unit: "cpu_seconds",
              period: "month",
              budget_limit: 18000,
              safety_margin: 0.9, // ceiling 16,200 s
            }),
          getUsedInPeriod: async () => 16180,
          recordUsage: vi.fn(),
        },
        providerFn,
      ),
    ).rejects.toBeInstanceOf(QuotaExhaustedError);
    expect(providerFn).not.toHaveBeenCalled();
  });

  it("maps 429 error to QuotaExhaustedError and still records usage row", async () => {
    const recordUsage = vi.fn().mockResolvedValue(undefined);
    await expect(
      guardedCall(
        {
          env: {},
          provider: GEMINI_FREE,
          estimatedUnits: 1,
          jobId: "job-1",
          stage: "story",
          isKillSwitchOn: async () => ({ on: false }),
          getLimit: async () => makeLimit(),
          getUsedInPeriod: async () => 0,
          recordUsage,
        },
        async () => {
          throw new Error("HTTP 429 RESOURCE_EXHAUSTED");
        },
      ),
    ).rejects.toBeInstanceOf(QuotaExhaustedError);

    expect(recordUsage).toHaveBeenCalledWith({
      provider: "gemini",
      jobId: "job-1",
      stage: "story",
      units: 1,
      ok: false,
    });
  });

  it("records actual usage on success", async () => {
    const recordUsage = vi.fn().mockResolvedValue(undefined);
    const out = await guardedCall(
      {
        env: {},
        provider: GEMINI_FREE,
        estimatedUnits: 1,
        isKillSwitchOn: async () => ({ on: false }),
        getLimit: async () => makeLimit(),
        getUsedInPeriod: async () => 5,
        recordUsage,
        extractActualUnits: () => 2,
      },
      async () => "hello",
    );
    expect(out.result).toBe("hello");
    expect(out.unitsRecorded).toBe(2);
    expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ units: 2, ok: true }));
  });

  it("rejects non-free-tier or billing-enabled providers (U2)", async () => {
    await expect(
      guardedCall(
        {
          env: {},
          provider: { ...GEMINI_FREE, free_tier: false },
          estimatedUnits: 1,
          isKillSwitchOn: async () => ({ on: false }),
          getLimit: async () => makeLimit(),
          getUsedInPeriod: async () => 0,
          recordUsage: vi.fn(),
        },
        async () => "nope",
      ),
    ).rejects.toBeInstanceOf(DisallowedProviderError);

    await expect(
      guardedCall(
        {
          env: {},
          provider: { ...GEMINI_FREE, billing_allowed: true },
          estimatedUnits: 1,
          isKillSwitchOn: async () => ({ on: false }),
          getLimit: async () => makeLimit(),
          getUsedInPeriod: async () => 0,
          recordUsage: vi.fn(),
        },
        async () => "nope",
      ),
    ).rejects.toBeInstanceOf(DisallowedProviderError);
  });
});
