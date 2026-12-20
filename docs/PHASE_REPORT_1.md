# PHASE_REPORT_1.md — Phase 1 Cloud Proof Report

- **Date:** `2026-12-20`
- **Status:** Phase 1 **code, security guards, admin POC UI, API routes, and mocked unit tests complete**; **LIVE cloud proof (`AC-P1-1..5`) pending owner environment setup** (Supabase Free project + private bucket + `ADMIN_POC_TOKEN` + Vercel Sandbox auth).
- **Important:** Do **not** start Phase 2 until `AC-P1-1..5` actually run and pass on the deployed cloud app with human inspection of Telugu conjuncts and the TTS listening bake-off ratings!

---

## 1. Deliverables Implemented

### Core Phase 1 Libraries (`lib/`)
- [lib/admin-auth.ts](../lib/admin-auth.ts) — fail-closed Bearer token guard (`ADMIN_POC_TOKEN`, constant-time `timingSafeEqual`). Returns `503` when unset, `401` when missing, `403` when invalid.
- [lib/storage.ts](../lib/storage.ts) — replaceable `StorageBackendAdapter` + `SupabaseStorageAdapter` (OQ-09 default; zero Cloudflare R2 / zero credit card). Enforces per-object cap and ≤1 h signed GET URLs (`3600 s`). Refuses `STORAGE_BACKEND=r2` in MVP.
- [lib/snapshot-store.ts](../lib/snapshot-store.ts) — reads/writes active `sandbox_snapshot_id` in Supabase `app_flags` (OQ-10), gracefully returns `DB_PAUSED` if Supabase Free project is paused (OQ-01, no cron).
- [lib/tts-bakeoff.ts](../lib/tts-bakeoff.ts) — 6 fixed Telugu test lines (`short`, `long`, `numbers`, `english_words`, `question`, `exclamation`), approved free-tier candidate allowlist (`piper_padmavathi`, `piper_venkatesh`; **excludes Gemini-TTS** unless billing-free access is verified in AI Studio), and ≥3.5/5 pass-bar evaluator.
- [lib/sandbox-runner.ts](../lib/sandbox-runner.ts) — exact `@vercel/sandbox@5.4.1` options enforcing `persistent: false` (OQ-10), `architecture: "amd64"`, `image: "vercel/sandbox/python:3.14"`, pinned FFmpeg `7.0.2` (`sha256: abda8d77ce8309141f83ab8edf0596834087c52467f6badf376a6a2a4c87cf67`), `networkPolicy: "deny-all"` on ephemeral runs, and `sanitizeWorkerEnv()` blocking `SERVICE_ROLE`, `BILLING`, `PAID`, `VERCEL_TOKEN`, and `ADMIN_POC_TOKEN`.

### Database Migration (`supabase/migrations/`)
- [0000_phase1_flags.sql](../supabase/migrations/0000_phase1_flags.sql) — minimal `app_flags` table (RLS enabled, default-deny for anon/authenticated) seeded with `kill_switch` and `storage_cap_bytes` (`800 MB` conservative cap of Supabase Free 1 GB).

### Cloud Sandbox Scripts (`sandbox/`)
- [sandbox/build_snapshot.ts](../sandbox/build_snapshot.ts) — builds a `persistent: false` Python 3.14 (`amd64`) Sandbox, installs & SHA256-verifies static FFmpeg 7.0.2 (`libass 0.17.3` + `libharfbuzz 3.1.1` + `libx264`), installs `Noto Sans Telugu`, pins `pillow==11.1.0` + `numpy==2.2.3`, installs `piper-tts`, downloads `padmavathi` & `venkatesh` `te_IN` models + `MODEL_CARD`s, verifies FFmpeg & fontconfig, and snapshots testing `expiration: 0` (falling back cleanly if Hobby rejects indefinite expiration).
- [sandbox/smoke.ts](../sandbox/smoke.ts) — runs inside a `persistent: false`, **`networkPolicy: "deny-all"`** Sandbox (zero secrets injected!), captures `ffmpeg -version`, `ffmpeg -filters`, `fc-list | grep -i telugu`, renders a 5 s 720×1280 H.264/AAC MP4 with color bars + `తెలుగు పరీక్ష: క్ష్మ, స్త్రీ, శ్రీ` via ASS, extracts a PNG frame at 2 s, measures cold start / wall time / Python `getrusage` CPU seconds / peak RSS / `activeCpuUsageMs`, and deletes the Sandbox in `finally`.
- [sandbox/tts_bakeoff.ts](../sandbox/tts_bakeoff.ts) — runs the 6 Telugu test lines through a selected free-tier Piper voice inside a `persistent: false`, `networkPolicy: "deny-all"` Sandbox, reads WAVs & `MODEL_CARD`, reports per-line CPU & wall time, and deletes the Sandbox in `finally`.

