# PHASE_REPORT_7_AGENT_A.md — Phase 7 Backend E2E Wiring (Agent A)

- **Date:** `2026-12-25`
- **Scope:** Strictly **Agent A** paths (`supabase/migrations/*`, `lib/{storage,script-runner}.ts`, `sandbox/dispatch_job.ts`, `worker/poc_render.py`, `app/api/jobs/**`, `next.config.ts`, `tests/agent-a-wiring.test.ts`, `docs/`).
- **Zero overlap with Agent B (Claude Code):** Untouched `app/(login|new|library|jobs|admin)/**`, `components/**`, `messages/*.json`, `public/**`, `tests/ui-*.test.ts`.

---

## 1. What Was Wired

1. **`supabase/migrations/0003_worker_finish_job.sql`:**
   - Added `worker_finish_job()` (inserts `media_assets` row, marks `upload` stage `done`, sets `generation_jobs.status = 'succeeded'` + `output_asset_id` + `cpu_seconds_est`, revokes single-use `worker_token`).
   - Added `worker_fail_job()` (records admin-only `error_detail` + bilingual user message, sets `failed` / `paused_killswitch` / `paused_quota`, revokes `worker_token`).
   - Granted `EXECUTE` strictly on token-verified `worker_*` RPCs to `anon` and `service_role` (zero direct table access for `anon` or Sandbox!).
2. **`lib/storage.ts`:** added `createSignedUploadUrl()` (`upsert: true`) for per-job direct uploads from the Sandbox without exposing admin keys (`OQ-03`).
3. **`lib/script-runner.ts`:** runs Gemini free tier (primary) → Groq free tier (secondary on 429) strictly server-side through `guardedCall()`. **LLM API keys never enter the Sandbox microVM.**
4. **`worker/poc_render.py`:** added optional `--packs-dir <dir>` to load owner-approved transparent PNG sprites (`{slug}/{expression}_{mouth}.png`), falling back cleanly to `neutral_{mouth}.png` or built-in placeholder art.
5. **`sandbox/dispatch_job.ts`:** downloads approved character PNGs via short-lived signed GET URLs, runs `worker_check_killswitch` before rendering & before upload, sends 10 s `worker_heartbeat`s, uploads final MP4 via signed PUT URL, calls `worker_record_usage` + `worker_finish_job` (or `worker_fail_job` on error).
6. **`app/api/jobs/route.ts` & `app/api/jobs/[id]/resume/route.ts`:**
   - `GET /api/jobs` now returns `title_te` + `keep` per job for Agent B's Library UI.
   - `POST /api/jobs` runs safety/sanitization → gates → `generateGuardedScript()` → marks `story`/`script` `done` → issues `worker_token` + signed upload/character URLs → dispatches detached Sandbox worker (`status: "running"`).
   - `POST /api/jobs/[id]/resume` reuses saved `stories.script` (never double-spends LLM quota), rotates `worker_token`, and re-dispatches cleanly.
7. **`next.config.ts`:** added `outputFileTracingIncludes` for `/api/jobs` and `/api/jobs/[id]/resume` so Vercel always bundles `worker/poc_render.py`.

---

## 2. Owner Steps to Enable Live Phase 7 Runs
1. Run `0002_phase3_core.sql` **then** `0003_worker_finish_job.sql` in Supabase SQL Editor.
2. Add at least one free-tier LLM key in Vercel Production env vars (`GEMINI_API_KEY` from a billing-free AI Studio project, and/or `GROQ_API_KEY`).
3. Enable Email / Google auth in Supabase → sign in at `/login` → promote admin profile → approve character packs at `/admin/characters`.

---

## 3. Local Verification Results (`2026-12-25`)

| Check | Command | Result | Details |
|---|---|---|---|
| Type check | `npm run typecheck` | **PASS** | `tsc --noEmit` exited `0` (strict mode) |
| Lint | `npm run lint` | **PASS** | `eslint .` exited `0` (0 errors, 0 warnings) |
| Unit tests | `npm test` | **PASS** | `18` test files, **`69/69` tests passed** (zero live quota) |
| Production build | `npm run build` | **PASS** | `12/12` static pages, `19` API routes `166 B` |
| Client secret scan | `Select-String .next\static\**\*.js` | **PASS** | `0` matches for secrets |

### Handoff to Agent B (Claude Code)
- `GET /api/jobs` now includes `title_te` and `keep` on every job item.
- Zero overlap: Agent B's scope (`app/(login|new|library|jobs|admin)/**`, `components/**`, `messages/*.json`, `public/**`, `tests/ui-*.test.ts`) was untouched.
- **STOPPED cleanly** waiting for Agent B's slice and owner's live Phase 7 acceptance run.
