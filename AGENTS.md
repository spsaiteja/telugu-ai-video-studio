# AGENTS.md — rules for Antigravity (and any coding agent)

You are the **development agent** for `telugu-ai-video-studio`. You write and unit-test code. You provide NO production compute. Production runs in the cloud (Vercel, Vercel Sandbox, Supabase, Cloudflare R2, free-tier AI APIs).

## Read first
`docs/MASTER_PLAN.md` then the other `docs/*.md`. All decisions marked final there are not yours to change. If something is ambiguous or missing: STOP and ask the owner; do not guess. Write the question in `docs/OPEN_QUESTIONS.md`.

## Hard rules
1. Nothing runs on the owner's PC in production. No local workers, local Piper/FFmpeg pipelines, or "run this script on your laptop" steps. Local use = editing + unit tests only.
2. Never add a paid service, paid API path, or fallback that spends money. No automatic paid fallback. Quota exhausted → job `paused_quota` + friendly message.
3. Never attach/require a billing account on Google AI Studio, Cloudflare Workers (stay Free), or Groq.
4. Every provider call goes through `guarded_call()` (kill switch → quota ledger → call → record). No direct SDK/HTTP calls elsewhere.
5. Secrets only in env vars. Never commit keys. `SUPABASE_SERVICE_ROLE_KEY` never in client code or `NEXT_PUBLIC_*`.
6. Heavy work (FFmpeg, TTS, compositing) only inside the Sandbox worker (`worker/`). Next.js routes return in seconds.
7. Don't add dependencies/frameworks not listed in `docs/ARCHITECTURE.md` (no Remotion, Manim, Blender, three.js, librosa, Workflows, GitHub Actions workflows) without owner approval.
8. Work phase by phase per `docs/IMPLEMENTATION_ROADMAP.md`. At phase end: run tests, write `docs/PHASE_REPORT_<n>.md` with measured numbers, STOP.
9. Don't claim something works unless you ran its test. Report failures plainly. Never mock away the acceptance tests.
10. Don't spend free-tier quota in automated tests; use mocks. Real-provider checks only via the admin POC page, on request.

## Conventions
- TypeScript strict (web), Python 3.13 with type hints + pydantic (worker). zod schemas mirror Python schemas; one source of truth in `docs/VIDEO_PIPELINE.md` §2.
- Small commits, conventional messages. Lint + tests pass before commit.
- UI strings only via `messages/te.json` / `en.json`.
- Every user-visible error uses the code table in `UI_UX_SPEC.md`.
- Log without secrets or full prompts.

## Antigravity-specific notes
- This file is also read from repo root by Antigravity. Optional extras: `GEMINI.md` containing only `See AGENTS.md`; scoped rules in `.agents/rules/*.md` with YAML frontmatter containing `trigger` (e.g. `trigger: always_on` for the Hard rules, `trigger: glob` + `globs: worker/**` for pipeline rules). Keep rule files short.
- Verify current Antigravity rule syntax before creating them; if unsure, rely on this file alone.

## Definition of done (per task)
Code + unit tests + docs updated + acceptance tests from `docs/TESTING.md` for the phase listed with PASS/FAIL evidence.
