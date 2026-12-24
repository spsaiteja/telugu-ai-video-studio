# Open questions and mandatory review gates

Status: review addendum to the supplied Revision 2 specification. These are not silent architecture changes. Antigravity must resolve them with evidence and request owner approval where a decision is required.

## A. Contradictions / implementation blockers

| ID | Issue | Why it matters | Required action before implementation |
|---|---|---|---|
| OQ-01 | Supabase keep-alive contradiction: `MASTER_PLAN.md` says no cron dependency but `AI_PROVIDERS.md` / `DEPLOYMENT.md` discuss daily keep-warm/cron. | A keep-alive job may conflict with the no-cron architecture and may not guarantee the Free project stays active. | Verify current Supabase inactivity-pause rules. Propose a no-cron approach and a cron-based alternative; ask owner to choose. Do not implement a cron silently. |
| OQ-02 | Job status mismatch: some architecture/tests refer to `failed_stale`, while the database status constraint may not include it. | Runtime state transitions can fail or become unrepresentable. | Reconcile enum, SQL constraints, TypeScript/Python types, watchdog and tests. Add one canonical state table. |
| OQ-03 | Worker credential model: architecture gives the Sandbox worker a Supabase service-role key. | Service-role credentials bypass RLS; compromise has broad database impact. | Design least-privilege worker access (narrow RPCs or restricted DB role if feasible). Document threat model, secret scope and rotation before enabling real jobs. |
| OQ-04 | Job creation and Sandbox startup latency: synchronous Sandbox creation may delay the API response, while tests expect a fast response. | Cold starts can make Generate unreliable. | Verify actual SDK behavior and design an asynchronous dispatch/claim strategy compatible with selected services. Test cold and warm paths. |
| OQ-05 | Free-tier claims and limits are date-sensitive. | Pricing, limits, terms and availability change. | Re-verify official provider docs and actual account consoles on setup day. Record date, region, plan and measured limits in `docs/PROVIDER_VERIFICATION.md`. No billing account or paid fallback. |
| OQ-06 | Piper runtime/model licensing and Telugu voice quality are not proven. | Engine licence, voice-model licence and phonemizer licence are separate; voice quality is subjective. | Verify exact runtime and each selected model's licence; run the planned listening bake-off in cloud without distributing unlicensed weights. |
| OQ-07 | Telugu subtitle shaping depends on the exact FFmpeg/libass/HarfBuzz/font build. | Broken conjuncts make output unusable. | Pin build and font versions; run the specified visual glyph test on the actual Sandbox snapshot. Keep PNG caption fallback. |
| OQ-08 | Vercel Hobby is described as non-commercial/personal-use only. | A monetized channel or commercial studio may violate plan terms. | Confirm current terms before public/commercial launch or monetization. Do not upgrade or incur charges without owner approval. |
| OQ-09 | R2 application storage cap is not a provider-enforced billing cap. | An app bug or unexpected operations may create charges. | Confirm account billing/overage behavior and enforce conservative quotas, alerts and kill switch. If a true no-bill guarantee is required, reconsider storage choice. |
| OQ-10 | Snapshot expiry / keep-warm statements may conflict with the no-cron decision. | A stale snapshot may prevent worker startup. | Verify current Sandbox snapshot lifecycle and implement rebuild-on-miss, with no cron unless approved. |
| OQ-11 | Python/runtime versions and FFmpeg build need pinning. | Reproducibility and snapshot drift. | Pin exact versions and checksums; verify on Sandbox. Do not rely on floating `latest` downloads. |
| OQ-12 | Character art and backgrounds need ownership/licence approval. | User-generated assets may have unclear rights. | Require approved assets and document source/licence; no per-job character regeneration in MVP. |

## B. Mandatory cloud-only validation gates

1. **Cloud execution proof:** trigger a fixed fixture job from the deployed site and confirm all TTS/render/FFmpeg execution occurs inside the cloud Sandbox. Laptop may be powered off.
2. **Sandbox proof:** create from a pinned snapshot, run FFmpeg and font checks, render a small test MP4, and upload/download it. Measure cold-start time, CPU seconds, memory and session duration.
3. **Telugu proof:** render `క్ష్మ, స్త్రీ, శ్రీ` and inspect the actual downloaded MP4 frame; verify shaping and subtitle timing.
4. **TTS proof:** run the same six-line Telugu listening bake-off for candidate voices; record exact model, licence, CPU time and human ratings.
5. **Quota proof:** demonstrate that a depleted quota pauses the job and that no alternate paid provider is called.
6. **Security proof:** confirm secrets never reach browser bundles/logs; test user isolation and admin-only actions.
7. **Laptop-off proof:** after deployment, run a complete fixture generation with the development laptop powered off.

## C. Estimates, not guarantees

The original plan's estimate of roughly 1–3 short videos/day and 50–100 videos/month under a 5 Active-CPU-hour allowance is a planning hypothesis only. Measure real TTS, compositing, encoding, Sandbox startup and storage usage before publishing capacity claims. The estimate depends heavily on the selected TTS engine and current provider limits.

The original $0/month goal is not a guarantee. Free tiers have quotas, inactivity rules, plan terms and changing availability. Do not describe the service as unlimited or guaranteed free.

## D. Owner approval checkpoints

- Approve the resolved architecture and provider verification report.
- Approve Phase 0 resource creation and account connections.
- Approve any use of real provider quota for controlled tests.
- Approve any change involving billing, paid plans, commercial use or a new provider.

## E. Phase 7 Agent A ↔ Agent B Integration Log (`2026-12-25`)

| Item | Status | Notes / Owner Action |
|---|---|---|
| OQ-01, OQ-02, OQ-03, OQ-09, OQ-10, NEW-01, NEW-02, NEW-03 | **Resolved** | Logged in `docs/DECISIONS.md` and enforced in `supabase/migrations/0002_phase3_core.sql` + `0003_worker_finish_job.sql`. |
| `worker_finish_job` & `worker_fail_job` RPCs + `anon` EXECUTE grants | **Done (Agent A)** | Added in `supabase/migrations/0003_worker_finish_job.sql`. Owner must run `0002_phase3_core.sql` then `0003_worker_finish_job.sql` in Supabase SQL Editor. |
| `GET /api/jobs` contract for Library UI | **Done (Agent A)** | Each job item now includes `title_te: string \| null` (from `stories.script.title_te` or `idea`) and `keep: boolean` (from output `media_assets.keep`). |
| `POST /api/jobs` & `POST /api/jobs/[id]/resume` detached dispatch | **Done (Agent A)** | Runs `generateGuardedScript()` server-side via `guardedCall()`, creates single-file signed PUT URL + signed GET URLs for approved character PNGs, launches non-persistent Sandbox worker with `worker_token` only. |
| `worker/poc_render.py --packs-dir` | **Done (Agent A)** | Loads approved transparent PNGs from `/tmp/char_packs/{slug}/{expression}_{mouth}.png`, falling back cleanly to `neutral_{mouth}.png` or built-in placeholder sprites. |
| Final default TTS voice & monetised host decision | **Owner decision open** | Confirm default voice (`piper` v2 vs `indic-parler-tts` w/ measured CPU budget) and compliant host/worker before monetised YouTube publishing (`docs/DECISIONS.md`). |
| `next@15.5.31` bundled `postcss <=8.5.22` advisory | **Open (before public launch)** | Requires major `next@16.5.3` + Node 22 LTS upgrade. |
