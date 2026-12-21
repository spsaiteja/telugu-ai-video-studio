import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyAdminPocToken } from "@/lib/admin-auth";
import { getErrorMessage } from "@/lib/errors";
import { getActiveSnapshotId } from "@/lib/snapshot-store";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { TTS_BAKEOFF_CANDIDATES, TTS_BAKEOFF_LINES } from "@/lib/tts-bakeoff";
import { runPhase1TtsBakeoff } from "@/sandbox/tts_bakeoff";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BakeoffRequestSchema = z.object({
  candidateId: z.string().trim().min(1).max(100),
  snapshotId: z.string().trim().min(1).max(200).optional(),
});

export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      lines: TTS_BAKEOFF_LINES,
      candidates: TTS_BAKEOFF_CANDIDATES.map((c) => ({
        id: c.id,
        label: c.label,
        engine: c.engine,
        free_tier: c.free_tier,
        billing_allowed: c.billing_allowed,
        engineLicense: c.engineLicense,
        phonemizerLicense: c.phonemizerLicense,
        modelLicenseNote: c.modelLicenseNote,
        modelCardUrl: c.modelCardUrl,
        notes: c.notes,
      })),
    },
    { status: 200 },
  );
}

export async function POST(request: Request) {
  const auth = verifyAdminPocToken(request.headers.get("authorization"));
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  let body: { candidateId: string; snapshotId?: string };
  try {
    const parsed = BakeoffRequestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Invalid request body." }, { status: 400 });
    }
    body = parsed.data;
  } catch {
    return NextResponse.json({ ok: false, error: "Malformed JSON body." }, { status: 400 });
  }

  try {
    const active = body.snapshotId
      ? { snapshotId: body.snapshotId, source: "request" as const }
      : await getActiveSnapshotId();

    if (!active) {
      return NextResponse.json(
        { ok: false, error: "No active snapshot ID found. Build a snapshot first." },
        { status: 400 },
      );
    }

    const result = await runPhase1TtsBakeoff(active.snapshotId, body.candidateId);
    const storage = createStorageAdapter();
    const runId = `${result.candidateId}-${Date.now()}`;

    const items = [];
    for (const artifact of result.artifacts) {
      const key = `poc/tts-bakeoff/${runId}/${artifact.lineId}.wav`;
      await storage.uploadPrivate({
        key,
        body: artifact.wavBuffer,
        contentType: "audio/wav",
      });
      const signedUrl = await storage.createSignedGetUrl(key, MAX_SIGNED_URL_SECONDS);
      items.push({
        line_id: artifact.lineId,
        category: artifact.category,
        text_te: artifact.text_te,
        tts_text: artifact.tts_text,
        bytes: artifact.bytes,
        synth_wall_ms: artifact.synthWallMs,
        cpu_seconds: artifact.cpuSeconds,
        signed_url: signedUrl,
      });
    }

    return NextResponse.json(
      {
        ok: true,
        candidate_id: result.candidateId,
        candidate_label: result.candidateLabel,
        engine_license: result.engineLicense,
        phonemizer_license: result.phonemizerLicense,
        model_license_note: result.modelLicenseNote,
        model_card_text: result.modelCardText,
        signed_url_expires_in_seconds: MAX_SIGNED_URL_SECONDS,
        items,
        timings: result.timings,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "TTS bake-off failed.";
    if (message === "DB_PAUSED") {
      return NextResponse.json(
        { ok: false, code: "DB_PAUSED", message: getErrorMessage("DB_PAUSED") },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
