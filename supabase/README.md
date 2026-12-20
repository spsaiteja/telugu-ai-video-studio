# Supabase migrations (`supabase/`)

Phase 1 minimal migration: [migrations/0000_phase1_flags.sql](migrations/0000_phase1_flags.sql) (`app_flags` table + `telugu-studio-media` private bucket note).

Full application migrations will be added in **Phase 3** (and minimal POC tables in Phase 2 as approved).

Owner decisions required in `0001_init.sql`:
- **OQ-01:** No cron dependency; handle paused DB gracefully with `DB_PAUSED` message.
- **OQ-02:** Include `'failed_stale'` in `generation_jobs.status` CHECK constraint.
- **OQ-03:** Least-privilege `SECURITY DEFINER` RPCs / restricted worker access (never unrestricted service-role key in Sandbox).
- **OQ-09:** Support Supabase Storage bucket & app-level cap for MVP (`STORAGE_BACKEND=supabase`).
- **OQ-10:** Store active `sandbox_snapshot_id` in `app_flags`.
- **NEW-01:** Add `period` (`'day'` | `'month'`) / monthly budget support to `provider_limits` and `usage_in_period()` helper for Sandbox CPU tracking.
- **NEW-02:** Add `BEFORE UPDATE` trigger (and/or column-level grants) preventing non-admin users from altering `profiles.role` or `profiles.daily_job_cap`.
