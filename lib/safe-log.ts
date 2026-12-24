/**
 * Structured logger that redacts secrets, tokens, keys, and full user prompts (AC-HARD-5).
 */

const SECRET_KEY_PATTERN = /(key|token|secret|password|authorization|cookie|service_role)/i;
const PROMPT_KEY_PATTERN = /^(idea|prompt|text_te|script|rawtext|content)$/i;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._\-+/=]+/gi;
const KNOWN_SECRET_PREFIXES = /\b(AIza[0-9A-Za-z\-_]{20,}|gsk_[0-9A-Za-z]{20,}|hf_[0-9A-Za-z]{20,}|wrk_[0-9A-Za-z\-_]{20,}|eyJ[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+)\b/g;

export function redactString(input: string): string {
  return input
    .replace(BEARER_PATTERN, "Bearer [REDACTED]")
    .replace(KNOWN_SECRET_PREFIXES, "[REDACTED]");
}

export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeForLog(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else if (PROMPT_KEY_PATTERN.test(k)) {
        out[k] = typeof v === "string" ? `[OMITTED:${v.length}chars]` : "[OMITTED]";
      } else {
        out[k] = sanitizeForLog(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function logSafe(
  level: "info" | "warn" | "error",
  event: string,
  meta: Record<string, unknown> = {},
): void {
  const payload = {
    level,
    event,
    ts: new Date().toISOString(),
    meta: sanitizeForLog(meta),
  };
  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}
