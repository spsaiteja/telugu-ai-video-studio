# MASTER_PLAN.md — Telugu AI Video Studio (repo: `telugu-ai-video-studio`)

Status: architecture final (Revision 2, cloud-only). Implementation has NOT started.
Audience: Google Antigravity (development/implementation agent) and the project owner.
Read order for the agent: this file → ARCHITECTURE.md → DATABASE_SCHEMA.md → AI_PROVIDERS.md → VIDEO_PIPELINE.md → UI_UX_SPEC.md → IMPLEMENTATION_ROADMAP.md → TESTING.md → DEPLOYMENT.md. AGENTS.md goes at the repo root.

---------------------------------------------------------------------
## 1. Executive verdict (updated)

Feasible, with honest limits. A cloud-only Telugu motion-comic generator at $0/month is achievable for **personal, low-volume family use** (about 1–3 videos/day). It is NOT "unlimited free rendering": the binding limit is Vercel Sandbox Active-CPU (Hobby: 5 CPU-hours/month). Everything else (storage, DB, LLM) has comfortable headroom at that volume.

What changed from Revision 1:
1. No local anything. Not even the POC. Laptop is only for editing code and running unit tests.
2. GitHub Actions is NOT a production worker (GitHub terms restrict use as serverless compute/unrelated activity). Removed as fallback.
3. Vercel Workflows is NOT used in MVP (a database-backed stage machine is simpler, free, and enough).
4. The Gemini Pro membership gives no free API. The app uses a free-tier AI Studio key from a project with NO billing account.
5. Character consistency comes from fixed, pre-approved character asset packs, not from per-scene AI generation.
6. Cloud-only POC defined (section 6).

### Decisions (final — do not re-decide)

| # | Decision | Choice |
|---|---|---|
| D1 | Web app + API | Next.js (App Router, TypeScript) on Vercel Hobby |
| D2 | Render worker | Vercel Sandbox (Firecracker microVM) started from a prebuilt snapshot, detached command |
| D3 | Orchestration | Own stage machine in Postgres + heartbeat + lazy watchdog. No Vercel Workflows, no cron dependency |
| D4 | DB/Auth | Supabase Free (Postgres + Auth + RLS), keep-alive ping to avoid 1-week pause |
| D5 | Media storage | Cloudflare R2 (private bucket, signed URLs), in-app storage cap |
| D6 | Story LLM | Gemini API free tier (key from billing-free project); Groq free as secondary; both behind a provider interface |
| D7 | Backgrounds | Cloudflare Workers AI FLUX.2 klein 4B on Workers FREE plan only (10k neurons/day) |
| D8 | Telugu TTS | Chosen by a listening bake-off (Phase 1). Candidates: Piper te_IN, Indic Parler-TTS, Gemini API TTS (free-tier only). Default until bake-off: Piper |
| D9 | Characters | Fixed asset packs (transparent PNG + expressions + mouth-open/closed), approved by the end user |
| D10 | Compositing | Python: Pillow frame compositor → FFmpeg pipe; FFmpeg for audio mix + H.264 |
| D11 | Subtitles | ASS via libass/HarfBuzz + Noto Sans Telugu; fallback pre-rendered caption PNGs |
| D12 | Paid fallback | NONE. Quota exhausted → job `paused_quota` with human-readable message |
| D13 | Future GPU | Same stage + provider interfaces; add a `gpu-worker` provider later |

### Non-negotiable rules
- Nothing runs on the owner's PC in production.
- Never silently switch to a paid API. No automatic paid fallback. No paid code path exists.
- No billing account attached to any free-tier provider (Google AI Studio project, Cloudflare Workers stays on Free plan, Groq no card).
- Global kill switch (DB flag `kill_switch`, checked before every provider call and sandbox start).
- Antigravity is a development agent only; it provides no production compute.
- Do not implement beyond the current roadmap phase.

---------------------------------------------------------------------
## 2. Product summary

End user: a non-technical Telugu-speaking family content creator using an Android phone.
Flow: open site → sign in → type idea (Telugu or English) → pick characters → tap Generate → watch progress → watch/download/share MP4.
Output: 15–30 s, 9:16, 720×1280, H.264/AAC MP4, 24 fps, Telugu dialogue audio + Telugu burned-in subtitles.
Recurring characters: Banti, Chitti, Grandfather (Thatha), Grandmother (Ammamma).
Style: motion comic (still illustrated characters with simple motion: slide-in, bob, blink, mouth flap, camera push, scene transitions).
Extensible: stages and providers are interfaces so AI video (image-to-video) or a GPU worker can be added later.

---------------------------------------------------------------------
## 3. Architecture diagram (corrected, cloud-only)

