# UI_UX_SPEC.md

Principles: phone-first (360–412 px wide Android Chrome), big touch targets (≥48 px), Telugu primary with English toggle, zero jargon, no technical errors shown to the end user. Installable PWA (manifest + icons) so it sits on the home screen.

Language: UI strings in `messages/te.json` and `messages/en.json`. Default `te`. Font: Noto Sans Telugu (self-hosted via next/font or `public/fonts`).

## Screens

1. **Login** — email magic link or Google (Supabase Auth). One big button. After login → New.
2. **New video (home)**
   - Big text box: "మీ ఐడియా చెప్పండి" (Tell your idea), max 500 chars, optional mic dictation using the browser Web Speech API (`te-IN`) where supported (client-side, no server cost).
   - Character picker: 4 large cards (photo of character + Telugu name), multi-select, 1–3 characters. Unapproved characters hidden.
   - Length chips: 15 s / 20 s / 30 s (default 20).
   - **Generate** button (full width, sticky bottom). Disabled with explanation if: kill switch on, daily cap reached, storage cap reached, quota pause active.
   - Under button: "ఈ రోజు మిగిలినవి: N వీడియోలు" (remaining today).
3. **Progress** (`/jobs/[id]`) — poll `/api/jobs/[id]` every 3 s (stop when terminal). Friendly steps with icons: కథ (story) → సంభాషణ (script) → బ్యాక్‌గ్రౌండ్ (background) → గొంతు (voice) → యానిమేషన్ → వీడియో (final). Percent from stage index. Cancel button. States:
   - `paused_quota`: banner with message + "resume time", button "Resume later" (auto-enabled after `resume_after`).
   - `failed`: simple message + "Try again" (creates new job) — technical error only under "Details" for admin.
   - `paused_killswitch`: "Temporarily stopped by admin."
4. **Result** — vertical video player (9:16), **Download** and **Share** (Web Share API with file if supported, else WhatsApp link to the signed URL), "Make another".
5. **Library** — grid of thumbnails (first frame), date, tap to play; delete; "keep" star (exempt from auto-delete).
6. **Admin** (role admin only; desktop/phone OK):
   - Kill switch toggle (confirm dialog, reason).
   - Today's usage by provider vs limit (bars), Sandbox CPU used this month vs budget.
   - Storage used vs cap.
   - Character manager: upload pack PNGs, preview expressions, mark approved.
   - Voice settings per character (voice id, pitch, speed) + "preview line" button (uses TTS quota, shows cost in units).
   - Jobs table with status, stage, error detail, resume/cancel.
   - `/admin/poc`: runs the POC fixture job and links the resulting MP4.

## Visual style
Warm, playful; large rounded cards; high-contrast text; light theme default + dark follows system; no animations that need GPU. Colours via CSS variables. Skeleton loaders. All text ≥16 px.

## Accessibility & resilience
Offline banner; retry on network error; never lose the typed idea (persist draft in localStorage with try/catch); progress page re-attaches after refresh because state is in DB.

## Copy rules
Every user-visible error has a Telugu + English message from a code table `errors.ts` (codes: `QUOTA_DAILY`, `QUOTA_MONTHLY_COMPUTE`, `KILL_SWITCH`, `STORAGE_CAP`, `CAP_USER_DAILY`, `TTS_FAILED`, `SCRIPT_INVALID`, `RENDER_FAILED`, `STALE_JOB`). No stack traces to non-admins.

## Acceptance (UI)
Lighthouse mobile ≥85 performance/≥90 accessibility on New and Progress; works at 360 px; Telugu renders correctly; end user completes "idea → Generate → watch" without help (owner observes).
