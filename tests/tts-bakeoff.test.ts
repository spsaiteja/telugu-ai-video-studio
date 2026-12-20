import { describe, expect, it } from "vitest";
import {
  evaluateBakeoffRatings,
  getBakeoffCandidate,
  TTS_BAKEOFF_CANDIDATES,
  TTS_BAKEOFF_LINES,
} from "@/lib/tts-bakeoff";

describe("Phase 1 TTS bake-off definitions & policy", () => {
  it("defines all 6 required Telugu test line categories", () => {
    expect(TTS_BAKEOFF_LINES).toHaveLength(6);
    expect(TTS_BAKEOFF_LINES.map((l) => l.category)).toEqual([
      "short",
      "long",
      "numbers",
      "english_words",
      "question",
      "exclamation",
    ]);
  });

  it("only allows free-tier, billing-disabled candidates (excludes paid / Gemini-TTS)", () => {
    expect(TTS_BAKEOFF_CANDIDATES.length).toBeGreaterThanOrEqual(2);
    for (const c of TTS_BAKEOFF_CANDIDATES) {
      expect(c.free_tier).toBe(true);
      expect(c.billing_allowed).toBe(false);
    }
    expect(() => getBakeoffCandidate("gemini_tts")).toThrow(/Disallowed/);
    expect(() => getBakeoffCandidate("elevenlabs_paid")).toThrow(/Disallowed/);
  });

  it("evaluates the >=3.5/5 bar and rejects wrong pronunciations", () => {
    expect(
      evaluateBakeoffRatings([
        { clarity: 4, naturalness: 4, hasWrongPronunciation: false },
        { clarity: 3, naturalness: 4, hasWrongPronunciation: false },
      ]),
    ).toEqual({
      averageScore: 3.75,
      hasAnyWrongPronunciation: false,
      passesBar: true,
    });

    expect(
      evaluateBakeoffRatings([
        { clarity: 5, naturalness: 5, hasWrongPronunciation: true },
      ]),
    ).toEqual({
      averageScore: 5,
      hasAnyWrongPronunciation: true,
      passesBar: false,
    });

    expect(
      evaluateBakeoffRatings([
        { clarity: 3, naturalness: 3, hasWrongPronunciation: false },
      ]).passesBar,
    ).toBe(false);
  });
});
