import { z } from "zod";

export const ALLOWED_CHARACTERS = ["banti", "chitti", "thatha", "ammamma"] as const;
export const CHARACTER_SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{1,39}$/;
export type CharacterSlug = string;

export const ALLOWED_EMOTIONS = ["neutral", "happy", "angry", "surprised"] as const;
export type Emotion = (typeof ALLOWED_EMOTIONS)[number];

export const ScriptLineSchema = z.object({
  character: z.string().trim().regex(CHARACTER_SLUG_REGEX, "Invalid character slug."),
  text_te: z.string().trim().min(1).max(90),
  emotion: z.enum(ALLOWED_EMOTIONS),
});

export const ScriptSceneSchema = z.object({
  idx: z.number().int().min(0).max(5),
  background_prompt: z.string().trim().min(1).max(200),
  lines: z.array(ScriptLineSchema).min(1).max(3),
});

export const ScriptSchema = z.object({
  title_te: z.string().trim().min(1).max(60),
  scenes: z.array(ScriptSceneSchema).min(1).max(6),
});

export type ScriptLine = z.infer<typeof ScriptLineSchema>;
export type ScriptScene = z.infer<typeof ScriptSceneSchema>;
export type VideoScript = z.infer<typeof ScriptSchema>;

export function validateVideoScript(
  raw: unknown,
  options?: { expectedSceneCount?: number; allowedCharacters?: readonly CharacterSlug[] },
): VideoScript {
  const parsed = ScriptSchema.parse(raw);

  if (
    options?.expectedSceneCount !== undefined &&
    parsed.scenes.length !== options.expectedSceneCount
  ) {
    throw new Error(
      `Expected ${options.expectedSceneCount} scenes, got ${parsed.scenes.length}.`,
    );
  }

  if (options?.allowedCharacters && options.allowedCharacters.length > 0) {
    const allowedSet = new Set(options.allowedCharacters);
    for (const scene of parsed.scenes) {
      for (const line of scene.lines) {
        if (!allowedSet.has(line.character)) {
          throw new Error(
            `Character "${line.character}" is not in selected characters: ${options.allowedCharacters.join(", ")}.`,
          );
        }
      }
    }
  }

  // Ensure sequential indices starting at 0
  parsed.scenes.forEach((scene, i) => {
    if (scene.idx !== i) {
      throw new Error(`Scene idx mismatch at position ${i}: expected ${i}, got ${scene.idx}.`);
    }
  });

  return parsed;
}