### Admin POC API Routes & UI Pages
- [app/api/admin/poc/snapshot/route.ts](../app/api/admin/poc/snapshot/route.ts) (`POST`, `maxDuration = 300`, `ADMIN_POC_TOKEN` required)
- [app/api/admin/poc/smoke/route.ts](../app/api/admin/poc/smoke/route.ts) (`POST`, `maxDuration = 300`, `ADMIN_POC_TOKEN` required; uploads MP4 + PNG frame to private Supabase Storage, returns ≤1 h signed URLs)
- [app/api/admin/poc/tts-bakeoff/route.ts](../app/api/admin/poc/tts-bakeoff/route.ts) (`GET` metadata, `POST` protected, `maxDuration = 300`; uploads 6 WAVs to private Supabase Storage, returns ≤1 h signed URLs)
- [app/admin/poc/smoke/page.tsx](../app/admin/poc/smoke/page.tsx) — mobile-first UI for **Build Snapshot** + **Run Smoke MP4** + inline video player + conjunct checklist.
- [app/admin/tts-bakeoff/page.tsx](../app/admin/tts-bakeoff/page.tsx) — mobile-first UI for running candidates, playing all 6 WAVs, rating Clarity/Naturalness (1–5) + wrong pronunciation flag, and live ≥3.5/5 pass-bar calculation.

---

## 2. Exact SDK / Package Verification
Installed with `--save-exact`:
- `@vercel/sandbox@5.4.1` — verified `dist/sandbox.d.ts`, `dist/snapshot.d.ts`, `dist/constants.d.ts`. Real `ManagedImage` uses `"vercel/sandbox/python:3.14"` (not legacy `al-3.13.1`); `snapshot({ expiration: 0 })`, `sandbox.activeCpuUsageMs`, `sandbox.readFileToBuffer()`, and `sandbox.delete()` confirmed.
- `@supabase/supabase-js@2.120.1`
- `zod` (pinned exact in `package.json`)
- **Engine warning noted:** `@vercel/sandbox@5.4.1` and `@supabase/supabase-js@2.120.1` specify Node `>=22` (local laptop is `v20.11.0`; configure Vercel Project Settings → Node.js Version = **22.x**).

---

## 3. Acceptance Criteria Status

| ID | Criterion | Status | Evidence / Next Step |
|---|---|---|---|
| `AC-P1-1` | `/admin/poc/smoke` runs inside Sandbox & returns `ffmpeg -version` with `libass` & `libx264` | **PENDING LIVE RUN** | Code complete & unit-tested; needs owner env setup below |
| `AC-P1-2` | `fc-list` in Sandbox lists `Noto Sans Telugu` | **PENDING LIVE RUN** | Code complete; verifies after font install + `fc-cache -f` |
| `AC-P1-3` | 5 s 720×1280 MP4 plays on Android phone via ≤1 h signed URL; conjuncts `క్ష్మ, స్త్రీ, శ్రీ` joined | **PENDING LIVE RUN** | Code complete; owner visual inspection required |
| `AC-P1-4` | Report lists cold start, Active CPU s, memory, wall time, snapshot size, `expiration: 0` result | **PENDING LIVE RUN** | Instrumented in `build_snapshot.ts` & `smoke.ts` |
| `AC-P1-5` | TTS bake-off ≥2 candidates × 6 lines, rated ≥3.5/5, exact licences verified | **PENDING LIVE RUN** | Code complete (`padmavathi`, `venkatesh`); `MODEL_CARD` text returned |

