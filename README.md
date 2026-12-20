# Telugu AI Video Studio

Cloud-only, mobile-first Telugu motion-comic video studio (Next.js App Router, TypeScript strict, Tailwind CSS).

> **Status (2026-12-20):** **Phase 0 foundation implemented** (waiting for GitHub repo creation, deployment connection, and owner approval before Phase 1). See [docs/DECISIONS.md](docs/DECISIONS.md) and [docs/PHASE_REPORT_0.md](docs/PHASE_REPORT_0.md).

## Start here
1. [AGENTS.md](AGENTS.md) — mandatory agent rules.
2. [docs/DECISIONS.md](docs/DECISIONS.md) — owner decisions & hosting compliance notes.
3. [docs/MASTER_PLAN.md](docs/MASTER_PLAN.md) — product vision and decisions.
4. [docs/ANTIGRAVITY_ARCHITECTURE_REVIEW.md](docs/ANTIGRAVITY_ARCHITECTURE_REVIEW.md) — architecture & free-tier verification review.
5. [docs/PHASE_REPORT_0.md](docs/PHASE_REPORT_0.md) — Phase 0 results and remaining blockers.

## Local development (editing & unit tests only)
```bash
npm install
npm run lint
npm run typecheck
npm test
npm run build
```
No production rendering, TTS, FFmpeg, or AI inference runs on the owner's laptop.

## Phase 0 boundaries
- `STORAGE_BACKEND=supabase` (default; no Cloudflare R2, no credit card).
- `WORKER_BACKEND=sandbox` (non-persistent; snapshot ID stored in DB in later phases).
- No cron jobs or `CRON_SECRET`.
- No paid APIs, no automatic paid fallbacks, and zero secrets committed.
- **Monetisation note:** Vercel Hobby prohibits commercial/monetised workflows. Choose a compliant hosting/worker option (see [docs/DECISIONS.md](docs/DECISIONS.md)) before monetised YouTube production.
