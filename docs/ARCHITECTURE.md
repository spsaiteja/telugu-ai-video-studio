# ARCHITECTURE.md

## 1. Repository layout (final)

```
telugu-ai-video-studio/
├─ AGENTS.md                      # concise agent rules (root)
├─ GEMINI.md                      # optional Antigravity-only pointer to AGENTS.md
├─ .agents/rules/*.md             # optional scoped rules (see AGENTS.md)
├─ docs/                          # MASTER_PLAN, ARCHITECTURE, ... (this spec)
├─ web/ (or repo root Next.js)    # Next.js app (Vercel root directory = repo root)
│  ├─ app/                        # routes + pages
│  │  ├─ (auth)/login
│  │  ├─ (app)/new  (idea + characters + Generate)
│  │  ├─ (app)/jobs/[id]          # progress + result
│  │  ├─ (app)/library            # past videos
│  │  ├─ (admin)/admin            # kill switch, usage, characters
│  │  └─ api/
│  │     ├─ jobs/route.ts         # POST create job
│  │     ├─ jobs/[id]/route.ts    # GET status (runs lazy watchdog)
│  │     ├─ jobs/[id]/resume      # POST resume
│  │     ├─ jobs/[id]/cancel
│  │     ├─ media/sign            # GET signed URL
│  │     ├─ admin/kill-switch
│  │     └─ health
│  ├─ lib/ (supabase, r2, sandbox, quota, killswitch, schemas)
├─ worker/                        # Python, runs ONLY inside Sandbox
│  ├─ main.py                     # entry: python -m worker.main --job <id>
│  ├─ stages/{story,script,backgrounds,tts,timing,compose,mux,upload}.py
│  ├─ providers/{llm_gemini,llm_groq,img_workersai,tts_piper,tts_parler,tts_gemini}.py
│  ├─ core/{db,r2,quota,killswitch,schemas,logging}.py
│  └─ tests/
├─ sandbox/
│  ├─ build_snapshot.ts           # creates the snapshot (static FFmpeg, Piper, fonts, pip deps)
│  └─ smoke.ts                    # P1 smoke test
├─ assets/characters/<slug>/      # approved packs (also uploaded to R2)
├─ supabase/migrations/*.sql
└─ .env.example
```

## 2. Components and responsibilities

- **Next.js (Vercel)**: UI, auth session, create job rows, start sandbox, status API, signed URLs, admin. Never does heavy compute. Function duration is bounded (300 s Hobby) — routes must return in seconds.
- **Sandbox worker**: the only place FFmpeg/TTS/compositing runs. Receives only `JOB_ID` plus env secrets; reads job from Supabase; writes stage progress; uploads output to R2.
- **Supabase**: source of truth for jobs, usage ledger, kill switch. RLS protects user data; the worker uses the service-role key (only inside the sandbox env, never in browser/NEXT_PUBLIC).
- **R2**: media. Keys `users/{uid}/jobs/{jobId}/...`. Private bucket; signed GET URLs (≤1 h).

## 3. Job lifecycle (state machine)

States: `queued → running → succeeded` | `failed` | `paused_quota` | `paused_killswitch` | `cancelled`.
Stages (ordered): `story, script, backgrounds, tts, timing, compose, mux, upload`.
Each stage record: `pending → running → done | failed`; output reference saved BEFORE marking `done` (idempotent).

Start flow (POST /api/jobs):
1. Auth check. 2. Kill switch check → 503 friendly message if on. 3. Per-user daily cap check. 4. Insert job `queued` + stage rows. 5. `Sandbox.create({source: {type:'snapshot', snapshotId}, timeout: 40min, resources:{vcpus:2}, env})` 6. `runCommand({cmd:'python', args:['-m','worker.main','--job',id], detached:true})` 7. Save `sandbox_id`, return `{jobId}` immediately.
Worker loop: for each non-done stage: check kill switch + quota → run → write output → heartbeat every 10 s (separate thread). On quota error: set `paused_quota`, store `resume_after` (next UTC midnight for Workers AI; provider-specific), write human message, exit 0.
Watchdog (lazy, no cron): GET /api/jobs/[id] and the job list call `reconcile(job)`: if `running` and `heartbeat_at` older than 90 s → mark `failed_stale` and allow Resume (creates a new sandbox, resumes at first non-done stage). Max 2 automatic resumes per job; afterwards manual only.
Optional daily Vercel cron (Hobby allows once/day) for Supabase keep-alive + cleanup of old media.

## 4. Provider interfaces (extensibility)

```ts/py
LlmProvider.generate_json(prompt, schema) -> dict
ImageProvider.generate(prompt, w, h, refs[]) -> bytes
TtsProvider.synthesize(text, voice_id) -> wav bytes
Renderer.render(timeline.json, assets) -> mp4   # today: PillowFfmpegRenderer; later: GpuRenderer
```
Every provider declares: `name, kind, free_tier: bool, daily_limit, unit`. The registry **only** loads providers with `free_tier=true` and `billing_allowed=false`. A provider call goes through `guarded_call()` which (1) checks kill switch, (2) checks ledger vs limit, (3) calls, (4) records usage, (5) maps 429/quota errors to `QuotaExhausted`. There is no code path with a paid key.

## 5. Security
- Secrets: Vercel env (server only) and Sandbox env at creation. Nothing in repo; `.env.example` has names only.
- RLS on all user tables; admin = `profiles.role='admin'`.
- Sandbox network policy: allow only Supabase host, R2 endpoint, Gemini, Groq, Cloudflare API, package hosts if needed at build time (build snapshot with open network, run jobs with allowlist if the SDK supports it).
- Input: max idea length 500 chars; script JSON schema-validated; blocklist/safety check on generated text (family-friendly); no user-supplied URLs fetched.
- Rate limits: ≤3 jobs/user/day (configurable), 1 concurrent job/user.
- Signed URLs short-lived; library lists only own jobs.

## 6. Cost-control
- No billing accounts on free providers. `usage_ledger` per provider/day with configurable limits in `provider_limits`.
- App-level storage cap (default 8 GB of R2's 10 GB): refuse new jobs when exceeded; auto-delete intermediates after job completes; delete videos older than N days (default 60, admin-configurable) except those marked "keep".
- Per-job hard limits: ≤12 provider calls, ≤10 min render wall time, ≤2 retries per stage.
- Admin page shows today's usage per provider and Sandbox CPU estimate; kill switch button.

## 7. Failure handling matrix
| Failure | Behaviour |
|---|---|
| LLM 429/quota | paused_quota with message and resume time; no other provider unless it is also free and already allowlisted (Groq) |
| JSON invalid | retry ≤2 with repair prompt; else failed with message |
| TTS failure | retry once; else failed (no silent skip) |
| Image quota | use cached/preset backgrounds from `assets/backgrounds` (free, local to repo) → job continues; flag `degraded_backgrounds=true` |
| Sandbox create failed/limit | job `paused_quota` ("monthly compute used; resumes next month or upgrade") |
| Heartbeat lost | stale → Resume |
| Kill switch | `paused_killswitch`, sandbox exits at next check |

## 8. Future GPU migration
Add `GpuWorkerProvider` implementing Renderer/ImageProvider/TtsProvider over HTTPS with the same job JSON; select by `WORKER_BACKEND=sandbox|gpu`. Output contract (R2 key layout + `media_assets` rows) is identical.
