/**
 * Character asset pack validator & voice pitch/speed math (Phase 4 — AC-CHAR-1..4).
 * Pure TypeScript PNG binary parser so validation works safely in Next.js without
 * native image dependencies or local compute.
 */

export const REQUIRED_MIN_EXPRESSIONS = ["neutral", "happy"] as const;
export const ALL_EXPRESSIONS = ["neutral", "happy", "angry", "surprised", "blink"] as const;
export const MOUTH_STATES = ["closed", "open"] as const;

export type CharacterExpression = (typeof ALL_EXPRESSIONS)[number];
export type MouthState = (typeof MOUTH_STATES)[number];

export const ALLOWED_VOICE_IDS = ["piper_padmavathi", "piper_venkatesh"] as const;
export type AllowedVoiceId = (typeof ALLOWED_VOICE_IDS)[number];

export const REQUIRED_MIN_PACK_SLOTS = REQUIRED_MIN_EXPRESSIONS.flatMap((expr) =>
  MOUTH_STATES.map((mouth) => `${expr}_${mouth}`),
);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface ParsedPngInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  hasAlphaChannel: boolean;
  hasTransparencyChunk: boolean;
  supportsTransparency: boolean;
}

export interface CharacterAssetSlot {
  expression: string;
  mouth: string;
  width?: number | null;
  height?: number | null;
}

export interface PackValidationResult {
  valid: boolean;
  readyForApproval: boolean;
  missingRequired: string[];
  dimensionMismatch: string[];
  issues: string[];
}

export interface SelectableCharacter {
  id: string;
  slug: string;
  name_en: string;
  name_te: string;
  approved: boolean;
}

/**
 * Parses PNG IHDR + checks for alpha channel (colorType 4/6) or tRNS transparency chunk.
 * Rejects non-PNG files and opaque RGB PNGs (colorType 2 without tRNS).
 */
export function parsePngHeader(bytes: Uint8Array): ParsedPngInfo {
  const buf = Buffer.from(bytes);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("NOT_PNG: File is not a valid PNG image.");
  }

  const ihdrLen = buf.readUInt32BE(8);
  const ihdrType = buf.subarray(12, 16).toString("ascii");
  if (ihdrType !== "IHDR" || ihdrLen !== 13) {
    throw new Error("NOT_PNG: Missing or invalid PNG IHDR chunk.");
  }

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf.readUInt8(24);
  const colorType = buf.readUInt8(25);

  if (width <= 0 || height <= 0) {
    throw new Error("NOT_PNG: Invalid PNG dimensions.");
  }

  // Scan chunk headers for tRNS before IDAT (optional transparency for RGB/indexed PNGs)
  let hasTransparencyChunk = false;
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    if (type === "tRNS") {
      hasTransparencyChunk = true;
      break;
    }
    if (type === "IDAT" || type === "IEND") {
      break;
    }
    offset += 12 + len;
  }

  // Color types: 4 = Grayscale+Alpha, 6 = Truecolor RGBA
  const hasAlphaChannel = colorType === 4 || colorType === 6;
  const supportsTransparency = hasAlphaChannel || hasTransparencyChunk;

  return {
    width,
    height,
    bitDepth,
    colorType,
    hasAlphaChannel,
    hasTransparencyChunk,
    supportsTransparency,
  };
}

export function validateCharacterPng(
  bytes: Uint8Array,
  expectedDimensions?: { width: number; height: number } | null,
): ParsedPngInfo {
  const info = parsePngHeader(bytes);
  if (!info.supportsTransparency) {
    throw new Error(
      "NOT_TRANSPARENT: PNG must include transparency (RGBA alpha channel or tRNS chunk).",
    );
  }
  if (info.width < 256 || info.height < 256) {
    throw new Error(
      `TOO_SMALL: Character PNG is ${info.width}x${info.height}; minimum recommended is 256x256.`,
    );
  }
  if (
    expectedDimensions &&
    (info.width !== expectedDimensions.width || info.height !== expectedDimensions.height)
  ) {
    throw new Error(
      `DIMENSION_MISMATCH: Expected ${expectedDimensions.width}x${expectedDimensions.height} to match existing pack, got ${info.width}x${info.height}.`,
    );
  }
  return info;
}

/**
 * Validates completeness and dimension consistency of a character's uploaded asset pack (AC-CHAR-1).
 * Minimum viable pack for approval: neutral_closed, neutral_open, happy_closed, happy_open.
 */
export function validateCharacterPack(assets: readonly CharacterAssetSlot[]): PackValidationResult {
  const present = new Set(assets.map((a) => `${a.expression}_${a.mouth}`));
  const missingRequired = REQUIRED_MIN_PACK_SLOTS.filter((slot) => !present.has(slot));
  const dimensionMismatch: string[] = [];
  const issues: string[] = [];

  if (missingRequired.length > 0) {
    issues.push(`Missing required PNGs: ${missingRequired.join(", ")}`);
  }

  let refW: number | null = null;
  let refH: number | null = null;
  for (const asset of assets) {
    if (asset.width && asset.height) {
      if (refW === null || refH === null) {
        refW = asset.width;
        refH = asset.height;
      } else if (asset.width !== refW || asset.height !== refH) {
        const slot = `${asset.expression}_${asset.mouth}`;
        dimensionMismatch.push(`${slot} (${asset.width}x${asset.height} vs ${refW}x${refH})`);
      }
    }
  }

  if (dimensionMismatch.length > 0) {
    issues.push(`Canvas size mismatch: ${dimensionMismatch.join(", ")}`);
  }

  const valid = missingRequired.length === 0 && dimensionMismatch.length === 0;
  return {
    valid,
    readyForApproval: valid,
    missingRequired,
    dimensionMismatch,
    issues,
  };
}

/**
 * Filters characters visible to end users (AC-CHAR-2: unapproved characters are hidden).
 */
export function filterSelectableCharacters<T extends SelectableCharacter>(
  characters: readonly T[],
): T[] {
  return characters.filter((c) => c.approved === true);
}

/**
 * Converts semitone offset into a safe FFmpeg asetrate pitch multiplier (AC-CHAR-4).
 * Clamped to [-4, +4] semitones to keep Telugu voices audibly distinct without warping.
 */
export function semitonesToPitchFactor(semitones: number): number {
  const safe = Math.max(-4, Math.min(4, Number.isFinite(semitones) ? semitones : 0));
  return Math.round(Math.pow(2, safe / 12) * 1000) / 1000;
}

export function clampVoiceSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1.0;
  return Math.round(Math.max(0.8, Math.min(1.25, speed)) * 100) / 100;
}
