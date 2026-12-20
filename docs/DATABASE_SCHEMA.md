# DATABASE_SCHEMA.md (Supabase Postgres)

Migration file: `supabase/migrations/0001_init.sql`. All timestamps `timestamptz default now()`.

```sql
create extension if not exists "pgcrypto";

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'user' check (role in ('user','admin')),
  daily_job_cap int not null default 3,
  created_at timestamptz default now()
);

create table characters (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,            -- banti, chitti, thatha, ammamma
  name_en text not null, name_te text not null,
  description text,
  voice_id text,                        -- TTS voice key
  voice_pitch_semitones numeric default 0,
  voice_speed numeric default 1.0,
  approved boolean not null default false,
  created_at timestamptz default now()
);

create table character_assets (          -- pack parts, kind in R2
  id uuid primary key default gen_random_uuid(),
  character_id uuid not null references characters(id) on delete cascade,
  expression text not null,              -- neutral, happy, angry, surprised
  mouth text not null check (mouth in ('closed','open')),
  r2_key text not null,
  width int, height int,
  unique (character_id, expression, mouth)
);

create table stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  idea text not null check (char_length(idea) <= 500),
  language text not null default 'te',
  script jsonb,                          -- validated Script (see VIDEO_PIPELINE.md)
  created_at timestamptz default now()
);

create table generation_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  story_id uuid references stories(id) on delete set null,
  status text not null default 'queued'
    check (status in ('queued','running','succeeded','failed','paused_quota','paused_killswitch','cancelled')),
  current_stage text,
  character_ids uuid[] not null,
  scene_count int not null default 3 check (scene_count between 1 and 6),
  target_seconds int not null default 20 check (target_seconds between 8 and 30),
  sandbox_id text,
  heartbeat_at timestamptz,
  attempts int not null default 0,
  auto_resumes int not null default 0,
  resume_after timestamptz,
  user_message_te text,                  -- friendly message shown to user
  user_message_en text,
  error_detail text,                     -- technical, admin-only
  degraded_backgrounds boolean default false,
  output_asset_id uuid,
  cpu_seconds_est numeric,
  created_at timestamptz default now(),
  finished_at timestamptz
);
create index on generation_jobs (user_id, created_at desc);
create index on generation_jobs (status, heartbeat_at);

create table job_stages (
  job_id uuid references generation_jobs(id) on delete cascade,
  stage text not null,
  position int not null,
  status text not null default 'pending' check (status in ('pending','running','done','failed')),
  attempts int not null default 0,
  output jsonb,                          -- small refs only (R2 keys), never blobs
  started_at timestamptz, finished_at timestamptz,
  primary key (job_id, stage)
);

create table scenes (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references generation_jobs(id) on delete cascade,
  idx int not null,
  background_prompt text, background_asset_id uuid,
  duration_ms int,
  lines jsonb not null,                  -- [{character_slug, text_te, emotion, audio_asset_id, start_ms, end_ms}]
  unique (job_id, idx)
);

create table media_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  job_id uuid references generation_jobs(id) on delete cascade,
  kind text not null check (kind in ('background','audio_line','audio_mix','subtitle','frame_preview','video','character_pack')),
  r2_key text not null unique,
  bytes bigint not null,
  mime text not null,
  keep boolean not null default false,
  created_at timestamptz default now(),
  expires_at timestamptz
);

create table provider_limits (           -- editable config, no secrets
  provider text primary key,             -- gemini, groq, workersai
  unit text not null,                    -- requests | neurons
  daily_limit numeric not null,
  reset_tz text not null default 'UTC',
  safety_margin numeric not null default 0.8,   -- stop at 80% of limit
  enabled boolean not null default true
);

create table provider_usage (            -- quota ledger
  id bigserial primary key,
  provider text not null,
  day date not null default (now() at time zone 'utc')::date,
  job_id uuid, stage text,
  units numeric not null,
  ok boolean not null default true,
  created_at timestamptz default now()
);
create index on provider_usage (provider, day);

create table app_flags (                 -- kill_switch lives here
  key text primary key,
  value jsonb not null,
  updated_at timestamptz default now(),
  updated_by uuid
);
insert into app_flags(key,value) values
  ('kill_switch','{"on":false,"reason":""}'),
  ('storage_cap_bytes','8589934592'),
  ('media_retention_days','60');
```

## RLS (all enabled)
```sql
alter table profiles enable row level security;       -- self read/update (not role)
alter table stories enable row level security;        -- user_id = auth.uid()
alter table generation_jobs enable row level security;-- select own; insert via API (service role) only
alter table job_stages enable row level security;     -- select where job belongs to user
alter table scenes enable row level security;         -- select where job belongs to user
alter table media_assets enable row level security;   -- select own
alter table characters enable row level security;     -- select where approved; write admin
alter table character_assets enable row level security;
alter table provider_limits enable row level security;-- admin only
alter table provider_usage enable row level security; -- admin only
alter table app_flags enable row level security;      -- select kill_switch for authenticated; write admin
-- helper
create function is_admin() returns boolean language sql stable as
$$ select exists(select 1 from profiles where id=auth.uid() and role='admin') $$;
```
Antigravity writes concrete policies for each table following the comments. Users never write jobs directly; the API (service role) inserts after cap checks. Trigger `on auth.users insert → profiles`.

## Helper functions
- `jobs_today(uid)` counts jobs since midnight Asia/Dubai.
- `usage_today(provider)` sums `provider_usage.units` for the provider's reset day.
- `storage_used()` sums `media_assets.bytes`.

## Keep-alive
`/api/health?db=1` runs `select 1`; Vercel daily cron (Hobby OK) calls it.
