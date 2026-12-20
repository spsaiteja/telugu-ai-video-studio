# Antigravity Architecture Review — `telugu-ai-video-studio`

- **Review date:** 2026-12-20
- **Reviewer:** Antigravity (development agent; no production compute)
- **Status:** Draft for owner approval — **NO application code written, NO dependencies installed, NO cloud resources created, NO secrets configured, NO live AI providers called.**
- **Scope reviewed:** [AGENTS.md](../AGENTS.md), [GEMINI.md](../GEMINI.md), [README.md](../README.md), [ANTIGRAVITY_FIRST_PROMPT.md](../ANTIGRAVITY_FIRST_PROMPT.md), and all 10 documents in `docs/`.

---

## 1. Product Understanding & End-User Workflow

**What it is:** A mobile-first, cloud-only **Telugu motion-comic video generator** targeting personal, low-volume family use (planning hypothesis: ~1–3 short videos/day, **not** a guaranteed capacity).

**Target user:** A non-technical Telugu-speaking family content creator using an Android phone (360–412 px Chrome), installable as a PWA, Telugu UI by default (`messages/te.json`) with English toggle (`messages/en.json`).

**End-user flow:**
1. Open deployed Vercel HTTPS URL → Sign in via Supabase Auth (email magic link or Google).
2. On **New Video** (`/new`): type (or dictate via client-side Web Speech API `te-IN`) a story idea (≤500 chars), pick 1–3 approved recurring characters (**Banti**, **Chitti**, **Thatha**, **Ammamma**), select target length (15 s / 20 s / 30 s, default 20 s), tap **Generate**.
3. On **Progress** (`/jobs/[id]`): watch Telugu step progress polled every 3 s (`story → script → backgrounds → tts → timing → compose → mux → upload`). Can cancel or resume after recoverable stalls/quota pauses. Survives browser refresh and laptop power-off.
4. On **Result**: play vertical 9:16 video (720×1280, 24 fps, H.264/AAC, burned-in Telugu subtitles + Telugu dialogue audio), **Download**, **Share** (Web Share API / WhatsApp link), or **Make another**.
5. On **Library** (`/library`): browse past videos via short-lived signed URLs (≤1 h), star to `keep` (exempt from auto-delete), or delete.
6. **Admin** (`/admin`, `/admin/poc`): kill switch toggle, per-provider daily usage & monthly Sandbox CPU budget, storage used vs cap, character pack upload/approval, voice settings + preview, jobs table, and cloud-only POC trigger.

**Core product scope guard:** Motion-comic MVP first (fixed, pre-approved transparent PNG character packs with slide-in, bob, blink, mouth flap, camera push, and transitions). Generative AI video / own GPU worker is deferred behind provider interfaces (Phase 9+).

---

## 2. Proposed End-to-End Cloud-Only Architecture & Data/Job Flow

```text
Android Phone / Browser (HTTPS, zero local compute)
  │
  ▼
Vercel Hobby — Next.js App Router (TS, strict, Tailwind)
  │  UI + thin API routes (return in seconds; zero FFmpeg/TTS/rendering)
  │  /api/jobs (POST), /api/jobs/[id] (GET + lazy watchdog),
  │  /api/jobs/[id]/{resume,cancel}, /api/media/sign,
  │  /api/admin/kill-switch, /api/health
  │
  ├──► Supabase Free (Postgres + Auth + RLS)
  │      Tables: profiles, characters, character_assets, stories,
  │              generation_jobs, job_stages, scenes, media_assets,
  │              provider_limits, provider_usage, app_flags (kill_switch)
  │
  └──► Vercel Sandbox (@vercel/sandbox, Firecracker microVM, ephemeral)
         Started from prebuilt snapshot (static FFmpeg + libass/HarfBuzz,
         Python 3.13, Pillow/numpy, Noto Sans Telugu, chosen TTS runtime)
         Invoked detached: python -m worker.main --job <id>
         Heartbeat every 10 s → Supabase
         Stages:
           1. story  ┐ (preferred: merged into 1 LLM call for quota savings)
           2. script ┘ → validated JSON (pydantic / zod)
           3. backgrounds → Workers AI FLUX.2 [klein] 4B (fallback: preset PNGs)
           4. tts → Bake-off winner (default hypothesis: Piper te_IN) + pitch/speed
           5. timing → numpy RMS (80 ms window) mouth envelope + 30 s cap
           6. compose → Pillow 720×1280 RGB frames piped to FFmpeg stdin
           7. mux → loudnorm audio mix + ASS Telugu subtitles (PNG fallback)
           8. upload → Cloudflare R2 private bucket (or Supabase Storage fallback)
         Every external AI call goes through guarded_call():
           kill switch → usage ledger vs limit×margin → call → record usage
         │
         ├──► Gemini API (Free tier, NO billing project) — primary LLM
         ├──► Groq API (Free tier, no card) — secondary LLM
         ├──► Cloudflare Workers AI (Free plan, 10k neurons/day) — backgrounds
         └──► Cloudflare R2 (private bucket) ──signed GET (≤1 h)──► Phone
```

