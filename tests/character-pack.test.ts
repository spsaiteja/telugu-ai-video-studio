import { describe, expect, it } from "vitest";
import {
  clampVoiceSpeed,
  filterSelectableCharacters,
  semitonesToPitchFactor,
  validateCharacterPack,
  validateCharacterPng,
} from "@/lib/character-pack";

function makeMinimalPng(width: number, height: number, colorType: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData.writeUInt8(8, 8); // bitDepth
  ihdrData.writeUInt8(colorType, 9);
  const ihdrHeader = Buffer.alloc(8);
  ihdrHeader.writeUInt32BE(13, 0);
  ihdrHeader.write("IHDR", 4, "ascii");
  const ihdrCrc = Buffer.alloc(4);
  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  return Buffer.concat([sig, ihdrHeader, ihdrData, ihdrCrc, iend]);
}

describe("character pack validator & voice settings (AC-CHAR-1, 2, 4)", () => {
  it("accepts transparent RGBA PNG and rejects non-PNG or opaque RGB PNG (AC-CHAR-1)", () => {
    const rgba = makeMinimalPng(512, 1024, 6);
    const info = validateCharacterPng(rgba);
    expect(info.width).toBe(512);
    expect(info.height).toBe(1024);
    expect(info.supportsTransparency).toBe(true);

    // Opaque RGB (colorType 2) rejected
    const rgb = makeMinimalPng(512, 1024, 2);
    expect(() => validateCharacterPng(rgb)).toThrow(/NOT_TRANSPARENT/);

    // Non-PNG rejected
    expect(() => validateCharacterPng(Buffer.from("not-a-png"))).toThrow(/NOT_PNG/);

    // Mismatched dimensions rejected
    expect(() =>
      validateCharacterPng(makeMinimalPng(600, 1024, 6), { width: 512, height: 1024 }),
    ).toThrow(/DIMENSION_MISMATCH/);

    // Too small rejected
    expect(() => validateCharacterPng(makeMinimalPng(128, 128, 6))).toThrow(/TOO_SMALL/);
  });

  it("validates minimum pack completeness and matching canvas dimensions (AC-CHAR-1)", () => {
    const incomplete = validateCharacterPack([
      { expression: "neutral", mouth: "closed", width: 512, height: 1024 },
    ]);
    expect(incomplete.valid).toBe(false);
    expect(incomplete.readyForApproval).toBe(false);
    expect(incomplete.missingRequired).toContain("happy_open");

    const mismatch = validateCharacterPack([
      { expression: "neutral", mouth: "closed", width: 512, height: 1024 },
      { expression: "neutral", mouth: "open", width: 512, height: 1024 },
      { expression: "happy", mouth: "closed", width: 512, height: 1024 },
      { expression: "happy", mouth: "open", width: 500, height: 1024 },
    ]);
    expect(mismatch.valid).toBe(false);
    expect(mismatch.dimensionMismatch.length).toBe(1);

    const complete = validateCharacterPack([
      { expression: "neutral", mouth: "closed", width: 512, height: 1024 },
      { expression: "neutral", mouth: "open", width: 512, height: 1024 },
      { expression: "happy", mouth: "closed", width: 512, height: 1024 },
      { expression: "happy", mouth: "open", width: 512, height: 1024 },
    ]);
    expect(complete.valid).toBe(true);
    expect(complete.readyForApproval).toBe(true);
  });

  it("filters out unapproved characters from end-user picker (AC-CHAR-2)", () => {
    const selectable = filterSelectableCharacters([
      { id: "1", slug: "banti", name_en: "Banti", name_te: "బంటి", approved: true },
      { id: "2", slug: "chitti", name_en: "Chitti", name_te: "చిట్టి", approved: false },
    ]);
    expect(selectable.map((c) => c.slug)).toEqual(["banti"]);
  });

  it("produces audibly distinct, safely clamped pitch/speed factors (AC-CHAR-4)", () => {
    const lower = semitonesToPitchFactor(-2);
    const neutral = semitonesToPitchFactor(0);
    const higher = semitonesToPitchFactor(2);
    expect(lower).toBeLessThan(neutral);
    expect(higher).toBeGreaterThan(neutral);
    expect(semitonesToPitchFactor(99)).toBe(semitonesToPitchFactor(4));
    expect(semitonesToPitchFactor(-99)).toBe(semitonesToPitchFactor(-4));
    expect(clampVoiceSpeed(2.5)).toBe(1.25);
    expect(clampVoiceSpeed(0.2)).toBe(0.8);
  });
});
