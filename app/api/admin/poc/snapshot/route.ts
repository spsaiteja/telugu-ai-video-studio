import { NextResponse } from "next/server";
import { verifyAdminPocToken } from "@/lib/admin-auth";
import { getErrorMessage } from "@/lib/errors";
import { setActiveSnapshotId } from "@/lib/snapshot-store";
import { buildPhase1Snapshot } from "@/sandbox/build_snapshot";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request) {
  const auth = verifyAdminPocToken(request.headers.get("authorization"));
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  try {
    const result = await buildPhase1Snapshot();
    let storedInDatabase = false;
    let dbWarning: string | null = null;
    try {
      const persisted = await setActiveSnapshotId(result.snapshotId, {
        size_bytes: result.sizeBytes,
        expires_at: result.expiresAt,
        indefinite_expiration_supported: result.indefiniteExpirationSupported,
        ffmpeg_version: result.ffmpegVersionLine,
        downloaded_voices: result.downloadedVoices,
        created_at: new Date().toISOString(),
      });
      storedInDatabase = persisted.storedInDatabase;
    } catch (dbErr) {
      dbWarning =
        dbErr instanceof Error
          ? dbErr.message
          : "Snapshot created, but failed saving ID to database.";
    }

    return NextResponse.json(
      {
        ok: true,
        ...result,
        stored_in_database: storedInDatabase,
        notes: dbWarning ? [...result.notes, `DB warning: ${dbWarning}`] : result.notes,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Snapshot build failed.";
    if (message === "DB_PAUSED") {
      return NextResponse.json(
        { ok: false, code: "DB_PAUSED", message: getErrorMessage("DB_PAUSED") },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
