import { NextResponse } from "next/server";
import { z } from "zod";
import { ALLOWED_VOICE_IDS } from "@/lib/character-pack";
import { getErrorMessage } from "@/lib/errors";
import { getActiveSnapshotId } from "@/lib/snapshot-store";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";
import { runCharacterVoicePreview } from "@/sandbox/voice_preview";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PreviewSchema = z.object({
  voice_id: z.enum(ALLOWED_VOICE_IDS),
  voice_pitch_semitones: z.number().min(-4).max(4).default(0),
  voice_speed: z.number().min(0.8).max(1.25).default(1.0),
  text_te: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .default("నమస్కారం! ఈరోజు ఒక మంచి కథ చెప్పుకుందాం!"),
});

export async function POST(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.ctx.role !== "admin") {
    return NextResponse.json({ ok: false, error: "Admin role required." }, { status: 403 });
  }

  const parsed = PreviewSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid voice preview request." }, { status: 400 });
  }

  try {
    const active = await getActiveSnapshotId();
    if (!active) {
      return NextResponse.json(
        { ok: false, error: "No active snapshot ID found. Build a snapshot first." },
        { status: 400 },
      );
    }

    const preview = await runCharacterVoicePreview({
      snapshotId: active.snapshotId,
      voiceId: parsed.data.voice_id,
      pitchSemitones: parsed.data.voice_pitch_semitones,
      speed: parsed.data.voice_speed,
      textTe: parsed.data.text_te,
    });

    const storage = createStorageAdapter();
    const key = `admin/voice-previews/${parsed.data.voice_id}-${Date.now()}.wav`;
    await storage.uploadPrivate({
      key,
      body: preview.wavBuffer,
      contentType: "audio/wav",
    });
    const signedUrl = await storage.createSignedGetUrl(key, MAX_SIGNED_URL_SECONDS);

    return NextResponse.json(
      {
        ok: true,
        signed_url: signedUrl,
        bytes: preview.bytes,
        normalized_text: preview.normalizedText,
        pitch_factor: preview.pitchFactor,
        speed_factor: preview.speedFactor,
        wall_ms: preview.wallMs,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Voice preview failed.";
    if (message === "DB_PAUSED") {
      return NextResponse.json(
        { ok: false, code: "DB_PAUSED", message: getErrorMessage("DB_PAUSED") },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