```
 Android phone / any browser
        │ HTTPS
        ▼
 ┌─────────────────────────────┐        ┌────────────────────────────┐
 │ Vercel Hobby: Next.js app   │◄──────►│ Supabase Free              │
 │  UI + API routes            │        │  Auth, Postgres (RLS),     │
 │  /api/jobs  /api/jobs/[id]  │        │  jobs, scenes, usage ledger│
 │  /api/cron-less watchdog    │        │  kill_switch               │
 └──────┬──────────────────────┘        └────────────▲───────────────┘
        │ @vercel/sandbox (create from snapshot,     │ stage + heartbeat
        │ detached command, returns immediately)     │ updates (service key
        ▼                                            │ lives only in sandbox env)
 ┌─────────────────────────────────────────────────┐ │
 │ Vercel Sandbox microVM (ephemeral, ≤45 min)     │─┘
 │  worker/ (Python): stages                       │
 │   1 story → 2 script/scenes → 3 backgrounds →   │
 │   4 TTS → 5 timing/lipsync → 6 compose frames → │
 │   7 FFmpeg mux+subs → 8 upload                  │
 │  FFmpeg static, Piper, Noto Sans Telugu in snap │
 └───────┬───────────────┬─────────────┬───────────┘
         ▼               ▼             ▼
   Gemini API        Workers AI      Groq (secondary)
   (free key)        FLUX.2 klein    (free key)
   story/script      backgrounds
         │
         ▼
 Cloudflare R2 (private) ──signed URL──► phone (play / download)
```
Later (not MVP): `gpu-worker` provider behind the same interfaces; Oracle Always Free VM only as a conscious opt-in (needs a card).

---------------------------------------------------------------------
## 4. Tech stack with justification

| Layer | Choice | Why | Rejected alternatives |
|---|---|---|---|
| Frontend | Next.js 15+ App Router, TS, Tailwind | Vercel-native, auto-deploy from GitHub | Plain SPA (needs separate API) |
| Worker runtime | Vercel Sandbox, Python 3.13 + static FFmpeg | Already in same platform, no card, isolated, up to 45 min/session on Hobby | GitHub Actions (terms), HF Spaces (Docker Spaces need paid plan), Cloudflare Containers (Workers Paid $5), Oracle VM (card, ops), Vercel Functions (300 s, no FFmpeg guarantee) |
| Orchestration | Postgres stage machine | Free, debuggable, resumable | Vercel Workflows (event-metered, extra concept), Inngest/Trigger.dev (extra vendors) |
| DB/Auth | Supabase Free | Auth+RLS+Postgres in one | Neon + Auth.js (viable alt, if Supabase pausing hurts) |
| Storage | R2 | 10 GB free, free egress | Supabase Storage (1 GB), Vercel Blob (tight limits) |
| LLM | Gemini free + Groq free | No card; interface-swappable | Paid APIs (forbidden) |
| Images | FLUX.2 klein 4B via Workers AI | Free neurons, backgrounds only | Per-scene character generation (inconsistent) |
| TTS | Bake-off | Telugu quality is the biggest unknown | Meta MMS (CC-BY-NC; non-commercial), Cloud TTS/Vertex (needs billing) |
| Compositor | Pillow + numpy → FFmpeg stdin | Simple, deterministic, low CPU | Remotion (Chromium, heavy), Manim, Blender, three.js |

---------------------------------------------------------------------
## 5. Critical self-challenge (answers to the owner's questions)

- Is Sandbox a good renderer? Adequate for 720×1280, 24 fps, ≤30 s (≈720 frames) 2D compositing. Risks: Active-CPU budget (5 h/month Hobby), FFmpeg not in default image (solved by snapshot; snapshots expire 30 days after last use → rebuild script mandatory), session cap 45 min. Measure CPU per video in Phase 1; plan formula in AI_PROVIDERS.md §8.
- Are Workflows necessary? No. A stage table + heartbeat + resume is enough at this scale.
- Can FFmpeg run reliably? Yes with a static build in a snapshot; POC step P1 proves it before anything else.
- Can Piper do acceptable Telugu? Unknown until listened to. Bake-off is Phase 1 gate; fallbacks: Indic Parler-TTS (heavier on CPU), Gemini API TTS preview if free-tier and Telugu are confirmed, recorded family voices.
- Realistic consistency? Fixed asset packs only. Backgrounds generated with a style reference/prompt prefix.
- Unnecessary infrastructure removed: Workflows, cron, Remotion, Manim, Blender, librosa, three.js/Rapier, GitHub Actions, HF, Cloudflare Containers.
- Multi-user? Supported by RLS and per-user daily caps; the compute ceiling (≈1–3 videos/day total) is shared. If more users: move to Vercel Pro (paid, requires explicit owner decision) or Oracle VM.
- Hobby terms: non-commercial personal use only. If the channel is monetised, upgrade to Pro (owner decision; not automatic).
- Migration to own GPU: implement `Renderer`/`ImageProvider`/`TtsProvider` interfaces; add HTTP GPU worker with the same job contract.