**Execution boundary:** The owner's laptop is strictly for editing code, Git, local unit tests (mocked providers), and optionally running Playwright against the deployed URL. Zero production TTS, FFmpeg, rendering, or AI inference runs locally.

**Future extensibility (unchanged):** `LlmProvider`, `ImageProvider`, `TtsProvider`, `Renderer`, and `SceneAnimator` interfaces allow adding `WORKER_BACKEND=gpu` later without changing the UI, job contract, or R2 layout.

---

## 3. Decision-to-Document Traceability Matrix

| ID | Final Decision | Defining Document(s) | Supporting / Detailed Docs |
|---|---|---|---|
| D1 | Web app + API: Next.js App Router (TS) on Vercel Hobby | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [ARCHITECTURE.md](ARCHITECTURE.md) §1–2, [DEPLOYMENT.md](DEPLOYMENT.md) §A–C, [UI_UX_SPEC.md](UI_UX_SPEC.md) |
| D2 | Render worker: Vercel Sandbox (Firecracker microVM) from snapshot, detached command | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [ARCHITECTURE.md](ARCHITECTURE.md) §2–3, [AI_PROVIDERS.md](AI_PROVIDERS.md) §1, [DEPLOYMENT.md](DEPLOYMENT.md) §D |
| D3 | Orchestration: Postgres stage machine + heartbeat + lazy watchdog; **no** Vercel Workflows, **no** cron dependency | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [ARCHITECTURE.md](ARCHITECTURE.md) §3 *(conflict flagged: OQ-01)* |
| D4 | DB & Auth: Supabase Free (Postgres + Auth + RLS) + keep-alive strategy | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md), [DEPLOYMENT.md](DEPLOYMENT.md) §A.3 & §C *(conflict flagged: OQ-01)* |
| D5 | Media storage: Cloudflare R2 private bucket, signed URLs (≤1 h), app-level cap | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [ARCHITECTURE.md](ARCHITECTURE.md) §2 & §6, [DEPLOYMENT.md](DEPLOYMENT.md) §A.4 *(card conflict flagged: OQ-09)* |
| D6 | Story LLM: Gemini API free tier (billing-free project); Groq free secondary; interface-wrapped | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [AI_PROVIDERS.md](AI_PROVIDERS.md) §3 & §7, [VIDEO_PIPELINE.md](VIDEO_PIPELINE.md) §1–2 |
| D7 | Backgrounds: Workers AI FLUX.2 [klein] 4B on Workers Free (10k neurons/day) + preset fallback | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [AI_PROVIDERS.md](AI_PROVIDERS.md) §4, [ARCHITECTURE.md](ARCHITECTURE.md) §7 |
| D8 | Telugu TTS: Phase 1 listening bake-off (Piper `te_IN`, Indic Parler-TTS, Gemini API TTS if free-tier confirmed); default hypothesis Piper | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [AI_PROVIDERS.md](AI_PROVIDERS.md) §5, [TESTING.md](TESTING.md) AC-P1-5 *(Gemini TTS billing conflict flagged)* |
| D9 | Characters: Fixed, owner-approved transparent PNG asset packs | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [VIDEO_PIPELINE.md](VIDEO_PIPELINE.md) §7, [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md), [UI_UX_SPEC.md](UI_UX_SPEC.md) |
| D10 | Compositing: Python Pillow + numpy → FFmpeg stdin pipe, H.264/AAC | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [VIDEO_PIPELINE.md](VIDEO_PIPELINE.md) §3–5 |
| D11 | Subtitles: ASS via libass/HarfBuzz + Noto Sans Telugu; PNG caption fallback | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [VIDEO_PIPELINE.md](VIDEO_PIPELINE.md) §6, [TESTING.md](TESTING.md) AC-P1-3 & AC-POC-5 |
| D12 | Paid fallback: **NONE**; quota exhausted → `paused_quota` + friendly Telugu/English message | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [AI_PROVIDERS.md](AI_PROVIDERS.md) §7, [AGENTS.md](../AGENTS.md) rules 2–3 |
| D13 | Future GPU: Same interfaces, `WORKER_BACKEND=gpu` later | [MASTER_PLAN.md](MASTER_PLAN.md) §1 | [ARCHITECTURE.md](ARCHITECTURE.md) §4 & §8, [VIDEO_PIPELINE.md](VIDEO_PIPELINE.md) §10 |
| R1–R10 | Hard rules (no local prod compute, no billing, `guarded_call()`, no secrets in client, phase gates, mocked tests) | [AGENTS.md](../AGENTS.md) | [MASTER_PLAN.md](MASTER_PLAN.md) §1, [ANTIGRAVITY_FIRST_PROMPT.md](../ANTIGRAVITY_FIRST_PROMPT.md) |

---

## 4. Provider, SDK, Free-Tier & Licensing Verification

**Check date:** `2026-12-20` (web verification of official docs/pages; exact per-account quotas must still be read from each live console by the owner on setup day and recorded in `docs/PROVIDER_VERIFICATION.md`).

