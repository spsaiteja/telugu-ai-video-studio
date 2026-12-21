# PHASE_REPORT_2.md — Phase 2 Cloud POC Video Report

- **Date:** `2026-12-22`
- **Status:** Phase 2 **LIVE FIXTURE POC PASSED (`30.3 s` end-to-end, 100% cloud, $0 spent)** on `https://telugu-ai-video-studio.vercel.app/admin/poc` (reused `snap_e00144b7f7075c10ed2f1064e16b`, zero local compute). Pending owner qualitative review + green badge (`CPU-s` / `mp4_bytes`) + optional free LLM test before starting Phase 3.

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

## 3. Live Cloud POC Verification (`2026-12-22`)

### Measured Fixture Run (`Job 0de9d4ee-e327-49c5-9ccd-4bd6449a84cf`)
- **Source:** `fixture` (`worker/fixtures/poc_script.json` — *"తాత కళ్లద్దాలు ఎక్కడ?"*)
- **Output:** `3` scenes · `6` lines · **`666` frames** (~`27.75 s` at `24 fps`)
- **Cold start:** **`1,457 ms`** (`1.46 s`)
- **Peak RAM:** **`561 MB`**
- **Total wall time:** **`30,307 ms`** (`30.3 s` — nearly 1× real-time, ~20× faster than the 600 s target)

| Stage | Status | Wall Time |
|---|---|---|
| `story` | `done` | `0 ms` |
| `script` | `done` | `0 ms` |
| `backgrounds` (3 scenes) | `done` | `67 ms` |
| `tts` (6 Telugu lines, Piper + pitch/speed) | `done` | `8,330 ms` |
| `timing` (`numpy` RMS mouth envelopes) | `done` | `4 ms` |
| `compose` (Pillow 720×1280 24 fps → FFmpeg stdin) | `done` | `15,049 ms` |
| `mux` (`loudnorm` + Telugu ASS + AAC) | `done` | `4,696 ms` |
| `upload` (private Supabase Storage + signed URL) | `done` | `0 ms` |

### Local Automated Verification (`31bdebc`)
- `npm run typecheck`: **PASS**
- `npm run lint`: **PASS**
- `npm test`: **PASS** (`11` test files, **`39/39` tests**)
- `npm run build`: **PASS** (`6/6` static pages, `/admin/poc` `109 kB`, `/api/admin/poc/run` `135 B`)
- Client secret scan (`.next/static`): **PASS** (`0` matches)

### Still Needed to Close Phase 2
- Owner qualitative review of the rendered MP4 (voices, lip-sync, subtitles, animation).
- Optional: green badge metrics (`mp4_bytes` and `cpu_seconds_est`) + `ffprobe` JSON from the run.
- Optional: one custom-idea run using free-tier `GEMINI_API_KEY` or `GROQ_API_KEY`.
- **STOPPED before Phase 3** waiting for owner approval.
