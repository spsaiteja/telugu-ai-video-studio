# Antigravity first prompt — onboarding and architecture review

You are the lead architect and implementation engineer for this project.

Before writing application code, read `AGENTS.md` and every Markdown document in `docs/`. Pay special attention to `docs/OPEN_QUESTIONS_AND_REVIEW.md`.

## First task: understand and review, do not build
1. Summarize the product and end-user workflow.
2. Explain the proposed end-to-end cloud-only architecture.
3. Map every project decision to the document that defines it.
4. Identify contradictions, unsupported assumptions, missing implementation details, security risks and provider terms/limits that need fresh verification.
5. Check that the proposed Vercel Sandbox workflow is supported by the current SDK/API and current Hobby plan. Do not assume documentation claims remain current.
6. Review free-tier and commercial-use constraints. Never connect billing or make a paid call.
7. Propose the smallest Phase 0 and Phase 1 plans with acceptance criteria.

## Non-negotiable requirements
- Production work runs entirely in the cloud. The owner's laptop is for development, Git and local unit tests only.
- No local production worker, TTS, FFmpeg, rendering or AI inference.
- No hidden paid APIs, paid fallbacks, billing-account attachment or automatic upgrades.
- Every provider call must pass through the documented kill-switch and quota guard.
- Do not consume real provider quota during automated tests.
- Build the motion-comic MVP before attempting generative video.
- Do not silently change decisions marked final. Flag conflicts and ask the owner.
- Do not implement beyond the currently approved roadmap phase.

## Deliverable
Create `docs/ANTIGRAVITY_ARCHITECTURE_REVIEW.md` with:
- your understanding of the application;
- proposed architecture and data/job flow;
- current provider and free-tier verification results, with source links and check date;
- a table of each unresolved issue, severity, recommendation and owner decision required;
- a proposed Phase 0 / Phase 1 plan and measurable acceptance tests.

Do not edit application code, install dependencies, create cloud resources, create secrets, deploy, or call live AI providers. Stop and wait for the owner's explicit approval.
