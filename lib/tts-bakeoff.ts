/**
 * Phase 1 Telugu TTS listening bake-off definitions.
 * Enforces owner policy: strictly free-tier / open-source candidates only.
 * Gemini-TTS is intentionally excluded unless billing-free access is verified in AI Studio.
 */

export interface BakeoffLine {
  id: string;
  category: "short" | "long" | "numbers" | "english_words" | "question" | "exclamation";
  text_te: string;
  description_en: string;
}

export const TTS_BAKEOFF_LINES: readonly BakeoffLine[] = [
  {
    id: "line_1_short",
    category: "short",
    text_te: "నమస్కారం బంటి! ఎలా ఉన్నావు?",
    description_en: "Short greeting",
  },
  {
    id: "line_2_long",
    category: "long",
    text_te: "తాతయ్య ఈరోజు ఉదయం తోటలో కూర్చుని చిన్నప్పటి కథలు చెబుతూ చాలా నవ్వించారు.",
    description_en: "Longer storytelling sentence",
  },
  {
    id: "line_3_numbers",
    category: "numbers",
    text_te: "మనకు 3 రోజుల్లో 20 నిమిషాల లోపు 2 మంచి కథలు పూర్తి చేయాలి.",
    description_en: "Contains numbers (3, 20, 2)",
  },
  {
    id: "line_4_english",
    category: "english_words",
    text_te: "బంటి తన ఫోన్ లో YouTube వీడియో చూసి చాలా Happy అయ్యాడు!",
    description_en: "Contains English words (YouTube, Happy)",
  },
  {
    id: "line_5_question",
    category: "question",
    text_te: "అమ్మమ్మ చేసిన లడ్డూలు ఎవరు తిన్నారో నీకు తెలుసా?",
    description_en: "Question intonation",
  },
  {
    id: "line_6_exclamation",
    category: "exclamation",
    text_te: "అయ్యో! చిట్టి మళ్లీ కీబోర్డ్ మీద నీళ్లు పోసేసింది!",
    description_en: "Exclamation / comedic beat",
  },
] as const;

export interface TtsCandidateSpec {
  id: string;
  label: string;
  engine: "piper" | "indic_parler";
  free_tier: true;
  billing_allowed: false;
  engineLicense: string;
  phonemizerLicense: string;
  modelLicenseNote: string;
  modelUrl?: string;
  configUrl?: string;
  modelFilename?: string;
  configFilename?: string;
  modelCardUrl?: string;
  notes: string;
}

/**
 * Static allowlist of Phase 1 TTS candidates.
 * Unit test asserts every entry has `free_tier: true` and `billing_allowed: false`.
 */
export const TTS_BAKEOFF_CANDIDATES: readonly TtsCandidateSpec[] = [
  {
    id: "piper_padmavathi",
    label: "Piper — Telugu Padmavathi (medium)",
    engine: "piper",
    free_tier: true,
    billing_allowed: false,
    engineLicense: "GPL-3.0 (piper1-gpl) / check pinned wheel",
    phonemizerLicense: "GPL-3.0-or-later (espeak-ng, server-side only)",
    modelLicenseNote: "Verify raw MODEL_CARD (rhasspy/piper-voices; source dataset likely CC BY 4.0)",
    modelUrl:
      "https://huggingface.co/datasets/rhasspy/piper-voices/resolve/main/te/te_IN/padmavathi/medium/te_IN-padmavathi-medium.onnx",
    configUrl:
      "https://huggingface.co/datasets/rhasspy/piper-voices/resolve/main/te/te_IN/padmavathi/medium/te_IN-padmavathi-medium.onnx.json",
    modelFilename: "te_IN-padmavathi-medium.onnx",
    configFilename: "te_IN-padmavathi-medium.onnx.json",
    modelCardUrl:
      "https://huggingface.co/datasets/rhasspy/piper-voices/blob/main/te/te_IN/padmavathi/medium/MODEL_CARD",
    notes: "Fast CPU inference inside Vercel Sandbox; ~60 MB voice file.",
  },
  {
    id: "piper_venkatesh",
    label: "Piper — Telugu Venkatesh (medium)",
    engine: "piper",
    free_tier: true,
    billing_allowed: false,
    engineLicense: "GPL-3.0 (piper1-gpl) / check pinned wheel",
    phonemizerLicense: "GPL-3.0-or-later (espeak-ng, server-side only)",
    modelLicenseNote: "Verify raw MODEL_CARD (rhasspy/piper-voices; source dataset likely CC BY 4.0)",
    modelUrl:
      "https://huggingface.co/datasets/rhasspy/piper-voices/resolve/main/te/te_IN/venkatesh/medium/te_IN-venkatesh-medium.onnx",
    configUrl:
      "https://huggingface.co/datasets/rhasspy/piper-voices/resolve/main/te/te_IN/venkatesh/medium/te_IN-venkatesh-medium.onnx.json",
    modelFilename: "te_IN-venkatesh-medium.onnx",
    configFilename: "te_IN-venkatesh-medium.onnx.json",
    modelCardUrl:
      "https://huggingface.co/datasets/rhasspy/piper-voices/blob/main/te/te_IN/venkatesh/medium/MODEL_CARD",
    notes: "Male Telugu voice option for Thatha/Banti pitch variants.",
  },
] as const;

export const PASSING_TTS_SCORE = 3.5;

export function getBakeoffCandidate(candidateId: string): TtsCandidateSpec {
  const candidate = TTS_BAKEOFF_CANDIDATES.find((c) => c.id === candidateId);
  if (!candidate) {
    throw new Error(
      `Disallowed or unknown TTS candidate "${candidateId}". Only approved free-tier candidates are permitted.`,
    );
  }
  if (!candidate.free_tier || candidate.billing_allowed) {
    throw new Error(`Candidate "${candidateId}" violates free-tier-only policy.`);
  }
  return candidate;
}

export interface LineRating {
  clarity: number;
  naturalness: number;
  hasWrongPronunciation: boolean;
}

export interface BakeoffScoreSummary {
  averageScore: number;
  hasAnyWrongPronunciation: boolean;
  passesBar: boolean;
}

export function evaluateBakeoffRatings(ratings: readonly LineRating[]): BakeoffScoreSummary {
  if (ratings.length === 0) {
    return { averageScore: 0, hasAnyWrongPronunciation: false, passesBar: false };
  }
  let sum = 0;
  let hasWrong = false;
  for (const r of ratings) {
    sum += (r.clarity + r.naturalness) / 2;
    if (r.hasWrongPronunciation) {
      hasWrong = true;
    }
  }
  const averageScore = Math.round((sum / ratings.length) * 100) / 100;
  return {
    averageScore,
    hasAnyWrongPronunciation: hasWrong,
    passesBar: averageScore >= PASSING_TTS_SCORE && !hasWrong,
  };
}
