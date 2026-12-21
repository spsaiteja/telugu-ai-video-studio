# DECISIONS.md — Owner Decisions Log

Updated: `2026-12-20`
Authoritative decisions overriding or resolving ambiguities from the Revision 2 specification.

---

## 1. Architecture Decisions Approved (2026-12-20)

| ID | Decision | Chosen Option | Implementation Impact |
|---|---|---|---|
| **OQ-01** | Supabase keep-alive / cron | **Option A — No cron dependency.** | Do not configure Vercel Cron or `CRON_SECRET`. Handle Supabase 7-day inactivity pause gracefully in UI/API with `DB_PAUSED` bilingual message and admin manual dashboard Resume. |
| **OQ-09** | Media storage backend | **Option B — Supabase Storage for MVP.** | Default `STORAGE_BACKEND=supabase`. Do **not** configure Cloudflare R2 or require a credit card. Keep storage behind a replaceable interface so R2 or another S3 backend can be added later only with explicit owner approval. |
| **OQ-02** | Canonical job statuses | **Add `failed_stale`.** | Canonical list in `lib/job-states.ts`, future Postgres `CHECK` constraint, and Python `pydantic` schemas: `queued`, `running`, `succeeded`, `failed`, `failed_stale`, `paused_quota`, `paused_killswitch`, `cancelled`. |
| **OQ-03** | Worker credential model | **Least-privilege RPC + presigned URLs.** | Do **not** expose `SUPABASE_SERVICE_ROLE_KEY` to Sandbox workers. In Phase 3, Next.js issues short-lived per-job signed tokens for narrow `SECURITY DEFINER` RPCs and presigned upload/download URLs. |
| **NEW-01** | Monthly Sandbox CPU budget | **Supported in schema & guard.** | `provider_limits` will support `period` (`day` \| `month`) and monthly CPU budget tracking (`sandbox` / `cpu_seconds`), enforced before Sandbox launch. |
| **NEW-02** | `profiles` privilege protection | **Enforced in Postgres.** | Phase 3 migration will include a `BEFORE UPDATE` trigger (and/or column-level grants) blocking non-admin users from modifying `profiles.role` or `profiles.daily_job_cap`. |
| **NEW-03** | Repository layout | **Next.js at repository root.** | All Next.js files (`app/`, `components/`, `lib/`, `messages/`, `package.json`) live at repo root. No `web/` subdirectory. |
| **OQ-10** | Vercel Sandbox persistence & snapshot ID | **Non-persistent Sandboxes + DB snapshot ID.** | Always pass `persistent: false` when creating Vercel Sandboxes to protect the 15 GB lifetime Hobby snapshot quota. Store active snapshot ID in database `app_flags` rather than requiring env var redeploys. **Verified `2026-12-22`:** `expiration: 0` (`No expiration`) works on Hobby; active snapshot `snap_e00144b7f7075c10ed2f1064e16b` (`526 MB`). |
| **D8 / OQ-06** | Telugu TTS choice (Phase 1 bake-off) | **Piper `te_IN` (`padmavathi` + `venkatesh`, medium) with pure-Telugu TTS input normalization.** | Passed Phase 1 gate on `2026-12-22` after `normalizeTeluguForTts()`: **`piper_padmavathi`: `3.67/5`**, **`piper_venkatesh`: `4.0/5`** (both zero wrong pronunciations). Raw `MODEL_CARD`s verified: trained on `ai4bharat/indicvoices_r` under **`CC-BY-4.0`** (add attribution line in YouTube video descriptions). Engine/phonemizer (`piper1-gpl` + `espeak-ng`) are **GPL-3.0** (server-side only). **Rule for Phase 2+:** LLM scripts must emit pure Telugu script (no Latin words or bare digits) and run `normalize_for_tts()` as a safety net. |
| **OQ-07** | Telugu subtitle shaping | **`libass` + `HarfBuzz` + `Noto Sans Telugu` inside FFmpeg 7.0.2 static.** | Verified `2026-12-22` (`AC-P1-3`): 5 s 720×1280 MP4 played cleanly with properly shaped Telugu conjuncts (`క్ష్మ, స్త్రీ, శ్రీ`). |

---

## 2. Product, Monetisation & Hosting Compliance

### Product scope
- Private content creation tool exclusively for the owner's wife initially.
- **Not** sold as a subscription or offered as a commercial SaaS.
- Generated videos **may be published and monetised on YouTube and other platforms**.
- Hosting, storage, and worker runtime must remain **replaceable** behind clean config/interfaces (`STORAGE_BACKEND`, `WORKER_BACKEND`).
- Zero mandatory paid APIs, zero automatic paid fallbacks, zero unexpected billing, zero production processing on the owner's laptop.

### Verified Hosting Terms Check (2026-12-20)
- **Vercel Hobby:** Terms of Service explicitly restrict Hobby to *"personal or non-commercial use."* Using Vercel Hobby to operate a workflow whose output is **monetised on YouTube** (financial gain from ad revenue/sponsorships) **violates Hobby terms**.
  - **Rule:** Vercel Hobby may only be evaluated for **non-monetised personal/technical testing** (e.g., Phase 0/1 proof). It must **not** be assumed compliant for monetised production workflows.
- **Compliant hosting options to choose before monetised production:**
  1. **Netlify Free** *(Web app hosting, $0, no card):* Explicitly permits commercial projects on Free; pauses on limit rather than billing. (Note: does not include a Firecracker Sandbox worker.)
  2. **Cloudflare Pages + Workers Free** *(Web app hosting, $0):* Explicitly permits commercial use on Free; strict 10 ms CPU/request limit on Workers Free may constrain SSR routes.
  3. **Render Free** *(Web app hosting, $0):* Explicitly permits commercial use; spins down after 15 min idle (~30–50 s cold start).
  4. **Vercel Pro** *(Paid upgrade — owner approval only, never automatic):* Explicitly permits commercial use and unlocks Vercel Sandbox Pro for integrated commercial worker execution.
  5. **Alternative compliant worker runtime (future owner decision):** Before monetised production, verify both the **web host** and the **render worker** terms (plus TTS/model licences, noting `FLUX.2 [klein] 4B` and `Indic Parler-TTS` are Apache 2.0, while `piper1-gpl` + `espeak-ng` are GPL-3.0 and individual Piper voice `MODEL_CARD`s must be checked).

Sources checked `2026-12-20`:
- Vercel Terms of Service / Fair Use Guidelines (`vercel.com/docs/limits/fair-use-guidelines`)
- Netlify Pricing & Terms (`netlify.com/pricing/`)
- Cloudflare Terms & Pages/Workers limits (`developers.cloudflare.com`)
- Render Pricing & Free Tier Docs (`render.com/docs/free`)
