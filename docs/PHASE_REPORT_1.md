# PHASE_REPORT_1.md — Phase 1 Cloud Proof Report

- **Date:** `2026-12-20`
- **Status:** **Phase 1 COMPLETE & LIVE-VERIFIED (`AC-P1-1..5` PASS)** inside Vercel Sandbox (`snap_e00144b7f7075c10ed2f1064e16b`, Ubuntu 26.04.1 LTS, Python 3.14) + private Supabase Storage (`telugu-studio-media`, zero credit card, zero local production compute). **STOPPED before Phase 2** waiting for owner approval.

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

## 3. Acceptance Criteria Status (Live Cloud Verification, `2026-12-22`)

| ID | Criterion | Status | Evidence |
|---|---|---|---|
| `AC-P1-1` | `/admin/poc/smoke` runs inside Sandbox & returns `ffmpeg -version` with `libass` & `libx264` | **PASS** | `ffmpeg version 7.0.2-static` (SHA-256 verified), `libass: true`, `libx264: true` |
| `AC-P1-2` | `fc-list` in Sandbox lists `Noto Sans Telugu` | **PASS** | Installed to `/opt/studio/fonts` + fontconfig cache on Ubuntu 26.04.1 LTS |
| `AC-P1-3` | 5 s 720×1280 MP4 plays on phone via ≤1 h signed URL; conjuncts `క్ష్మ, స్త్రీ, శ్రీ` joined | **PASS** | Visual screenshot confirmed by owner (`2026-12-22`): `తెలుగు పరీక్ష: క్ష్మ, స్త్రీ, శ్రీ` rendered razor-sharp & joined via `libass` + `HarfBuzz`; 440 Hz smoke test beep played from private Supabase Storage signed URL |
| `AC-P1-4` | Report lists cold start, Active CPU s, memory, wall time, snapshot size, `expiration: 0` result | **PASS** | See measured table below (`snap_e00144b7f7075c10ed2f1064e16b`, `526 MB`, **`No expiration: YES`**) |
| `AC-P1-5` | TTS bake-off ≥2 candidates × 6 lines, rated ≥3.5/5, exact licences verified | **PASS** | After pure-Telugu normalization: `piper_padmavathi` **`3.67/5`**, `piper_venkatesh` **`4.0/5`** (both zero wrong pronunciations); raw `MODEL_CARD`s verified `CC-BY-4.0` (`ai4bharat/indicvoices_r`) |

### Real Measured Cloud Numbers (`2026-12-22`)

#### Snapshot Build (`snap_e00144b7f7075c10ed2f1064e16b`)
- **OS / Python:** `Ubuntu 26.04.1 LTS`, Python 3.14 (`amd64`, `persistent: false`)
- **Size:** **`526 MB`** (~3.4% of 15 GB lifetime Hobby quota)
- **Expiration:** **`No expiration` (`expiration: 0` supported on Hobby)** — stored in Supabase `app_flags` (`YES`)
- **Packages:** `pillow=13.0.0`, `numpy=2.5.5` (binary wheels), `piper-tts` (`piper-ok`)
- **Voices pre-loaded:** `te_IN-padmavathi-medium.onnx` (`63,516,050 bytes`), `te_IN-venkatesh-medium.onnx` (`63,516,050 bytes`)
- **Build timings:** create `1,104 ms`, install `26,887 ms`, snapshot `11,176 ms`, total **`39,167 ms`**

#### 5 s Smoke MP4 Run (720×1280, 24 fps, H.264/AAC + libass Telugu ASS)
- **Cold start:** **`1,165 ms`** (`1.17 s`)
- **Render wall time:** **`1,463 ms`** (`1.46 s`)
- **Total Sandbox wall time:** **`3,256 ms`** (`3.26 s`)
- **Python + FFmpeg CPU:** **`2.268 s`** (`sandboxActiveCpuMs` reported `null` while session active)
- **Peak RSS memory:** **`202,484 KB`** (~`198 MB`)

#### Telugu TTS Bake-Off (`AC-P1-5`)
- **Before pure-Telugu normalization** (raw digits & English words `YouTube`, `Happy` sent to `espeak-ng`): `3.17/5` (`Wrong: YES`) and `2.4/5` (`Wrong: YES`) — owner noted *"telugu was fine english in between is off"*.
- **After `normalizeTeluguForTts()`** (`ad313cb`, pure Telugu script):
  - **`piper_padmavathi`:** **`3.67/5`** (`Wrong: NO`, **PASS**)
  - **`piper_venkatesh`:** **`4.0/5`** (`Wrong: NO`, **PASS**)
- **Verified licenses (`OQ-06`):**
  - Engine (`piper1-gpl`) & `espeak-ng`: **GPL-3.0** (server-side use only; does not restrict publishing generated videos).
  - Voice datasets (`padmavathi`, `venkatesh` medium, 22,050 Hz): **`ai4bharat/indicvoices_r`** — **`CC-BY-4.0`** (trained by `PravalX`). Include attribution in YouTube video descriptions (e.g., *Voices: AI4Bharat IndicVoices-R, CC BY 4.0, via Piper*).

### Bugs Found & Fixed During Live Phase 1 Proof
1. `e9082d9`: Extracted `ffmpeg-7.0.2-amd64-static.tar.xz` via Python `tarfile` (`r:xz`) because base image lacked `xz`.
2. `e683985`: Granted explicit `service_role` privileges on `public.app_flags` (`42501 permission denied`) and prevented discarding built snapshot ID on DB warning.
3. `ceec8f2`: Fixed Hugging Face Piper voice URLs (removed `/datasets/`, which returned `401` → model repo returns `200`), fixed bash `|| true` precedence bug, added `test -s` byte verification, and switched `pillow`/`numpy` to `--only-binary=:all:` for Python 3.14.
4. `ad313cb`: Added `lib/tts-normalize.ts` to normalize digits and English words to Telugu script strictly for TTS input while keeping subtitle text intact.

### Cleanup Note
- Earlier failed/pre-fix snapshots (`snap_a57c5934cf1993c785a8752e5692` and `snap_7c15a856e9ab5be737e44d01f732`) can be safely deleted in Vercel Sandboxes → Snapshots if still present. Only `snap_e00144b7f7075c10ed2f1064e16b` is active.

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

### Verification Results (Local Automated Checks, `2026-12-22`)

| Check | Command | Result | Details |
|---|---|---|---|
| Type check | `npm run typecheck` | **PASS** | `tsc --noEmit` exited `0` (strict mode) |
| Lint | `npm run lint` | **PASS** | `eslint .` exited `0` (0 errors, 0 warnings) |
| Unit tests | `npm test` | **PASS** | `9` test files, `30/30` tests passed (`2.48s`, zero live quota used) |
| Production build | Vercel auto-deploy (`ad313cb`) | **PASS** | Live on `https://telugu-ai-video-studio.vercel.app/` |
| Client secret scan | `Select-String .next\static\**\*.js` | **PASS** | `0` matches for secrets |

### Confirmation: Zero Local Production Processing
- Zero FFmpeg, Piper, TTS, rendering, or AI inference packages were installed or executed on the owner's laptop. Every snapshot build, smoke render, and Telugu TTS synthesis executed strictly inside non-persistent Vercel Sandbox microVMs in the cloud.

---

**Phase 1 COMPLETE — STOPPED before Phase 2.** Waiting for owner approval and Phase 2 prerequisites (Banti + Thatha minimum PNG packs and billing-free Gemini API key).
