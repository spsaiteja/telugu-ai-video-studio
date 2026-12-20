# DEPLOYMENT.md

## A. Owner setup (manual; do in this order)

1. **GitHub**: create repo `telugu-ai-video-studio` (public recommended: free, no Actions billing questions; keep secrets out). Separate from "AI Agent Hub". Antigravity pushes code to it.
2. **Vercel**: Add New Project → import the repo → framework Next.js → root = repo root. Every push to `main` auto-deploys. Hobby plan (personal, non-commercial). Enable the Sandbox feature if it needs opt-in (check Vercel dashboard → Sandboxes). Create an access token or use the project's OIDC token (see Vercel Sandbox auth docs): env `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID` (if using access-token auth).
3. **Supabase**: new project (Free). Run `supabase/migrations/*.sql` (SQL editor or CLI). Auth → enable email magic link (and Google if wanted); set Site URL to the Vercel domain; add redirect URLs. Create your admin user then `update profiles set role='admin' where id=...`.
4. **Cloudflare**: account on **Free** plan. R2 → create bucket `telugu-studio-media` (private). Create R2 API token (Object Read & Write on that bucket). Workers AI: create API token with "Workers AI" permission. Do NOT add a payment plan or Workers Paid. (R2 may require a payment method on file to activate even for free allowance — if so, this is a conscious owner decision; otherwise use Supabase Storage 1 GB as fallback: `STORAGE_BACKEND=supabase`.) *Flag: UNVERIFIED whether R2 activation needs a card today — check before relying on it.*
5. **Google AI Studio**: create the API key inside a project that has **no billing account linked**. Check the shown limits and copy them into `provider_limits`.
6. **Groq (optional)**: free key, no card.
7. **Vercel env vars** (Project → Settings → Environment Variables; Production + Preview): see §B.
8. After first deploy, open `/admin/poc/smoke`.

## B. Environment variables (exact names)

| Name | Where | Secret? | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel | no | Supabase URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Vercel | no (public) | browser client |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel (server) + Sandbox env | **yes** | server/worker DB writes; never `NEXT_PUBLIC` |
| `SUPABASE_URL` | Sandbox env | no | worker |
| `R2_ACCOUNT_ID` | Vercel + Sandbox | no | |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | Vercel + Sandbox | **yes** | S3-compatible access |
| `R2_BUCKET` | Vercel + Sandbox | no | `telugu-studio-media` |
| `R2_ENDPOINT` | Vercel + Sandbox | no | `https://<account>.r2.cloudflarestorage.com` |
| `CF_ACCOUNT_ID` | Sandbox | no | Workers AI |
| `CF_WORKERS_AI_TOKEN` | Sandbox | **yes** | Workers AI REST |
| `WORKERS_AI_IMAGE_MODEL` | Sandbox | no | `@cf/black-forest-labs/flux-2-klein-4b` (verify id in Cloudflare catalog) |
| `GEMINI_API_KEY` | Sandbox | **yes** | billing-free key |
| `GEMINI_MODEL` | Sandbox | no | Flash-class model id from AI Studio |
| `GROQ_API_KEY` | Sandbox | **yes** (optional) | secondary LLM |
| `GROQ_MODEL` | Sandbox | no | |
| `TTS_PROVIDER` | Sandbox | no | `piper` \| `parler` \| `gemini` (set after bake-off) |
| `PIPER_VOICE_TE` | Sandbox | no | voice file name |
| `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID` | Vercel | **yes** | Sandbox API (if not using OIDC) |
| `SANDBOX_SNAPSHOT_ID` | Vercel | no | from build_snapshot |
| `SANDBOX_VCPUS` | Vercel | no | default 2 |
| `SANDBOX_TIMEOUT_MIN` | Vercel | no | default 40 (Hobby max 45) |
| `WORKER_BACKEND` | Vercel | no | `sandbox` (later `gpu`) |
| `APP_BASE_URL` | Vercel | no | |
| `CRON_SECRET` | Vercel | **yes** | protects cron route |
| `STORAGE_BACKEND` | Vercel + Sandbox | no | `r2` (default) |

Rules: no variable containing BILLING/PAID. `.env.example` lists names with empty values. `.env*` in `.gitignore`. Sandbox gets only the env it needs, passed at `Sandbox.create`.

## C. Vercel config (`vercel.json`)
```json
{ "crons": [ { "path": "/api/cron/daily", "schedule": "0 2 * * *" } ],
  "functions": { "app/api/**": { "maxDuration": 60 } } }
```
Hobby: one cron/day, runs anywhere inside the hour. `/api/cron/daily`: Supabase keep-alive, rebuild-or-touch snapshot (use it so the 30-day expiry resets), cleanup expired media, reset checks. Validate `Authorization: Bearer $CRON_SECRET`.

## D. Snapshot build
`npm run sandbox:snapshot` (runs `sandbox/build_snapshot.ts` — executed from a protected admin button/route in the cloud, not locally, when possible). Steps inside a fresh sandbox: install static FFmpeg (johnvansickle build, verify sha256 from the site), Python deps (`pillow numpy requests boto3 pydantic supabase`), Piper + chosen voice(s) (verify voice licence first), Noto Sans Telugu, then `sandbox.snapshot()`; store id. Pin versions in `worker/requirements.txt`. Fonts and assets also in repo.

## E. Release flow
Feature branch → PR to `main` → Vercel preview URL → owner approves → merge → production. Commit messages must end with the attribution lines the owner's tooling requires.

## F. Rollback
Vercel → Deployments → Promote previous. DB migrations are additive; keep `down` notes.

## G. Monitoring
Admin page + Vercel logs. Alert owner (email via Supabase function or manually) when any provider reaches 80% of daily limit or CPU budget 80% monthly (UI banner suffices for MVP).