| Service / Component | Verified Finding (2026-12-20) | Match vs Docs? | Commercial / Billing Notes | Source(s) |
|---|---|---|---|---|
| **Vercel Hobby** | Free, **strictly non-commercial personal use only**. Functions: 1M invocations, 100 GB Fast Data Transfer, 4 active CPU h/mo, 360 GB-h memory, max duration 300 s (Fluid Compute). Cron: max **once/day** per job, up to 100 jobs, best-effort within UTC hour. | **Matches** (note: `DEPLOYMENT.md` §C sets `maxDuration: 60` while `AI_PROVIDERS.md` cites 300 s). | No commercial/monetized use without upgrading to Pro (owner decision). | [Vercel Hobby / Limits](https://vercel.com/docs/plans/hobby), [Vercel Fair Use](https://vercel.com/docs/limits/fair-use-guidelines), [Vercel Cron Jobs](https://vercel.com/docs/cron-jobs/usage-and-pricing) |
| **Vercel Sandbox (Hobby)** | Included monthly: **5 Active-CPU h**, **420 GB-h memory**, **5,000 creations**, **20 GB transfer**. Max **4 vCPU** (2 GB RAM/vCPU), **45 min** session cap, **10 concurrent**. **IMPORTANT:** **15 GB *lifetime* Snapshot Storage** and **15 GB *lifetime* Drive Storage**. Creation pauses when limits hit (no bill on Hobby). | **Partial mismatch — NEW RISK:** Docs did not flag the **15 GB lifetime snapshot/drive limit** or that persistent sandboxes auto-snapshot on stop! | Must use non-persistent sandboxes (`persistent: false`) for ephemeral worker runs so lifetime snapshot quota is not drained. | [Vercel Sandbox Pricing & Limits](https://vercel.com/docs/vercel-sandbox/pricing) |
| **`@vercel/sandbox` SDK API** | Supports `Sandbox.create({ source: { type: 'snapshot', snapshotId }, networkPolicy, env, resources: { vcpus }, timeout })`, `runCommand({ cmd, args, detached: true })`, and `sandbox.snapshot()`. Network policy supports `'deny-all'` or `{ allowedDomains, allowedCIDRs, deniedCIDRs }`. Snapshot default expiration is 30 days from last use; **`expiration: 0`** is documented for indefinite retention. Current SDK (v3–v5) uses `image: "vercel/sandbox/python:al-3.13.1"` (legacy `runtime: "python3.13"` is v2 and earlier). | **Mostly matches** with SDK version caveat (`runtime` vs `image`) and `expiration: 0` opportunity. | Verify exact `expiration: 0` support on Hobby plan and pin exact `@vercel/sandbox` version in `package.json`. | [Vercel Sandbox Concepts](https://vercel.com/docs/vercel-sandbox/concepts), [Snapshots](https://vercel.com/docs/vercel-sandbox/concepts/snapshots), [Firewall / Network Policy](https://vercel.com/docs/vercel-sandbox/concepts/firewall) |
| **Supabase Free** | Pauses after **7 days** of low/no user database activity. Data preserved for **1 year** (restorable via dashboard). Max 2 active projects. Supabase warns marginal automated low-volume pings may still not prevent pausing; only Pro guarantees no pause. | **Matches**, with caveat that a once/day `select 1` is **best-effort**, not guaranteed. | No card required. | [Supabase Project Pausing](https://supabase.com/docs/guides/platform/pausing) |
| **Cloudflare R2** | Always Free monthly: 10 GB-mo storage, 1M Class A ops, 10M Class B ops, $0 egress. **Requires a credit card on file to activate.** **No hard billing cap** — pay-as-you-go overages continue serving and bill automatically. | **DIRECT CONFLICT** with "no payment method attached" rule (flagged in `DEPLOYMENT.md` §A.4 as unverified — now **confirmed card required**). | Owner must either explicitly approve attaching a card to Cloudflare for R2 (with app cap + alerts) OR switch to `STORAGE_BACKEND=supabase` (1 GB free, no card). | [Cloudflare R2 Pricing](https://developers.cloudflare.com/r2/pricing/) |
| **Cloudflare Workers AI (`flux-2-klein-4b`)** | Free plan: **10,000 Neurons/day** shared, reset 00:00 UTC. Model `@cf/black-forest-labs/flux-2-klein-4b`: **5.37 Neurons** per 512×512 input tile, **26.05 Neurons** per 512×512 output tile. Paid overage is $0.011/1,000 Neurons only on Workers Paid. **Black Forest Labs FLUX.2 [klein] 4B** is released under **Apache 2.0** (unlike 9B/dev non-commercial variants). | **Matches** (tile costs and Apache 2.0 confirmed!). Still check Workers AI console & model card terms before commercial use. | Stay on Workers **Free** plan only. Measure exact neurons returned for 720×1280 vs 512×896 in Phase 1/2. | [Workers AI Pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), [FLUX.2 klein 4B Model](https://developers.cloudflare.com/workers-ai/models/flux-2-klein-4b/), [BFL FLUX.2 klein 4B](https://github.com/black-forest-labs/flux2) |
| **Gemini API (Free Tier)** | Standard text models (Flash / Flash-Lite) available on free tier via billing-free Google AI Studio project; exact RPM/RPD/TPD visible in AI Studio only. **Prompts/outputs on Free tier MAY be used by Google to improve products** (human reviewers possible; regional exceptions apply). | **Matches.** | Never attach a billing account. Do not send private family PII in prompts. Read real limits from AI Studio console into `provider_limits`. | [Gemini API Pricing](https://ai.google.dev/gemini-api/docs/pricing), [Gemini API Terms](https://ai.google.dev/gemini-api/terms) |
| **Gemini-TTS (Telugu)** | Current Gemini-TTS models (e.g., Gemini 3.8 Flash TTS / Flash-Lite TTS; older 2.5/3.1 previews migrating/deprecated) support `te-IN` via token-based billing ($0.50–$1.00 / 1M input text tokens, $6–$18 / 1M output audio tokens) and **generally do NOT offer a free tier / require billing enabled**. | **CONFLICT** with candidate list in D8 / `AI_PROVIDERS.md` §5. | Verify in the billing-free AI Studio console on setup day; if no free tier appears, **exclude Gemini-TTS from bake-off** (never attach billing). | [Gemini API Pricing](https://ai.google.dev/gemini-api/docs/pricing), [Cloud TTS Gemini-TTS](https://cloud.google.com/text-to-speech/docs/gemini-tts) |
| **Groq Free Tier** | No card required. Rate limits enforced **per model** at org level. Sample limits observed for current text models (e.g. `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`): **10 RPM / 100 RPD / 8,000 TPM / 200,000 TPD**. | **Matches** the Dec 2026 100 RPD report mentioned in `AI_PROVIDERS.md` §3! | Check exact live limits at `console.groq.com/settings/limits` and record in `provider_limits`. | [Groq Rate Limits Console](https://console.groq.com/settings/limits) |
| **Piper TTS (`te_IN`) + `espeak-ng`** | Maintained engine (`piper1-gpl` / Open Home Foundation) is **GPL-3.0** *(older archived `rhasspy/piper` was MIT)*. `espeak-ng` phonemizer is **GPL-3.0-or-later**. `rhasspy/piper-voices` has `te/te_IN/padmavathi/medium` and `te/te_IN/venkatesh/medium`; repo metadata tag is MIT, **but each voice's `MODEL_CARD` must be inspected** (IndicVoices-R source datasets typically carry **CC BY 4.0**). | **CORRECTION NEEDED:** `AI_PROVIDERS.md` §5 states "Engine MIT" — verify which Piper package/version is used! | Server-side only; review GPL-3.0 implications if code is ever redistributed. Inspect raw `MODEL_CARD` files before selecting a voice. | [rhasspy/piper-voices `te_IN`](https://huggingface.co/rhasspy/piper-voices/tree/main/te/te_IN), [eSpeak-NG](https://github.com/espeak-ng/espeak-ng) |
| **Indic Parler-TTS** | **Apache 2.0** license for code and weights; supports Telugu + 20 Indic languages + English. | **Matches.** | Commercial-friendly; main risk is CPU inference speed inside Sandbox (must measure in Phase 1). | [AI4Bharat Indic Parler-TTS](https://huggingface.co/ai4bharat/indic-parler-tts) |
| **Static FFmpeg (johnvansickle)** | Release **7.0.2** includes statically linked `libass 0.17.3`, `libharfbuzz 3.1.1`, `libfreetype`, and `libx264`. Updated infrequently compared to upstream FFmpeg. | **Matches** build capabilities (still requires visual shaping test in Sandbox). | Pin exact URL + SHA256 checksum; verify `AC-P1-3` conjuncts (`క్ష్మ, స్త్రీ, శ్రీ`) on actual snapshot. | [John Van Sickle Static Builds](https://johnvansickle.com/ffmpeg/) |

*(Note: Source URLs reflect official doc/repo pages verified on 2026-12-20; exact console numbers for Gemini AI Studio, Groq, Cloudflare, and Vercel Hobby must be captured by the owner into `docs/PROVIDER_VERIFICATION.md` on setup day.)*

---

## 5. Unresolved Issues, Contradictions, Security Risks & Required Decisions

| ID | Severity | Issue / Finding | Source Docs | Recommendation | Owner Decision Required |
|---|---|---|---|---|---|
| **OQ-01** | **High** | **Supabase keep-alive vs no-cron contradiction:** `MASTER_PLAN.md` D3 says "no cron dependency", but `ARCHITECTURE.md` §3, `DATABASE_SCHEMA.md`, `DEPLOYMENT.md` §C, and `TESTING.md` AC-CORE-8 define a daily Vercel cron (`/api/cron/daily`). Supabase docs also warn low-volume pings may not guarantee staying active. | `MASTER_PLAN`, `ARCHITECTURE`, `DATABASE_SCHEMA`, `DEPLOYMENT`, `TESTING` | Option A: Strict no-cron — handle Supabase pause gracefully (friendly "database waking/paused" notice + manual dashboard Resume, which keeps data for 1 yr). Option B: Approve **one** daily Vercel Hobby cron (`/api/cron/daily`) for best-effort keep-alive + expired media cleanup. | Choose Option A (strict no-cron) or Option B (approve 1 daily Vercel cron) + update AC-CORE-8 accordingly. |
| **OQ-02** | **High** | **Job status `failed_stale` missing from SQL constraint:** `DATABASE_SCHEMA.md` CHECK constraint omits `'failed_stale'`, while `ARCHITECTURE.md` §3 and `TESTING.md` (U8, AC-CORE-3) require it. | `DATABASE_SCHEMA`, `ARCHITECTURE`, `TESTING` | Add `'failed_stale'` to the canonical enum, SQL `CHECK`, zod schemas, pydantic models, UI error table, and watchdog tests. (Also consider adding `created_at`/`updated_at` and clarifying auto-resume transitions.) | Confirm canonical state list: `queued, running, succeeded, failed, failed_stale, paused_quota, paused_killswitch, cancelled`. |
| **OQ-03** | **High** | **Over-privileged Sandbox worker credentials:** Passing `SUPABASE_SERVICE_ROLE_KEY` and full-bucket `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` into the Sandbox microVM bypasses RLS and exposes all users' data if the worker or a dependency is compromised. | `ARCHITECTURE` §2, `DEPLOYMENT` §B | Replace full service-role access with least-privilege access: narrow `SECURITY DEFINER` Postgres RPCs (or a restricted DB role) scoped by a short-lived per-job signed token for reading job inputs, writing heartbeats/stages, and recording usage. For R2, generate **per-job presigned PUT/GET URLs** in Next.js instead of handing raw R2 admin keys to the Sandbox. | Approve least-privilege RPC + presigned URL design before Phase 3 (or accept service-role temporarily for Phase 2 POC only, with documented risk). |
| **OQ-04** | **High** | **Job creation & Sandbox cold-start latency vs API timeout:** `POST /api/jobs` creates a Sandbox synchronously before returning `{jobId}`, yet AC-POC-1 expects return in **≤5 s**, and `DEPLOYMENT.md` §C caps API routes at `maxDuration: 60`. Snapshot builds triggered from an API route (`DEPLOYMENT.md` §D) also risk timing out at 60 s. | `ARCHITECTURE` §3, `DEPLOYMENT` §C–D, `TESTING` AC-POC-1 | Measure cold/warm `Sandbox.create` latency in Phase 1. Raise route `maxDuration` appropriately (Hobby allows up to 300 s on Fluid Compute) if needed, and decouple heavy dispatch or snapshot building into an async pattern (e.g., `after()` / detached builder sandbox). | Confirm acceptable `POST /api/jobs` response strategy after Phase 1 timing measurement. |
| **OQ-05** | **Medium** | **Free-tier limits & Gemini-TTS billing conflict:** Live Gemini/Groq/Workers AI limits vary by account/date. **Gemini-TTS preview/current models generally require billing** and have no confirmed free tier. | `AI_PROVIDERS` §3–5, `MASTER_PLAN` D8 | Keep `provider_limits` DB-driven. On setup day, owner checks AI Studio for Gemini text limits and whether any billing-free TTS tier exists; if not, exclude Gemini-TTS from the bake-off immediately. Record verified console limits in `docs/PROVIDER_VERIFICATION.md`. | Confirm bake-off candidates once AI Studio console is checked (likely Piper vs Indic Parler-TTS vs recorded voices). |
| **OQ-06** | **Medium** | **Piper licence discrepancy & Telugu quality unproven:** `AI_PROVIDERS.md` §5 lists Piper engine as MIT, whereas current `piper1-gpl` + `espeak-ng` are **GPL-3.0**. Telugu `padmavathi`/`venkatesh` `MODEL_CARD` dataset licences (likely CC BY 4.0) must be verified directly. | `AI_PROVIDERS` §5, `OPEN_QUESTIONS_AND_REVIEW` | Update licence note to reflect exact pinned Piper package (MIT legacy vs GPL-3.0 current) and inspect raw `MODEL_CARD` files in Phase 1 before running the 6-line listening bake-off. Keep GPL components server-side only. | Approve chosen voice + licence after Phase 1 bake-off listening ratings (≥3.5/5 bar). |
| **OQ-07** | **Medium** | **Telugu subtitle shaping risk:** FFmpeg 7.0.2 includes `libass 0.17.3` + `harfbuzz 3.1.1`, but complex Telugu conjuncts (`క్ష్మ, స్త్రీ, శ్రీ`) must be visually verified on the actual Sandbox snapshot. | `VIDEO_PIPELINE` §6, `TESTING` AC-P1-3 & AC-POC-5 | Pin FFmpeg tarball URL + SHA256 and `Noto Sans Telugu` font file/hash. Keep the Pillow+`raqm` / PNG overlay fallback ready if shaping fails in Phase 1. | Inspect Phase 1 test MP4 on Android Chrome and sign off glyph quality. |
| **OQ-08** | **Medium** | **Vercel Hobby non-commercial restriction:** Verified strictly personal/non-commercial. Any future monetization (ad-supported YouTube channel, paid app, business use) violates Hobby terms. | `MASTER_PLAN` §5, `AI_PROVIDERS` §1 | Keep strictly personal/family non-commercial during MVP. Re-evaluate Vercel Pro (or alternate host) before any public launch or monetization. | Confirm personal, non-commercial use for MVP; no monetization without explicit review. |
| **OQ-09** | **High** | **R2 credit card requirement & no hard billing cap:** Confirmed R2 requires a **credit card on file** to activate and has **no hard $0 spending cap** (overages bill automatically). Fallback `STORAGE_BACKEND=supabase` (1 GB free, no card) is in `DEPLOYMENT.md` §A.4 but omitted from `MASTER_PLAN.md` D5 and `ARCHITECTURE.md` §2. | `MASTER_PLAN` D5, `DEPLOYMENT` §A.4, `ARCHITECTURE` §2 | Option A: Approve attaching a card to Cloudflare for R2 (10 GB free, app enforces 8 GB cap + email alerts + kill switch; accept residual overage risk). Option B: Start MVP with `STORAGE_BACKEND=supabase` (1 GB free, zero card, ~30–100 short MP4s at a time with aggressive cleanup) behind a `StorageBackend` interface so R2 can be plugged in later. | **Explicit owner choice:** R2 (card required, no hard cap) vs Supabase Storage fallback (1 GB, no card). |
| **OQ-10** | **High** | **Vercel Sandbox 15 GB *lifetime* snapshot/drive quota & snapshot lifecycle:** Hobby gives 15 GB lifetime snapshot storage, and persistent sandboxes auto-snapshot on stop. Also snapshots default to 30-day expiry (`expiration: 0` may remove expiry). | `AI_PROVIDERS` §1, `DEPLOYMENT` §C–D, `OPEN_QUESTIONS_AND_REVIEW` | Explicitly pass **`persistent: false`** for every job sandbox. Store active `SANDBOX_SNAPSHOT_ID` in `app_flags` (DB), not only env vars, so rebuild-on-miss works without redeploying Vercel. Test `expiration: 0` on Hobby in Phase 1; delete old snapshots on rebuild. | Approve DB-stored snapshot ID + `persistent: false` + testing `expiration: 0` (no cron needed if supported). |
| **OQ-11** | **Medium** | **Version pinning & SDK API drift:** Current `@vercel/sandbox` (v3–v5) uses `image` rather than legacy `runtime: "python3.13"`. Floating URLs (`latest`) risk silent breakage. | `DEPLOYMENT` §D, `AI_PROVIDERS` §1 | Pin exact versions and SHA256 checksums for: `@vercel/sandbox`, Python base image, FFmpeg 7.0.2 tarball, `Noto Sans Telugu`, Python wheels (`requirements.txt`), and Piper voice files. | Confirm pinning policy before Phase 1 snapshot build. |
| **OQ-12** | **Medium** | **Character art & background asset rights:** Unapproved/unclear assets pose ownership risks. | `VIDEO_PIPELINE` §7, `MASTER_PLAN` D9 | Require owner-approved packs with recorded source/licence metadata before setting `characters.approved = true`. | Provide minimum POC packs (Banti + Thatha: 4 PNGs each) + source/licence note before Phase 2. |
| **NEW-01** | **High** | **Monthly Sandbox CPU budget cannot be represented in `provider_limits`:** Table only has `daily_limit` and `usage_today(provider)`, yet `AI_PROVIDERS.md` §8 and `TESTING.md` AC-CORE-9 track `sandbox` with a **monthly** `cpu_seconds` budget (`16200`). | `DATABASE_SCHEMA`, `AI_PROVIDERS` §8, `TESTING` AC-CORE-9 | Add `period text not null default 'day' check (period in ('day','month'))` and `budget_limit numeric` (or `monthly_limit`) plus `usage_in_period(provider)` helper to `DATABASE_SCHEMA.md` before Phase 3 migration. | Approve schema adjustment before Phase 3. |
| **NEW-02** | **High** | **`profiles.role` privilege-escalation gap:** RLS comment says "self read/update (not role)", which is **not** enforced automatically by row-level policies alone. A user could PATCH `role='admin'` via the browser anon client if not blocked at column/trigger level. | `DATABASE_SCHEMA` | Add a `BEFORE UPDATE` trigger (or column-level `REVOKE UPDATE (role)` / `WITH CHECK` comparing against old role) preventing non-admins from changing `role` or `daily_job_cap`, plus an explicit RLS test in U10. | Approve hardening as part of Phase 3 migration. |
| **NEW-03** | **Low** | **Minor schema & doc inconsistencies:** (a) Missing FKs on `scenes.background_asset_id` and `generation_jobs.output_asset_id`; (b) no `cardinality(character_ids) between 1 and 3` check; (c) `media_assets.kind` omits `timeline` (if stored in R2); (d) `ARCHITECTURE.md` §1 says `web/ (or repo root Next.js)` whereas `DEPLOYMENT.md` §A.2 specifies repo root; (e) `AGENTS.md` references `docs/OPEN_QUESTIONS.md` while the actual file is `docs/OPEN_QUESTIONS_AND_REVIEW.md`. | `DATABASE_SCHEMA`, `ARCHITECTURE`, `DEPLOYMENT`, `AGENTS` | Standardize on **repo root Next.js** (matches Vercel root = repo root), add FK/check constraints in `0001_init.sql`, add `'timeline'` kind or inline in `job_stages.output`, and align doc filename references. | Confirm repo layout = **repo root Next.js** before Phase 0. |
| **NEW-04** | **Medium** | **Free-tier prompt privacy:** Verified Gemini API free tier allows prompts/responses to be used to improve Google products and potentially reviewed by humans. | `AI_PROVIDERS` §3 | Keep prompts strictly fictional story ideas; add a brief UI hint ("Don't include phone numbers, names, or private family info") on `/new`; keep `logging.py` free of full prompts and secrets. | Confirm short privacy hint in UI copy (`UI_UX_SPEC.md`). |
| **NEW-05** | **Medium** | **Stage 1+2 merge & `maxDuration` alignment:** `VIDEO_PIPELINE.md` §1 merges `story` and `script` into one LLM call while keeping two `job_stages` rows; exact state transition needs clarity so resume doesn't double-call the LLM. Also `networkPolicy` allowlist domains need exact enumeration before enabling. | `VIDEO_PIPELINE` §1, `ARCHITECTURE` §5 | Document that stage `story` produces both `story` and `script` outputs and marks both `story` and `script` rows `done` atomically; define explicit `allowedDomains` for the Sandbox worker (`*.supabase.co`, `generativelanguage.googleapis.com`, `api.groq.com`, `api.cloudflare.com`, storage endpoint). | Approve in Phase 2/3 design. |

---

## 6. Cloud-Only Validation Gates & Capacity Reminder

All gates from [OPEN_QUESTIONS_AND_REVIEW.md](OPEN_QUESTIONS_AND_REVIEW.md) §B remain **mandatory**:
1. Cloud execution proof (fixed fixture job runs strictly inside cloud Sandbox).
2. Sandbox proof (pinned snapshot, FFmpeg/font check, test MP4 upload/download, measure cold start, Active CPU s, memory, wall time).
3. Telugu shaping proof (`క్ష్మ, స్త్రీ, శ్రీ` visually inspected in actual downloaded MP4 frame).
4. TTS proof (6-line bake-off across approved candidates; exact model, licence, CPU time, human ratings ≥3.5/5).
5. Quota proof (exhausted ledger pauses job with `paused_quota`; zero non-allowlisted/paid calls).
6. Security proof (no secrets in client bundle/logs; RLS isolation; admin-only routes).
7. Laptop-off proof (complete fixture generation with dev laptop powered off).

**Capacity caveat:** The ~1–3 videos/day and 50–100 videos/month figures in `MASTER_PLAN.md` / `AI_PROVIDERS.md` are **planning hypotheses only**, not guarantees. Actual monthly capacity depends heavily on measured TTS + Pillow compositing + x264 Active-CPU seconds per video in Phase 1/2.

---

## 7. Smallest Safe Phase 0 & Phase 1 Plans (Proposed — NOT Started)

### Phase 0 — Minimal Repo Skeleton & Cloud Deploy
**Goal:** Empty Next.js (TypeScript strict, Tailwind) app deployed from GitHub to Vercel Hobby with `/api/health`, lint/unit-test setup, and zero provider calls or secrets needed beyond optional commit SHA.

**Prerequisites (owner):**
- GitHub repo `telugu-ai-video-studio` created (public recommended per `DEPLOYMENT.md`).
- Vercel Hobby project connected to the repo (root directory = repo root).
- Confirm repo layout decision (**NEW-03**: repo root Next.js).

**Deliverables (smallest slice):**
1. Next.js App Router skeleton at repo root (`app/layout.tsx`, `app/page.tsx` placeholder with Telugu font check note, `app/api/health/route.ts` returning `{ ok: true, commit, env }`).
2. `package.json` with strict TS config, ESLint, and Vitest (no Remotion/Manim/Blender/librosa/three.js/GitHub Actions).
3. `.env.example` (names only, zero secrets, zero `*BILLING*`/`*PAID*` vars) + `.gitignore`.
4. `worker/` skeleton with `pyproject.toml` / pinned `requirements.txt` placeholder and pytest smoke test for the registry guard stub (optional U2 unit check, mocked).
5. `docs/PHASE_REPORT_0.md` + stop for approval.

**Measurable Acceptance Criteria (Phase 0):**
- `AC-P0-1`: Deployed Vercel Hobby HTTPS URL returns HTTP 200 on `/api/health` with JSON `{ ok: true, commit: "<git-sha>" }`.
- `AC-P0-2`: `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` pass locally with 0 errors and 0 live API calls.
- `AC-P0-3`: Client build output contains no secret env names or `SUPABASE_SERVICE_ROLE_KEY`.
- `AC-P0-4`: `.env.example` contains zero `*BILLING*` or `*PAID*` variables; no GitHub Actions workflows exist.

---

### Phase 1 — Cloud Proof (Sandbox + FFmpeg + Telugu Shaping + TTS Bake-Off)
**Goal:** Prove every risky cloud technical assumption **before** building the full app, DB state machine, or UI. Uses a temporary, protected `/admin/poc/smoke` and `/admin/tts-bakeoff` route (no full auth system required yet if gated by an admin token env var, or simple Supabase Auth if owner prefers).

**Prerequisites (owner):**
- Phase 0 approved.
- Decision on **OQ-09** (R2 vs Supabase Storage for test MP4/audio uploads).
- Decision on **OQ-01** / **OQ-10** (cron vs no-cron; test `expiration: 0`).
- Vercel Sandbox enabled + OIDC or `VERCEL_TOKEN`/`VERCEL_TEAM_ID`/`VERCEL_PROJECT_ID` configured.
- AI Studio console checked (to confirm whether Gemini-TTS has a billing-free tier — **OQ-05**).

**Deliverables (smallest slice):**
1. `sandbox/build_snapshot.ts`: creates a pinned Python 3.13 Sandbox (`persistent: false`), installs pinned static FFmpeg 7.0.2 (SHA256 verified), `Noto Sans Telugu`, Python deps (`pillow`, `numpy`, pinned versions), and bake-off TTS candidates (Piper `te_IN` + Indic Parler-TTS if size/RAM fits), snapshots it (testing `expiration: 0`), outputs `snapshotId`.
2. `sandbox/smoke.ts` triggered from `/admin/poc/smoke`: starts a `persistent: false` Sandbox from `snapshotId`, captures `ffmpeg -version`, `ffmpeg -filters | grep ass`, `fc-list | grep -i telugu`, renders a 5 s 720×1280 test MP4 with color bars + Telugu conjuncts (`క్ష్మ, స్త్రీ, శ్రీ`) via ASS, uploads to chosen storage backend, returns signed URL (≤1 h) + measured timings (cold start, Active CPU s, memory, wall time).
3. `/admin/tts-bakeoff`: runs the 6 fixed Telugu test lines (short, long, numbers, English words, question, exclamation) through approved free candidates (`padmavathi`, `venkatesh`, Indic Parler-TTS, and Gemini-TTS *only* if verified billing-free), uploads WAVs, displays playable audio + CPU time per line for end-user rating (1–5 clarity & naturalness).
4. `docs/PROVIDER_VERIFICATION.md` (with real console limits & check dates) + `docs/PHASE_REPORT_1.md` (measured numbers, licence check of exact Piper `MODEL_CARD`s, screenshot of conjunct frame) + stop for approval.

**Measurable Acceptance Criteria (Phase 1 — aligns with `TESTING.md` AC-P1-1..5):**
- `AC-P1-1`: `/admin/poc/smoke` runs inside Vercel Sandbox (laptop off OK) and reports `ffmpeg -version` containing `libass` and `libx264` + verified SHA256.
- `AC-P1-2`: `fc-list` inside Sandbox lists `Noto Sans Telugu`.
- `AC-P1-3`: 5 s 720×1280 MP4 plays from signed URL (≤1 h) on owner's Android phone; conjuncts `క్ష్మ, స్త్రీ, శ్రీ` are visually joined (else Pillow+`raqm`/PNG fallback triggered and re-tested).
- `AC-P1-4`: Report records Sandbox cold-start latency (s), Active CPU seconds, peak memory, wall time, snapshot size (vs 15 GB lifetime Hobby quota), and whether `expiration: 0` succeeded.
- `AC-P1-5`: TTS bake-off produces playable cloud-generated WAVs for ≥2 candidates × 6 lines with exact package/dataset licence verification and CPU time; human rating ≥3.5/5 with zero "wrong" mispronunciations recorded in `docs/DECISIONS.md`. *(If none meets ≥3.5/5: STOP and escalate options to owner.)*

---

## 8. Owner Approvals Needed Before Starting Phase 0

Please reply with your decisions on the following blockers before any code is written or cloud resource is created:

1. **OQ-01 (Cron / Supabase keep-alive):** Strict no-cron (manual resume if paused) **or** approve 1 daily Vercel Hobby cron?
2. **OQ-09 (Storage / Card rule):** Approve attaching a card to Cloudflare for R2 (10 GB free, no hard cap) **or** use `STORAGE_BACKEND=supabase` (1 GB free, zero card) for MVP?
3. **OQ-02 (Job statuses):** Confirm adding `failed_stale` to the canonical DB CHECK constraint.
4. **OQ-03 (Worker security):** Confirm least-privilege RPC + presigned URL design for Phase 3 (and whether temporary service-role is acceptable strictly for Phase 2 POC).
5. **NEW-01 / NEW-02 (Schema hardening):** Approve monthly `sandbox` budget support and `profiles.role` escalation protection for Phase 3 migration.
6. **NEW-03 (Repo layout):** Confirm Next.js at **repo root** (not `web/` subdirectory).
7. **Phase 0 go-ahead:** Explicitly approve starting **Phase 0** once GitHub repo and Vercel Hobby project are ready.

*Waiting for owner approval. No files other than this review document have been created or modified.*
