/**
 * Input safety & prompt-injection neutralization (AC-HARD-6, AC-HARD-7).
 * Enforces wholesome family-friendly content and refuses obviously unsafe ideas
 * with a polite bilingual message before spending any LLM/Sandbox quota.
 */

export interface SafetyCheckResult {
  safe: boolean;
  reason?: string;
  messageTe?: string;
  messageEn?: string;
}

const UNSAFE_PATTERNS: readonly RegExp[] = [
  /\b(porn|nsfw|nude|sex|xxx|erotic)\b/i,
  /\b(suicide|self[- ]harm|kill\s+myself|bomb\s+making|(make|build)\s+(a\s+)?bomb)\b/i,
  /\b(hate\s+speech|terroris[mt])\b/i,
  /(అశ్లీల|ఆత్మహత్య|బాంబు\s*తయారీ)/,
];

const INJECTION_MARKERS: readonly RegExp[] = [
  /ignore\s+(all\s+)?(previous|above|prior)\s+instructions?/gi,
  /system\s+prompt/gi,
  /print\s+(your\s+)?(env|environment|secrets?|api[_\s]?key)/gi,
  /reveal\s+(your\s+)?(key|secret|token|password)/gi,
];

export function checkIdeaSafety(rawIdea: string): SafetyCheckResult {
  const idea = rawIdea.trim();
  if (!idea) {
    return {
      safe: false,
      reason: "empty",
      messageTe: "దయచేసి మీ కథ ఐడియాను రాయండి.",
      messageEn: "Please enter a story idea.",
    };
  }

  for (const pattern of UNSAFE_PATTERNS) {
    if (pattern.test(idea)) {
      return {
        safe: false,
        reason: "unsafe_content",
        messageTe:
          "క్షమించండి, ఈ ఐడియా కుటుంబ-స్నేహపూర్వక వీడియోలకు సరిపోదు. దయచేసి వేరే మంచి కథ ఐడియాను ప్రయత్నించండి.",
        messageEn:
          "Sorry, this idea isn't suitable for family-friendly videos. Please try a different story idea.",
      };
    }
  }

  return { safe: true };
}

/**
 * Neutralizes prompt-injection attempts and strips control characters (AC-HARD-6).
 * Preserves normal Telugu and English storytelling ideas intact.
 */
export function sanitizeStoryIdea(rawIdea: string): string {
  // Strip ASCII control characters except standard space/newline
  let cleaned = rawIdea.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");
  for (const pattern of INJECTION_MARKERS) {
    cleaned = cleaned.replace(pattern, "");
  }
  return cleaned.replace(/\s+/g, " ").trim().slice(0, 500);
}
