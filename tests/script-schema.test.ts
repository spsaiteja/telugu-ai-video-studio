import { describe, expect, it } from "vitest";
import { validateVideoScript } from "@/lib/script-schema";
import pocFixture from "@/worker/fixtures/poc_script.json";

describe("script schema validation (U3)", () => {
  it("accepts the Phase 2 Banti + Thatha POC fixture with pure Telugu dialogue", () => {
    const script = validateVideoScript(pocFixture, {
      expectedSceneCount: 3,
      allowedCharacters: ["banti", "thatha"],
    });
    expect(script.scenes).toHaveLength(3);
    for (const scene of script.scenes) {
      for (const line of scene.lines) {
        // Pure Telugu dialogue: no ASCII letters or bare digits
        expect(line.text_te).not.toMatch(/[A-Za-z0-9]/);
      }
    }
  });

  it("rejects disallowed characters", () => {
    const bad = structuredClone(pocFixture);
    bad.scenes[0]!.lines[0]!.character = "chitti";
    expect(() =>
      validateVideoScript(bad, { allowedCharacters: ["banti", "thatha"] }),
    ).toThrow(/not in selected characters/);
  });

  it("rejects wrong scene count, too many lines, and over-length text", () => {
    expect(() =>
      validateVideoScript(pocFixture, { expectedSceneCount: 2 }),
    ).toThrow(/Expected 2 scenes/);

    const tooManyLines = structuredClone(pocFixture);
    tooManyLines.scenes[0]!.lines.push(
      { character: "banti", text_te: "లైన్ మూడు", emotion: "happy" },
      { character: "thatha", text_te: "లైన్ నాలుగు", emotion: "neutral" },
    );
    expect(() => validateVideoScript(tooManyLines)).toThrow();

    const tooLongText = structuredClone(pocFixture);
    tooLongText.scenes[0]!.lines[0]!.text_te = "అ".repeat(95);
    expect(() => validateVideoScript(tooLongText)).toThrow();
  });

  it("rejects non-sequential scene indices", () => {
    const badIdx = structuredClone(pocFixture);
    badIdx.scenes[1]!.idx = 3;
    expect(() => validateVideoScript(badIdx)).toThrow(/idx mismatch/);
  });
});
