# AI_PROVIDERS.md — verified comparison and free-tier policy

Research date: 20 Dec 2026, from official docs and search results (pages not all opened in full). **Limits change. Re-verify in each provider's console on setup day and store them in `provider_limits`.** Where I could not verify, it says UNVERIFIED.

## 1. Compute / orchestration

| Service | Free? | Key limits | Verdict |
|---|---|---|---|
| Vercel Hobby | Free, non-commercial personal use only | Functions 300 s, 2 GB, 1 vCPU; cron once/day | Use for web/API |
| Vercel Sandbox (Hobby) | Free allowance | 5 Active-CPU h/month, 420 GB-h memory, 5,000 creations, 45 min max session, ≤4 vCPU/8 GB, 10 concurrent; creation pauses when exceeded (no bill) | **Primary worker** |
| Vercel Sandbox (Pro) | Paid | 8 vCPU/16 GB, 24 h sessions; $0.128/Active vCPU-h, $0.0212/GB-h | Not used |
| Vercel Workflows (Hobby) | Free allowance | 50k events/month, 1 GB written, 1-day retention | Not needed |
| GitHub Actions | Free on public repos | Terms restrict use as serverless compute / unrelated activity | REJECTED as worker |
| Hugging Face Spaces | Docker/Gradio Spaces now need paid plan | — | REJECTED |
| Cloudflare Containers | Needs Workers Paid ($5/mo) | — | REJECTED |
| Oracle Always Free | Free, needs card for verification; idle reclaim possible | 4 Arm OCPU / 24 GB | Plan C, owner opt-in |

Sandbox facts: Firecracker microVM, ephemeral, default runtime node24 (Amazon Linux 2023), python3.13 image available. FFmpeg is NOT in the default image → build a snapshot with a static FFmpeg build; snapshots expire 30 days after last use → `sandbox/build_snapshot.ts` + a daily keep-warm (use the snapshot) or rebuild-on-miss logic. Default sandbox timeout 5 min → always set `timeout`. Long commands: use `detached: true`; emit output periodically.

## 2. Data
| Service | Free allowance | Caveats |
|---|---|---|
| Supabase Free | 500 MB DB, 5 GB egress, 50k MAU, 2 projects | Pauses after 1 week inactivity → keep-alive; Pro is $25 |
| Cloudflare R2 | 10 GB-month, 1M Class A, 10M Class B, free egress | **No hard cap** → app-level cap mandatory; do not enable anything paid |
| Neon (alt) | Free tier | Use only if Supabase pausing is a problem |

## 3. LLM (story/script)
| Provider | Terms | Use |
|---|---|---|
| Gemini API free tier | Key from a project with **no billing account**; limits visible in AI Studio only; free-tier prompts may be used to improve Google products; model lineup changes | Primary. Pick a Flash-class model; read model name/limits from AI Studio; make model id an env var |
| Groq free | No card; per-model daily request caps (reports of ~1,000/day; one report says cut to 100/day per model from 14 Dec 2026 — check console) | Secondary |
Gemini Pro/Google AI Pro membership: **does not grant free API calls.** It raises limits inside Google apps/AI Studio and may give Google Cloud credits that work only with a linked billing account → forbidden here.

Prompt-data note: do not send personal family info to a free tier that trains on prompts. Prompts contain only story ideas.

## 4. Images (backgrounds only)
Cloudflare Workers AI, **Free plan only**: 10,000 neurons/day shared across models, reset 00:00 UTC (04:00 Dubai). Free plan has no overage; paid plan is $0.011/1,000 neurons → never subscribe to Workers Paid.
Model: FLUX.2 [klein] 4B: ≈26 neurons per 512×512 output tile (+≈5.4 per input tile), 4 fixed steps, multi-reference supported. Estimated ≈160 neurons for 720×1280 → ≈40–60 images/day. (Estimate: measure; generate at 512×896 and upscale if cheaper.) Commercial terms UNVERIFIED → check Black Forest Labs and Cloudflare model page before any monetisation.
Fallback (free, no quota): hand-made/preset backgrounds in `assets/backgrounds/` (≥12 images, Canva-made by user).

## 5. Telugu TTS
| Option | Licence | Telugu | Cloud-free? | Notes |
|---|---|---|---|---|
| Piper (te_IN voices) | Engine MIT; **each voice has its own dataset licence — check** | Yes, quality UNVERIFIED | Runs on CPU in Sandbox | ~60 MB/voice. Phonemizer uses espeak-ng (GPL) — server-side use only, do not distribute |
| Indic Parler-TTS (ai4bharat) | Apache-2.0 | Yes, named speakers | CPU slow/heavy → measure | Best expected quality among open |
| Gemini API TTS (AI Studio) | Google terms | Telugu support & free-tier availability UNVERIFIED for API-key path | Only if free tier confirmed | Cloud TTS / Vertex Gemini-TTS needs billing → FORBIDDEN |
| Meta MMS | CC-BY-NC | Yes | — | REJECTED (non-commercial) |
| Recorded family voices | Own | Perfect | Yes | Fallback for fixed catchphrases |

**Bake-off (Phase 1 gate):** the same 6 Telugu lines (short, long, with numbers, with English words, question, exclamation) through each candidate; end user rates 1–5 on clarity and naturalness; pick winner; store decision in `docs/DECISIONS.md`. Pass bar: average ≥3.5/5 and no mispronunciations she calls "wrong". Voice variety: pitch/speed shift of one base voice (ffmpeg `asetrate`+`atempo`, or `rubberband` if present) per character.

## 6. Cost classification (required)
1. **Permanently free:** FFmpeg, Pillow, numpy, Piper/Parler weights, Noto fonts, GitHub public repo.
2. **Free tier with quotas:** Vercel Hobby + Sandbox, Supabase Free, R2 allowance, Workers AI 10k neurons/day, Gemini free key, Groq free.
3. **Promotional credits:** Google AI Pro monthly Cloud credits (require billing — not used); Oracle trial credit (not used).
4. **Needs a payment method:** Oracle Always Free, GCP billing, Vercel Pro, Workers Paid.
5. **May incur unexpected charges:** R2 over allowance, Workers Paid, any Google billing account linked to the AI key's project, GitHub private Actions overage, Vercel Pro overage.

## 7. Guard implementation (mandatory)
- Env flag `ALLOW_PAID_PROVIDERS` does NOT exist. Provider registry has a static allowlist; unit test asserts that no provider with `free_tier=false` loads.
- Boot check in worker: verify required env names exist; refuse if any variable name matches `*BILLING*`/`*PAID*`.
- Ledger check before every call: `used_today + estimated_units > daily_limit * safety_margin` → raise `QuotaExhausted` (don't call).
- 429/quota responses also raise `QuotaExhausted`.
- User message (Telugu + English) example: "ఈ రోజు ఉచిత పరిమితి అయిపోయింది. రేపు ఉదయం 4:00 తర్వాత మళ్లీ ప్రయత్నించండి." / "Today's free limit is used up. Try again after 4:00 AM Dubai time."

## 8. Capacity estimate (to be MEASURED in Phase 1/2)
Active CPU per video = TTS + compositing + encode. Compositing 480–720 frames at 720×1280 with Pillow ≈ 1–3 CPU-min; encode veryfast ≈ 0.5–1 min; Piper ≈ <1 min; Parler could be 5–15 min. 5 CPU-h/month ≈ 50–100 videos (light TTS) or ≈ 10–40 (heavy TTS). Config `monthly_cpu_budget_s=16200` (90% of 18,000), tracked in `provider_usage` as provider `sandbox`, unit `cpu_seconds`.
