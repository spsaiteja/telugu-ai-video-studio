# PHASE_REPORT_2.md — Phase 2 Cloud POC Video Report

- **Date:** `2026-12-22`
- **Status:** Phase 2 **code & unit tests complete**; **ready for live cloud POC run (`AC-POC-1..8`)** on `https://telugu-ai-video-studio.vercel.app/admin/poc` (reuses existing Phase 1 snapshot `snap_e00144b7f7075c10ed2f1064e16b` — **no snapshot rebuild needed!**).

---

## 1. Deliverables Implemented

- **Script schema & fixture:**
  - [lib/script-schema.ts](../lib/script-schema.ts) — single zod source of truth matching `VIDEO_PIPELINE.md` §2 (`title_te ≤ 60`, `background_prompt ≤ 200`, `text_te ≤ 90`, 1–6 scenes, 1–3 lines/scene, sequential indices, selected character enforcement).
  - [worker/fixtures/poc_script.json](../worker/fixtures/poc_script.json) — 3-scene pure-Telugu Banti + Thatha comedy (*"తాత కళ్లద్దాలు ఎక్కడ?"*, zero Latin/digits).
- **Free-tier LLM providers (optional; zero card required):**
  - [lib/gemini-script.ts](../lib/gemini-script.ts) — guarded Gemini API free-tier generator (refuses `*BILLING*`/`*PAID*`, kill switch check, HTTP 429 → `QuotaExhaustedError`, retries invalid JSON ≤2, pure-Telugu dialogue rule).
  - [lib/groq-script.ts](../lib/groq-script.ts) — approved secondary free-tier Groq generator (`MASTER_PLAN.md` D6, zero paid fallback).
- **Cloud-only Python motion-comic renderer:**
  - [worker/poc_render.py](../worker/poc_render.py) — runs strictly inside non-persistent, `networkPolicy: "deny-all"` Vercel Sandbox microVM (`snap_e00144b7f7075c10ed2f1064e16b`). Produces illustrated flat-cartoon backgrounds, expressive placeholder Banti + Thatha characters (`neutral`/`happy`/`surprised`, `closed`/`open`), Piper `te_IN` voices with pitch/speed variants (`banti` → `padmavathi`, `thatha` → `venkatesh`), `numpy` 80 ms RMS lip-sync envelope, Pillow 720×1280 24 fps compositor piped straight to FFmpeg stdin (zoom push, 400 ms slide-in, idle bob, non-speaker dim, 300 ms crossfades), `loudnorm` audio mix, Telugu ASS burned-in subtitles (`Noto Sans Telugu`), and `ffprobe` JSON metadata.
- **Sandbox bridge, DB migration, API & UI:**
  - [sandbox/poc_video.ts](../sandbox/poc_video.ts) — zero secrets / zero `SUPABASE_SERVICE_ROLE_KEY` passed into Sandbox.
  - [supabase/migrations/0001_phase2_poc_jobs.sql](../supabase/migrations/0001_phase2_poc_jobs.sql) — `poc_jobs` table (`failed_stale` included per `OQ-02`, RLS enabled, explicit `service_role` grants).
  - [app/api/admin/poc/run/route.ts](../app/api/admin/poc/run/route.ts) — protected by `ADMIN_POC_TOKEN`, supports `fixture` (default, zero API keys needed) and `auto_llm` / `gemini` / `groq`. Uploads final MP4 to private Supabase Storage (`poc/videos/{jobId}.mp4`) and returns ≤1 h signed GET URL.
  - [app/admin/poc/page.tsx](../app/admin/poc/page.tsx) — mobile-first UI with Fixture/LLM toggle, video player, download button, stage breakdown, and CC-BY-4.0 attribution line.

---

## 2. Optional Free LLM Note (No Card Needed)
- **Fixture mode works immediately** with zero LLM keys.
- For custom ideas, add **either** free-tier key (or both!) in Vercel → **Settings → Environment Variables** (**Production**):
  - `GEMINI_API_KEY` (Google AI Studio, **no billing account attached** — strongest Telugu comedy phrasing)
  - `GROQ_API_KEY` (Groq free tier, **no card** — secondary free LLM)
- Zero paid fallbacks exist.

---

## 3. Acceptance Criteria (`AC-POC-1..8`)
- Pending owner live click on `https://telugu-ai-video-studio.vercel.app/admin/poc` (with optional `0001_phase2_poc_jobs.sql` run in Supabase SQL Editor).
- Local verification results updated after build below.
