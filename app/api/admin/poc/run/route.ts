import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyAdminPocToken } from "@/lib/admin-auth";
import { getErrorMessage } from "@/lib/errors";
import { generateScriptWithGemini, QuotaExhaustedError } from "@/lib/gemini-script";
import { generateScriptWithGroq } from "@/lib/groq-script";
import { validateVideoScript, type VideoScript } from "@/lib/script-schema";
import { createServerFlagsClient, getActiveSnapshotId } from "@/lib/snapshot-store";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { runPhase2PocVideo } from "@/sandbox/poc_video";
import pocFixture from "@/worker/fixtures/poc_script.json";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PocRunSchema = z
  .object({
    mode: z.enum(["fixture", "auto_llm", "gemini", "groq"]).default("fixture"),
    idea: z.string().trim().max(500).optional(),
    snapshotId: z.string().trim().min(1).max(200).optional(),
  })
  .optional();

export async function GET() {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasGroq = Boolean(process.env.GROQ_API_KEY?.trim());
  return NextResponse.json({
    ok: true,
    fixture_title_te: pocFixture.title_te,
    scene_count: pocFixture.scenes.length,
    providers_configured: {
      fixture: true,
      gemini: hasGemini,
      groq: hasGroq,
    },
  });
}

export async function POST(request: Request) {
  const auth = verifyAdminPocToken(request.headers.get("authorization"));
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  let body: { mode: "fixture" | "auto_llm" | "gemini" | "groq"; idea?: string; snapshotId?: string } = {
    mode: "fixture",
  };
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const parsed = PocRunSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        return NextResponse.json({ ok: false, error: "Invalid request body." }, { status: 400 });
      }
      if (parsed.data) {
        body = parsed.data;
      }
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Malformed JSON body." }, { status: 400 });
  }

  const jobId = randomUUID();
  const db = createServerFlagsClient();
  let dbWarning: string | null = null;

  try {
    const active = body.snapshotId
      ? { snapshotId: body.snapshotId, source: "request" as const }
      : await getActiveSnapshotId();

    if (!active) {
      return NextResponse.json(
        { ok: false, error: "No active snapshot ID found. Build a snapshot first on /admin/poc/smoke." },
        { status: 400 },
      );
    }

    // 1. Resolve script (fixture or free-tier LLM: Gemini / Groq)
    let script: VideoScript;
    let sourceLabel = "fixture";
    let llmMeta: Record<string, unknown> = {};

    if (body.mode === "fixture" || !body.idea?.trim()) {
      script = validateVideoScript(pocFixture, {
        expectedSceneCount: 3,
        allowedCharacters: ["banti", "thatha"],
      });
    } else {
      const characters = ["banti", "thatha"] as const;
      const tryGemini =
        (body.mode === "gemini" || body.mode === "auto_llm") &&
        Boolean(process.env.GEMINI_API_KEY?.trim());
      const tryGroq =
        (body.mode === "groq" || body.mode === "auto_llm") &&
        Boolean(process.env.GROQ_API_KEY?.trim());

      if (tryGemini) {
        try {
          const out = await generateScriptWithGemini({
            idea: body.idea,
            characters,
            sceneCount: 3,
          });
          script = out.script;
          sourceLabel = "gemini";
          llmMeta = { model: out.model, attempts: out.attempts };
        } catch (err) {
          if (err instanceof QuotaExhaustedError && body.mode === "auto_llm" && tryGroq) {
            const out = await generateScriptWithGroq({
              idea: body.idea,
              characters,
              sceneCount: 3,
            });
            script = out.script;
            sourceLabel = "groq";
            llmMeta = { model: out.model, attempts: out.attempts, fallback_from: "gemini_quota" };
          } else {
            throw err;
          }
        }
      } else if (tryGroq) {
        const out = await generateScriptWithGroq({
          idea: body.idea,
          characters,
          sceneCount: 3,
        });
        script = out.script;
        sourceLabel = "groq";
        llmMeta = { model: out.model, attempts: out.attempts };
      } else {
        return NextResponse.json(
          {
            ok: false,
            error:
              "No free-tier LLM key configured on Vercel (GEMINI_API_KEY or GROQ_API_KEY). Use Fixture mode instead.",
          },
          { status: 400 },
        );
      }
    }

    // Best-effort job tracking in poc_jobs (does not block POC if table not yet created)
    if (db) {
      const { error: insErr } = await db.from("poc_jobs").insert({
        id: jobId,
        status: "running",
        source: sourceLabel === "fixture" ? "fixture" : "gemini",
        title_te: script.title_te,
        script,
      });
      if (insErr) {
        dbWarning = `poc_jobs insert skipped: ${insErr.message}`;
      }
    }

    // 2. Render motion-comic MP4 strictly inside non-persistent deny-all cloud Sandbox
    const render = await runPhase2PocVideo(active.snapshotId, script);

    // 3. Upload MP4 to private Supabase Storage & generate <= 1 h signed GET URL
    const storage = createStorageAdapter();
    const mp4Key = `poc/videos/${jobId}.mp4`;
    await storage.uploadPrivate({
      key: mp4Key,
      body: render.mp4Buffer,
      contentType: "video/mp4",
    });
    const signedUrl = await storage.createSignedGetUrl(mp4Key, MAX_SIGNED_URL_SECONDS);

    const allStages = [
      ...render.stages,
      { stage: "upload", status: "done", ms: 0 },
    ];

    if (db && !dbWarning) {
      await db
        .from("poc_jobs")
        .update({
          status: "succeeded",
          stages: allStages,
          output_key: mp4Key,
          mp4_bytes: render.mp4Bytes,
          ffprobe: render.ffprobe,
          cpu_seconds_est: render.cpuSecondsEst,
          total_wall_ms: render.totalWallMs,
          finished_at: new Date().toISOString(),
        })
        .eq("id", jobId);
    }

    return NextResponse.json(
      {
        ok: true,
        job_id: jobId,
        source: sourceLabel,
        llm: llmMeta,
        storage_backend: storage.name,
        output_key: mp4Key,
        signed_url: signedUrl,
        signed_url_expires_in_seconds: MAX_SIGNED_URL_SECONDS,
        title_te: render.title_te,
        script,
        mp4_bytes: render.mp4Bytes,
        duration_ms: render.durationMs,
        scene_count: render.sceneCount,
        line_count: render.lineCount,
        total_frames: render.totalFrames,
        cpu_seconds_est: render.cpuSecondsEst,
        peak_rss_kb: render.peakRssKb,
        cold_start_ms: render.coldStartMs,
        render_wall_ms: render.renderWallMs,
        total_wall_ms: render.totalWallMs,
        stages: allStages,
        ffprobe: render.ffprobe,
        db_warning: dbWarning,
        attribution_note:
          "Telugu voices: AI4Bharat IndicVoices-R (CC BY 4.0) via Piper",
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof QuotaExhaustedError) {
      return NextResponse.json(
        {
          ok: false,
          code: "QUOTA_DAILY",
          status: "paused_quota",
          message: getErrorMessage("QUOTA_DAILY"),
        },
        { status: 429 },
      );
    }
    const message = err instanceof Error ? err.message : "POC video generation failed.";
    if (message === "DB_PAUSED") {
      return NextResponse.json(
        { ok: false, code: "DB_PAUSED", message: getErrorMessage("DB_PAUSED") },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
