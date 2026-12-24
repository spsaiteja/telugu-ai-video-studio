# PHASE_REPORT_6.md — Phase 6 Hardening & Worker Dispatch Report

- **Date:** `2026-12-25`
- **Status:** Phase 6 **hardening, safety guards, secret-redacting logger, manual cleanup API (no cron), least-privilege detached Sandbox worker dispatcher, admin control center, and unit tests complete**.

---

## 1. Deliverables Implemented

- **Content Safety & Prompt-Injection Guards (`AC-HARD-6`, `AC-HARD-7`):**
  - [lib/safety.ts](../lib/safety.ts) — `checkIdeaSafety()` rejects unsafe/harmful ideas politely in Telugu + English **before** calling any LLM or Sandbox; `sanitizeStoryIdea()` strips control chars and prompt-injection markers while preserving Telugu text. Wired into `POST /api/jobs`.
- **Safe Logging (`AC-HARD-5`):**
  - [lib/safe-log.ts](../lib/safe-log.ts) — redacts bearer tokens, secret keys, API key prefixes (`AIza...`, `gsk_...`, `hf_...`, `wrk_...`, JWTs), and omits full user prompts (`idea`, `prompt`, `text_te`, `script`).
- **Storage Cleanup & Degraded Backgrounds (`AC-HARD-2`, `AC-HARD-4`):**
  - [lib/cleanup.ts](../lib/cleanup.ts) — preserves `keep = true` videos & `character_pack` assets; selects expired non-kept videos (>60 days) and intermediates of finished jobs; deterministic preset background mapper for image-quota fallback.
  - [app/api/admin/cleanup/route.ts](../app/api/admin/cleanup/route.ts) — manual admin-only cleanup (**no cron**, per `OQ-01`).
- **Least-Privilege Detached Worker Dispatcher (`OQ-03`, `OQ-10`, `AC-HARD-1`):**
  - [sandbox/dispatch_job.ts](../sandbox/dispatch_job.ts) — auto-rebuilds snapshot on miss (`resolveOrRebuildSnapshotId()`), enforces `persistent: false`, `networkPolicy: { allow: [supabaseHost] }`, passes **only** short-lived per-job `worker_token` + single-file signed PUT URL (zero `SUPABASE_SERVICE_ROLE_KEY`, zero `GEMINI_API_KEY`, zero `GROQ_API_KEY`, zero `VERCEL_TOKEN` inside Sandbox!). Launches detached Python wrapper with 10 s heartbeat thread + kill switch check before rendering.
- **Admin Control Center:**
  - [app/admin/page.tsx](../app/admin/page.tsx) — kill switch toggle (with reason & confirm), storage used vs `800 MB` cap, monthly Sandbox CPU used vs `16,200 s` budget, manual Cleanup button, and quick links to all studio tools.

---

## 2. Acceptance Criteria (`AC-HARD-1..8`)
- `AC-HARD-1` (Snapshot missing → auto-rebuild): **IMPLEMENTED** (`resolveOrRebuildSnapshotId()`).
- `AC-HARD-2` (Image quota out → degraded preset backgrounds): **PASS** (unit-tested in `tests/hardening.test.ts`).
- `AC-HARD-3` (Invalid LLM JSON → retried ≤2 then clean failure): **PASS** (unit-tested in `tests/gemini-script.test.ts`).
- `AC-HARD-4` (Cleanup deletes intermediates & expired non-kept media): **PASS** (unit-tested + `/api/admin/cleanup`).
- `AC-HARD-5` (No secrets or full prompts in logs): **PASS** (unit-tested + `.next/static` scan = `0`).
- `AC-HARD-6` (Prompt-injection neutralized): **PASS** (unit-tested in `tests/hardening.test.ts`).
- `AC-HARD-7` (Unsafe idea refused politely): **PASS** (unit-tested in `tests/hardening.test.ts`).
- `AC-HARD-8` (`npm audit` check): recorded below.

---

## 3. Local Verification Results (`2026-12-25`)

| Check | Command | Result | Details |
|---|---|---|---|
| Type check | `npm run typecheck` | **PASS** | `tsc --noEmit` exited `0` (strict mode) |
| Lint | `npm run lint` | **PASS** | `eslint .` exited `0` (0 errors, 0 warnings) |
| Unit tests | `npm test` | **PASS** | `17` test files, **`65/65` tests passed** (zero live quota) |
| Production build | `npm run build` | **PASS** | `12/12` static pages, `/admin` `108 kB`, `19` API routes `166 B` |
| Client secret scan | `Select-String .next\static\**\*.js` | **PASS** | `0` matches for secrets |
| `npm audit --omit=dev` | `npm audit --omit=dev` | **WARN** | `2` advisories (`postcss <=8.5.22` bundled inside `next@15.5.31`, 1 moderate / 1 high; fixed in major `next@16.5.3` — plan upgrade alongside Node 22 LTS before public/monetised launch) |

---

**STOPPED after Phase 6.** Ready for **Phase 7 (End-User Acceptance: wife generates 5 videos unaided, collects feedback, fixes polish items)** — remember to also decide on a commercially compliant host/worker before monetised YouTube production ([docs/DECISIONS.md](DECISIONS.md)).
