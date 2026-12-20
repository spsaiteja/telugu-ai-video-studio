# IMPLEMENTATION_ROADMAP.md

Rules for the agent: finish a phase → run its tests → write `docs/PHASE_REPORT_<n>.md` (what was done, measured numbers, open issues) → STOP and wait for owner approval. Never start a later phase. Never add paid services. Never make a decision listed as final in MASTER_PLAN §1.

Owner prerequisites (manual, done by SP Sai Teja; listed in DEPLOYMENT.md): GitHub repo, Vercel project, Supabase project, Cloudflare account (R2 + Workers AI, free plan), Google AI Studio key from a NO-billing project, optional Groq key, character art.

## Phase 0 — Skeleton & deploy
Goal: empty Next.js app deployed from GitHub to Vercel with env wiring.
Deps: owner prerequisites 1–2.
Deliverables: repo layout, `.env.example`, `/api/health`, README, CI-free (no GitHub Actions needed; run lint/tests via `npm test` locally and in Vercel build).
Acceptance: deployed URL shows health OK with commit SHA.

## Phase 1 — Cloud proof (gates everything)
Goal: prove Sandbox + FFmpeg + fonts + TTS in cloud; run the TTS bake-off.
Deps: P0, Vercel OIDC/token configured.
Deliverables: `sandbox/build_snapshot.ts`, `sandbox/smoke.ts` triggered from `/admin/poc/smoke` button; snapshot id stored in env/DB; report with timings and CPU measures; bake-off page `/admin/tts-bakeoff` with 6 lines × candidates producing playable audio from R2.
Acceptance: AC-P1-1..5 (TESTING.md). Owner/wife score voices; decision recorded.
Risk gates: if FFmpeg+libass fails → use Pillow caption fallback; if no Telugu TTS ≥3.5/5 → stop and report options (recorded voices, Parler, Oracle VM opt-in).

## Phase 2 — Cloud POC video
Goal: 3-scene Banti+Thatha video from fixture then from Gemini.
Deps: P1 passed, characters art (min pack), Supabase tables for jobs.
Deliverables: worker stages 1–8, `/admin/poc` run button, R2 upload, signed download link.
Acceptance: AC-POC-1..8 with laptop off.

## Phase 3 — Platform core
Goal: auth, full schema + RLS, job state machine, quota ledger, kill switch, watchdog, caps.
Acceptance: AC-CORE-1..10.

## Phase 4 — Characters
Goal: pack upload/validation, 4 characters approved, per-character voice settings.
Acceptance: AC-CHAR-1..4.

## Phase 5 — Product UI & full pipeline
Goal: end-user flow per UI_UX_SPEC; 15/20/30 s; 1–6 scenes by length; library.
Acceptance: AC-UI-1..6, AC-E2E-1..4.

## Phase 6 — Hardening
Goal: retries, resume, degraded-backgrounds mode, storage cleanup job, security review, rate limits, snapshot-rebuild-on-miss, error code table.
Acceptance: AC-HARD-1..8.

## Phase 7 — Owner/end-user acceptance
Goal: Kanamma generates 5 videos unaided; feedback list; fixes.
Acceptance: ≥4/5 videos judged "watchable" by her; Telugu text and speech judged correct.

## Phase 8 (optional) — Richer motion, music/SFX, more expressions, scene templates.
## Phase 9 (optional) — `GpuWorkerProvider` / image-to-video provider behind interfaces; needs owner-provided GPU endpoint.
## Phase 10 (optional) — Scale/monetise: requires owner decisions on Vercel Pro, Supabase Pro, licences (FLUX.2, TTS voices), terms. Not automatic.

## Dependency graph
P0 → P1 → P2 → P3 → P4 → P5 → P6 → P7 → (P8 | P9 | P10). P4 art can start in parallel by owner anytime after P0.