---

## 4. Owner Setup Steps to Run Live Phase 1 Proof (Zero Credit Card)

1. **Create a Supabase Free project** (no card):
   - SQL Editor → run [0000_phase1_flags.sql](../supabase/migrations/0000_phase1_flags.sql).
   - Storage → create a **private** bucket named `telugu-studio-media`.
2. **Add Vercel Project Environment Variables** (non-monetised Hobby test project; **Production**):
   - `STORAGE_BACKEND=supabase`
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only — never passed into Sandbox!)
   - `ADMIN_POC_TOKEN` (generate a strong random 32+ char token)
   - `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID` *(only if OIDC is not enabled automatically for Vercel Sandbox)*
   - Set **Node.js Version = 22.x** in Vercel Project Settings.
3. **Redeploy** `main`, then open:
   - `https://telugu-ai-video-studio.vercel.app/admin/poc/smoke` → click **1. Build Snapshot**, then **2. Run Smoke MP4**. Play the MP4 on your Android phone and inspect **`క్ష్మ, స్త్రీ, శ్రీ`**.
   - `https://telugu-ai-video-studio.vercel.app/admin/tts-bakeoff` → run **Padmavathi** and **Venkatesh**, listen with your wife, rate each line 1–5.
4. Share the JSON timings, snapshot size, `MODEL_CARD` licence text, conjunct verdict, and TTS ratings so I can finalize `PHASE_REPORT_1.md` and `docs/DECISIONS.md` before Phase 2.

---

## 5. Verification Results (Local Automated Checks, `2026-12-20`)

| Check | Command | Result | Details |
|---|---|---|---|
| Type check | `npm run typecheck` | **PASS** | `tsc --noEmit` exited `0` (strict mode) |
| Lint | `npm run lint` | **PASS** | `eslint .` exited `0` (0 errors, 0 warnings) |
| Unit tests | `npm test` | **PASS** | `8` test files, `27/27` tests passed (`2.01s`, zero live quota used) |
| Production build | `npm run build` | **PASS** | Compiled in `2.5s`; 5/5 static pages generated; `/admin/poc/smoke` `108 kB`, `/admin/tts-bakeoff` `110 kB`, API routes `133 B` |
| Client secret scan | `Select-String .next\static\**\*.js` | **PASS** | `0` matches for `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `CF_WORKERS_AI_TOKEN`, `VERCEL_TOKEN`, `WORKER_TOKEN_SIGNING_SECRET` |

### Notable Runtime Fix Found During Build
- `@vercel/sandbox@5.4.1` pulls `undici@8.14.1`, which calls `zlib.createZstdDecompress.bind(...)` at module load time (requires Node **`>=22.19.0`**; crashed on local Node `v20.11.0`).
- **Fix applied:** added `serverExternalPackages: ["@vercel/sandbox"]` in `next.config.ts`, switched `sandbox/*.ts` to dynamic `await import("@vercel/sandbox")`, and updated `package.json` `engines.node` to `">=22.19.0"` so Vercel runs on Node 22+.
- **Owner reminder:** Ensure Vercel Project Settings → Node.js Version is set to **22.x** (and upgrade local Node to 22 LTS when convenient).

### Confirmation: Zero Local Production Processing
- Zero FFmpeg, Piper, TTS, rendering, or AI inference packages were installed or executed on the owner's laptop. All Sandbox execution happens strictly inside cloud Firecracker microVMs triggered from the deployed admin routes.

---

**STOPPED pending live Phase 1 execution & owner sign-off (`AC-P1-1..5`).** Do not start Phase 2 until the smoke MP4 conjunct test and TTS listening bake-off ratings pass.
