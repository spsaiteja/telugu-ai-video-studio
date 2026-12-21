import { NextResponse } from "next/server";
import { verifyAdminPocToken } from "@/lib/admin-auth";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { PARLER_TEST_LINES, runIndicParlerTest } from "@/sandbox/parler_test";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET() {
  return NextResponse.json({
    ok: true,
    hf_token_configured: Boolean(process.env.HF_TOKEN?.trim()),
    lines: PARLER_TEST_LINES,
  });
}

export async function POST(request: Request) {
  const auth = verifyAdminPocToken(request.headers.get("authorization"));
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  try {
    const result = await runIndicParlerTest();
    const storage = createStorageAdapter();
    const runId = `parler-${Date.now()}`;

    const items = [];
    for (const clip of result.clips) {
      const key = `poc/parler-test/${runId}/${clip.id}.wav`;
      await storage.uploadPrivate({
        key,
        body: clip.wavBuffer,
        contentType: "audio/wav",
      });
      const signedUrl = await storage.createSignedGetUrl(key, MAX_SIGNED_URL_SECONDS);
      items.push({
        id: clip.id,
        speaker: clip.speaker,
        text_te: clip.text_te,
        description: clip.description,
        bytes: clip.bytes,
        synth_wall_ms: clip.synthWallMs,
        signed_url: signedUrl,
      });
    }

    return NextResponse.json(
      {
        ok: true,
        model: "ai4bharat/indic-parler-tts",
        license: "Apache-2.0",
        sample_rate: result.sampleRate,
        timings: result.timings,
        items,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Indic Parler-TTS test failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