---------------------------------------------------------------------
## 6. Cloud-only POC (replaces any local POC)

Goal: prove the whole chain in cloud with no local execution.
Scope: 1 Telugu comedy story, 2 recurring characters (Banti + Thatha), 3 scenes, character art from the asset pack, Telugu dialogue + subtitles, basic motion/transitions, 720×1280 MP4, stored in R2, download link on a page.
Steps (each has an acceptance test in TESTING.md):
- P0 Repo + Vercel deploy + health page.
- P1 Sandbox: create from snapshot, `ffmpeg -version`, `fc-list | grep -i telugu`, write test MP4, upload to R2, return signed URL.
- P2 Gemini script generation → validated JSON (3 scenes).
- P3 TTS on the 3 lines → WAV; wife listening test.
- P4 Compose + subtitles + mux → MP4.
- P5 Job table + progress UI + download link.
POC exit: acceptance criteria AC-POC-1..8 in TESTING.md pass on the deployed Vercel URL with laptop off.

---------------------------------------------------------------------
## 7. Cost classification

| Class | Services |
|---|---|
| Permanently free | Open-source software (FFmpeg, Pillow, Piper, fonts); GitHub public repo |
| Free tier with quotas | Vercel Hobby (+Sandbox), Supabase Free, Cloudflare R2 free allowance, Workers AI 10k neurons/day, Gemini free key, Groq free |
| Promotional credits | Google AI Pro Cloud credits (need linked billing → DO NOT USE); Oracle trial credit |
| Requires payment method | Oracle Always Free, any GCP billing, Vercel Pro, Workers Paid |
| May incur unexpected charges | R2 beyond free allowance (no hard cap → app enforces cap), Workers Paid plan, any linked Google billing, GitHub private-repo Actions overage |

Details with exact limits and the "verify on date" caveats: AI_PROVIDERS.md.

---------------------------------------------------------------------
## 8. Phases overview (full detail in IMPLEMENTATION_ROADMAP.md)

0 Repo/deploy skeleton → 1 Cloud proof (Sandbox+FFmpeg+TTS bake-off) → 2 Cloud POC video (3 scenes) → 3 Auth, DB, job machine, quota ledger, kill switch → 4 Character packs + asset management → 5 Full 15–30 s pipeline + UI → 6 Hardening (watchdog, retries, cost guards, security) → 7 Wife-acceptance + polish → 8 Optional: richer motion, music/SFX → 9 Optional: GPU/AI-video provider → 10 Optional: scale/monetise (needs paid decisions by owner).

Each phase: Goal, Dependencies, Deliverables, Acceptance criteria, Tests. Antigravity must stop at the end of each phase and report.

---------------------------------------------------------------------
## 9. Repository evaluation (re-verified; licence checks to be re-confirmed at implementation time)

| Repo | Licence (as seen) | Decision |
|---|---|---|
| lemomo-ai/lemo-opuscar | MIT / CC BY 4.0 badges (unconfirmed for original) | Not in MVP; optional style experiment |
| patch-gg/pixelfx | MIT (via derivative; name ambiguous) | Reject (pixel-art game effects) |
| ManimCommunity/manim | MIT | Reject (math animation, heavy) |
| librosa/librosa | ISC | Not needed (numpy RMS enough); optional later |
| Vincentwei1021/video-shotcraft | Unconfirmed | Reject (Remotion promo-video skill) |
| pmndrs/react-three-rapier | MIT | Reject (3D physics) |
| ahujasid/blender-mcp | MIT | Reject (needs live Blender; telemetry) |
Rule: add no dependency not listed in ARCHITECTURE.md without owner approval. Beware impostor forks.

---------------------------------------------------------------------
## 10. Open items Antigravity must resolve by MEASUREMENT (not guess), reporting numbers

1. Sandbox Active-CPU seconds for a 20 s video. 2. Telugu shaping of ASS subtitles in the snapshot. 3. Piper Telugu voice quality. 4. Workers AI neurons for a 720×1280 image (log from responses/dashboard). 5. FLUX.2 klein commercial terms (only matters if monetised). 6. Gemini free-tier limits (shown only in AI Studio; owner reads them and puts them in `provider_limits` config).
