# PHASE_REPORT_3.md — Phase 3 Platform Core Report

- **Date:** `2026-12-22`
- **Status:** Phase 3 **code, full Postgres migration (RLS + RPCs + triggers), guarded provider wrapper, lazy watchdog, authenticated API routes, laughter-stripping fix, and unit tests (`U1`–`U9`) complete**. Pending owner applying `0002_phase3_core.sql` in Supabase SQL Editor and enabling Auth (email magic link / Google) for live `AC-CORE-1..10` verification.

---

## 1. Deliverables Implemented

### Database Migration (`supabase/migrations/0002_phase3_core.sql`)
- Full schema: `profiles`, `characters`, `character_assets`, `stories`, `media_assets`, `generation_jobs`, `job_stages`, `scenes`, `provider_limits`, `provider_usage`, `worker_tokens`, `app_flags`.
- **Owner decisions enforced in SQL:**
  - `OQ-01`: Zero cron dependency; `DB_PAUSED` handled gracefully in app/auth helpers.
  - `OQ-02`: `failed_stale` included in `generation_jobs.status` `CHECK` constraint.
  - `OQ-03`: `worker_tokens` (SHA-256 hash only) + narrow `SECURITY DEFINER` RPCs (`verify_worker_token`, `worker_check_killswitch`, `worker_heartbeat`, `worker_update_stage`, `worker_record_usage`). Zero `SUPABASE_SERVICE_ROLE_KEY` in Sandbox workers.
  - `NEW-01`: `provider_limits` supports `period` (`'day'` | `'month'`) + `usage_in_period()` helper + seeded monthly Sandbox CPU budget (`18,000 s` × `0.9` safety margin = `16,200 s`).
  - `NEW-02`: `trg_prevent_profile_privilege_escalation` trigger + column-level `grant update (display_name)` blocks non-admins from changing `profiles.role` or `profiles.daily_job_cap`.
  - Full RLS enabled on **every** table (`is_admin()` helper, user-scoped select/insert policies, admin-only writes).
  - Seeded 4 characters (`banti`, `chitti`, `thatha`, `ammamma`, `approved = false` until Phase 4) and free-tier `provider_limits` (`gemini`, `groq`, `workersai`, `sandbox`).

### Core Libraries (`lib/`)
- [lib/provider-guard.ts](../lib/provider-guard.ts) — canonical `guardedCall()` (`U1`, `U2`): env guard → free-tier assertion → kill switch → daily/monthly ledger vs margin → call → record usage (even on 429) → `QuotaExhaustedError`.
- [lib/job-machine.ts](../lib/job-machine.ts) — 8-stage initializer, idempotent `getNextPendingStage()` (`U7`), lazy watchdog `reconcileStaleJob()` (>90 s → `failed_stale`, max 2 auto-resumes, `U8`), `dubaiDayStartIso()` (`U9`), and `evaluateJobCreationGates()`.
- [lib/worker-token.ts](../lib/worker-token.ts) — opaque per-job token + SHA-256 hashing + constant-time verification (`OQ-03`).
- [lib/supabase-auth.ts](../lib/supabase-auth.ts) — Bearer JWT verification returning `401` when unauthenticated (`AC-CORE-10`) and `503 DB_PAUSED` when Supabase is inactive.

### Authenticated API Routes (`app/api/`)
- [app/api/jobs/route.ts](../app/api/jobs/route.ts) (`GET` list w/ lazy watchdog, `POST` create w/ all gates + hashed worker token)
- [app/api/jobs/[id]/route.ts](../app/api/jobs/[id]/route.ts) (`GET` status + stages w/ lazy watchdog; strips `error_detail` for non-admins)
- [app/api/jobs/[id]/cancel/route.ts](../app/api/jobs/[id]/cancel/route.ts) (`POST` cancel + immediately revokes worker tokens)
- [app/api/jobs/[id]/resume/route.ts](../app/api/jobs/[id]/resume/route.ts) (`POST` resume from first non-done stage + rotates worker token)
- [app/api/media/sign/route.ts](../app/api/media/sign/route.ts) (`GET` owner-checked ≤1 h signed URL)
- [app/api/admin/kill-switch/route.ts](../app/api/admin/kill-switch/route.ts) (`GET` status, admin-only `POST` toggle)

### TTS Quality Fix (Owner Feedback)
- Stripped literal laughter syllables (`హాహాహా`, `హిహిహి`, `hahaha`) in [lib/tts-normalize.ts](../lib/tts-normalize.ts), [worker/poc_render.py](../worker/poc_render.py), and [worker/fixtures/poc_script.json](../worker/fixtures/poc_script.json), and updated Gemini/Groq script prompts to forbid spelled-out laughter.

---

## 2. Owner Steps to Enable Live Phase 3 DB & Auth
1. Supabase Dashboard → **SQL Editor** → paste and run [0002_phase3_core.sql](../supabase/migrations/0002_phase3_core.sql).
2. Supabase Dashboard → **Authentication → Providers** → enable Email (magic link) and/or Google.
3. Sign in once (in Phase 5 UI or Supabase Auth), then promote your admin user:
   ```sql
   update public.profiles set role = 'admin' where id = '<your-auth-user-uuid>';
   ```

---

## 3. Local Verification Results (`2026-12-22`)

| Check | Command | Result | Details |
|---|---|---|---|
| Type check | `npm run typecheck` | **PASS** | `tsc --noEmit` exited `0` (strict mode) |
| Lint | `npm run lint` | **PASS** | `eslint .` exited `0` (0 errors, 0 warnings) |
| Unit tests | `npm test` | **PASS** | `14` test files, **`52/52` tests passed** (`3.74s`, zero live quota used) |
| Production build | `npm run build` | **PASS** | Compiled in `5.1s`; `7/7` static pages; all `12` API routes `152 B` |
| Client secret scan | `Select-String .next\static\**\*.js` | **PASS** | `0` matches for secrets |

### Acceptance Criteria Note (`AC-CORE-1..10`)
- Unit/static coverage complete (`U1`, `U2`, `U7`, `U8`, `U9`, secret scan, fail-closed `401` on all new routes).
- Live DB verification (`U10` RLS two-user test, `AC-CORE-1..10` on Supabase) runs after owner executes [0002_phase3_core.sql](../supabase/migrations/0002_phase3_core.sql) and enables Supabase Auth.

---

**STOPPED after Phase 3.** Waiting for owner approval before starting **Phase 4 (Character packs + asset management)**.
