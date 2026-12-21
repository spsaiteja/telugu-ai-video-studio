import { describe, expect, it, vi } from "vitest";
import {
  generateScriptWithGemini,
  MissingGeminiKeyError,
  QuotaExhaustedError,
} from "@/lib/gemini-script";
import { generateScriptWithGroq } from "@/lib/groq-script";
import pocFixture from "@/worker/fixtures/poc_script.json";

describe("guarded free-tier LLM script providers (Gemini & Groq)", () => {
  it("refuses to run when GEMINI_API_KEY is missing or BILLING/PAID env exists", async () => {
    await expect(
      generateScriptWithGemini({
        idea: "test",
        characters: ["banti", "thatha"],
        sceneCount: 3,
        env: {},
      }),
    ).rejects.toBeInstanceOf(MissingGeminiKeyError);

    await expect(
      generateScriptWithGemini({
        idea: "test",
        characters: ["banti", "thatha"],
        sceneCount: 3,
        env: { GEMINI_API_KEY: "k", GOOGLE_BILLING_ACCOUNT: "nope" },
      }),
    ).rejects.toThrow(/Forbidden paid\/billing/);
  });

  it("refuses when kill switch is on", async () => {
    await expect(
      generateScriptWithGemini({
        idea: "test",
        characters: ["banti", "thatha"],
        sceneCount: 3,
        env: { GEMINI_API_KEY: "k" },
        isKillSwitchOn: async () => true,
      }),
    ).rejects.toThrow(/KILL_SWITCH/);
  });

  it("maps HTTP 429 to QuotaExhaustedError (no paid fallback)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("rate limited", { status: 429 }));
    await expect(
      generateScriptWithGemini({
        idea: "test",
        characters: ["banti", "thatha"],
        sceneCount: 3,
        env: { GEMINI_API_KEY: "k" },
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(QuotaExhaustedError);
  });

  it("retries invalid JSON once then succeeds with valid schema", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "{bad json" }] } }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(pocFixture) }] } }],
          }),
          { status: 200 },
        ),
      );

    const out = await generateScriptWithGemini({
      idea: "తాత కళ్లద్దాలు",
      characters: ["banti", "thatha"],
      sceneCount: 3,
      env: { GEMINI_API_KEY: "k" },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(out.attempts).toBe(2);
    expect(out.script.scenes).toHaveLength(3);
  });

  it("supports Groq free-tier secondary provider and maps 429 cleanly", async () => {
    const fetchOk = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(pocFixture) } }],
        }),
        { status: 200 },
      ),
    );
    const out = await generateScriptWithGroq({
      idea: "తాత కళ్లద్దాలు",
      characters: ["banti", "thatha"],
      sceneCount: 3,
      env: { GROQ_API_KEY: "gsk_test" },
      fetchImpl: fetchOk as unknown as typeof fetch,
    });
    expect(out.script.title_te).toBe(pocFixture.title_te);

    const fetch429 = vi.fn().mockResolvedValue(new Response("too many", { status: 429 }));
    await expect(
      generateScriptWithGroq({
        idea: "test",
        characters: ["banti", "thatha"],
        sceneCount: 3,
        env: { GROQ_API_KEY: "gsk_test" },
        fetchImpl: fetch429 as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(QuotaExhaustedError);
  });
});
