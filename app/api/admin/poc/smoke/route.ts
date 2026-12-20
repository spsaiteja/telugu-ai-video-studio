import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyAdminPocToken } from "@/lib/admin-auth";
import { getErrorMessage } from "@/lib/errors";
import { getActiveSnapshotId } from "@/lib/snapshot-store";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { runPhase1SmokeTest } from "@/sandbox/smoke";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const SmokeRequestSchema = z
  .object({
    snapshotId: z.string().trim().min(1).max(200).optional(),
  })
  .optional();

export async function POST(request: Request) {
  const auth = verifyAdminPocToken(request.headers.get("authorization"));
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  let parsedBody: { snapshotId?: string } | undefined;
  try {
    const rawText = await request.text();
    if (rawText.trim()) {
      const parsed = SmokeRequestSchema.safeParse(JSON.parse(rawText));
      if (!parsed.success) {
        return NextResponse.json({ ok: false, error: "Invalid request body." }, { status: 400 });
      }
      parsedBody = parsed.data;
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Malformed JSON body." }, { status: 400 });
  }

  try {
    const active = parsedBody?.snapshotId
      ? { snapshotId: parsedBody.snapshotId, source: "request" as const }
      : await getActiveSnapshotId();

    if (!active) {
      return NextResponse.json(
        {
          ok: false,
          error: "No active snapshot ID found. Build a snapshot first.",
        },
        { status: 400 },
      );
    }

    const smoke = await runPhase1SmokeTest(active.snapshotId);
    const storage = createStorageAdapter();
    const runId = `phase1-smoke-${Date.now()}`;
    const mp4Key = `poc/smoke/${runId}.mp4`;

    await storage.uploadPrivate({
      key: mp4Key,
      body: smoke.mp4Buffer,
      contentType: "video/mp4",
    });
    const mp4SignedUrl = await storage.createSignedGetUrl(mp4Key, MAX_SIGNED_URL_SECONDS);

    let frameSignedUrl: string | null = null;
    if (smoke.framePngBuffer && smoke.framePngBuffer.byteLength > 0) {
      const frameKey = `poc/smoke/${runId}_frame.png`;
      await storage.uploadPrivate({
        key: frameKey,
        body: smoke.framePngBuffer,
        contentType: "image/png",
      });
      frameSignedUrl = await storage.createSignedGetUrl(frameKey, MAX_SIGNED_URL_SECONDS);
    }

    return NextResponse.json(
      {
        ok: true,
        snapshot_id: smoke.snapshotId,
        snapshot_source: active.source,
        storage_backend: storage.name,
        ffmpeg_version_line: smoke.ffmpegVersionLine,
        has_libass: smoke.hasLibass,
        has_libx264: smoke.hasLibx264,
        telugu_fonts: smoke.teluguFonts,
        conjunct_test_text: smoke.conjunctTestText,
        mp4_bytes: smoke.mp4Bytes,
        mp4_signed_url: mp4SignedUrl,
        frame_signed_url: frameSignedUrl,
        signed_url_expires_in_seconds: MAX_SIGNED_URL_SECONDS,
        timings: smoke.timings,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Smoke test failed.";
    if (message === "DB_PAUSED") {
      return NextResponse.json(
        { ok: false, code: "DB_PAUSED", message: getErrorMessage("DB_PAUSED") },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
