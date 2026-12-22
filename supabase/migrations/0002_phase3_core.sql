-- Phase 3 Core Platform Schema (Supabase Postgres)
-- Incorporates ALL owner decisions from docs/DECISIONS.md:
--   OQ-01: No cron dependency; graceful DB_PAUSED handling.
--   OQ-02: `failed_stale` included in canonical generation_jobs.status CHECK.
--   OQ-03: Least-privilege worker_tokens + SECURITY DEFINER RPCs (no service-role in Sandbox).
--   OQ-09: Supabase Storage default (`telugu-studio-media`, 800 MB conservative cap).
--   OQ-10: Active sandbox_snapshot_id stored in app_flags.
--   NEW-01: Monthly Sandbox CPU budget (`period`: 'day' | 'month') in provider_limits.
--   NEW-02: BEFORE UPDATE trigger blocking non-admins from changing profiles.role or daily_job_cap.

create extension if not exists "pgcrypto";

-- 1. Profiles (extends auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'user' check (role in ('user','admin')),
  daily_job_cap int not null default 3 check (daily_job_cap between 0 and 20),
  created_at timestamptz not null default now()
);

-- Auto-create profile on signup
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Admin helper
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- NEW-02: Prevent non-admin self-escalation on role or daily_job_cap
create or replace function public.prevent_profile_privilege_escalation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_user not in ('service_role', 'postgres') and not public.is_admin() then
    if new.role is distinct from old.role then
      raise exception 'Only admins may change profile role.' using errcode = '42501';
    end if;
    if new.daily_job_cap is distinct from old.daily_job_cap then
      raise exception 'Only admins may change daily_job_cap.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prevent_profile_privilege_escalation on public.profiles;
create trigger trg_prevent_profile_privilege_escalation
  before update on public.profiles
  for each row execute function public.prevent_profile_privilege_escalation();

-- 2. Characters & approved packs (D9)
create table if not exists public.characters (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name_en text not null,
  name_te text not null,
  description text,
  voice_id text,
  voice_pitch_semitones numeric not null default 0,
  voice_speed numeric not null default 1.0,
  approved boolean not null default false,
  license_note text,
  created_at timestamptz not null default now()
);

create table if not exists public.character_assets (
  id uuid primary key default gen_random_uuid(),
  character_id uuid not null references public.characters(id) on delete cascade,
  expression text not null check (expression in ('neutral','happy','angry','surprised','blink')),
  mouth text not null check (mouth in ('closed','open')),
  storage_key text not null,
  width int,
  height int,
  unique (character_id, expression, mouth)
);

-- 3. Stories
create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  idea text not null check (char_length(idea) <= 500),
  language text not null default 'te' check (language in ('te','en')),
  script jsonb,
  created_at timestamptz not null default now()
);

-- 4. Media assets (created before FKs from generation_jobs / scenes)
create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  job_id uuid,
  kind text not null check (kind in ('background','audio_line','audio_mix','subtitle','timeline','frame_preview','video','character_pack')),
  storage_backend text not null default 'supabase' check (storage_backend in ('supabase','r2')),
  storage_key text not null unique,
  bytes bigint not null check (bytes >= 0),
  mime text not null,
  keep boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

-- 5. Generation jobs (OQ-02: includes `failed_stale`)
create table if not exists public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  story_id uuid references public.stories(id) on delete set null,
  status text not null default 'queued'
    check (status in ('queued','running','succeeded','failed','failed_stale','paused_quota','paused_killswitch','cancelled')),
  current_stage text,
  character_ids uuid[] not null check (cardinality(character_ids) between 1 and 3),
  scene_count int not null default 3 check (scene_count between 1 and 6),
  target_seconds int not null default 20 check (target_seconds between 8 and 30),
  sandbox_id text,
  heartbeat_at timestamptz,
  attempts int not null default 0,
  auto_resumes int not null default 0,
  resume_after timestamptz,
  user_message_te text,
  user_message_en text,
  error_detail text,
  degraded_backgrounds boolean not null default false,
  output_asset_id uuid references public.media_assets(id) on delete set null,
  cpu_seconds_est numeric,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists idx_generation_jobs_user_created on public.generation_jobs (user_id, created_at desc);
create index if not exists idx_generation_jobs_status_heartbeat on public.generation_jobs (status, heartbeat_at);

alter table public.media_assets
  drop constraint if exists media_assets_job_id_fkey;
alter table public.media_assets
  add constraint media_assets_job_id_fkey foreign key (job_id) references public.generation_jobs(id) on delete cascade;

-- 6. Job stages
create table if not exists public.job_stages (
  job_id uuid not null references public.generation_jobs(id) on delete cascade,
  stage text not null check (stage in ('story','script','backgrounds','tts','timing','compose','mux','upload')),
  position int not null,
  status text not null default 'pending' check (status in ('pending','running','done','failed')),
  attempts int not null default 0,
  output jsonb,
  started_at timestamptz,
  finished_at timestamptz,
  primary key (job_id, stage)
);

-- 7. Scenes
create table if not exists public.scenes (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.generation_jobs(id) on delete cascade,
  idx int not null,
  background_prompt text,
  background_asset_id uuid references public.media_assets(id) on delete set null,
  duration_ms int,
  lines jsonb not null,
  unique (job_id, idx)
);

-- 8. Provider limits & usage ledger (NEW-01: supports daily & monthly budgets)
create table if not exists public.provider_limits (
  provider text primary key,
  unit text not null,
  period text not null default 'day' check (period in ('day','month')),
  budget_limit numeric not null check (budget_limit >= 0),
  reset_tz text not null default 'UTC',
  safety_margin numeric not null default 0.8 check (safety_margin > 0 and safety_margin <= 1),
  enabled boolean not null default true,
  free_tier boolean not null default true check (free_tier = true),
  billing_allowed boolean not null default false check (billing_allowed = false)
);

create table if not exists public.provider_usage (
  id bigserial primary key,
  provider text not null references public.provider_limits(provider) on delete restrict,
  day date not null default (now() at time zone 'utc')::date,
  job_id uuid references public.generation_jobs(id) on delete set null,
  stage text,
  units numeric not null check (units >= 0),
  ok boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists idx_provider_usage_provider_day on public.provider_usage (provider, day);

-- 9. Least-privilege per-job worker tokens (OQ-03 — store SHA-256 hash ONLY)
create table if not exists public.worker_tokens (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.generation_jobs(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_worker_tokens_job on public.worker_tokens (job_id);

-- 10. App flags (already created in Phase 1; ensure exists)
create table if not exists public.app_flags (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

insert into public.app_flags (key, value)
values
  ('kill_switch', '{"on":false,"reason":""}'::jsonb),
  ('storage_cap_bytes', '{"bytes":838860800}'::jsonb),
  ('media_retention_days', '{"days":60}'::jsonb)
on conflict (key) do nothing;

-- Seed recurring characters (approved=false until Phase 4 art packs approved)
insert into public.characters (slug, name_en, name_te, description, voice_id, voice_pitch_semitones, voice_speed, approved)
values
  ('banti', 'Banti', 'బంటి', 'Energetic mischievous kid', 'piper_padmavathi', 0.7, 1.04, false),
  ('chitti', 'Chitti', 'చిట్టి', 'Smart playful sister', 'piper_padmavathi', 1.3, 1.05, false),
  ('thatha', 'Thatha', 'తాత', 'Warm funny grandfather', 'piper_venkatesh', 0.0, 1.00, false),
  ('ammamma', 'Ammamma', 'అమ్మమ్మ', 'Loving witty grandmother', 'piper_padmavathi', -0.9, 0.96, false)
on conflict (slug) do nothing;

-- Seed conservative free-tier provider limits (zero billing allowed!)
insert into public.provider_limits (provider, unit, period, budget_limit, reset_tz, safety_margin, enabled, free_tier, billing_allowed)
values
  ('gemini', 'requests', 'day', 50, 'UTC', 0.8, true, true, false),
  ('groq', 'requests', 'day', 100, 'UTC', 0.8, true, true, false),
  ('workersai', 'neurons', 'day', 10000, 'UTC', 0.8, true, true, false),
  ('sandbox', 'cpu_seconds', 'month', 18000, 'UTC', 0.9, true, true, false) -- 90% = 16,200 s (4.5 CPU-h)
on conflict (provider) do nothing;

-- 11. Helper functions (Asia/Dubai midnight for U9, daily+monthly ledger for NEW-01)
create or replace function public.jobs_today(p_uid uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int
  from public.generation_jobs
  where user_id = p_uid
    and created_at >= ((date_trunc('day', now() at time zone 'Asia/Dubai')) at time zone 'Asia/Dubai');
$$;

create or replace function public.usage_in_period(p_provider text)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(u.units), 0)
  from public.provider_usage u
  join public.provider_limits l on l.provider = u.provider
  where u.provider = p_provider
    and (
      (l.period = 'day' and u.day = (now() at time zone l.reset_tz)::date)
      or (l.period = 'month' and date_trunc('month', u.day) = date_trunc('month', (now() at time zone l.reset_tz)::date))
    );
$$;

create or replace function public.storage_used()
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(bytes), 0)::bigint from public.media_assets;
$$;

-- 12. Narrow least-privilege worker RPCs (OQ-03)
create or replace function public.verify_worker_token(p_token_hash text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_job_id uuid;
begin
  select job_id into v_job_id
  from public.worker_tokens
  where token_hash = p_token_hash
    and revoked = false
    and expires_at > now();
  if v_job_id is null then
    raise exception 'Invalid or expired worker token.' using errcode = '42501';
  end if;
  return v_job_id;
end;
$$;

create or replace function public.worker_check_killswitch(p_token_hash text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_on boolean;
begin
  perform public.verify_worker_token(p_token_hash);
  select coalesce((value->>'on')::boolean, false) into v_on
  from public.app_flags where key = 'kill_switch';
  return coalesce(v_on, false);
end;
$$;

create or replace function public.worker_heartbeat(p_token_hash text, p_stage text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_job_id uuid;
begin
  v_job_id := public.verify_worker_token(p_token_hash);
  update public.generation_jobs
  set heartbeat_at = now(), current_stage = p_stage, status = 'running'
  where id = v_job_id and status in ('queued', 'running');
end;
$$;

create or replace function public.worker_update_stage(
  p_token_hash text,
  p_stage text,
  p_status text,
  p_output jsonb default null
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_job_id uuid;
begin
  v_job_id := public.verify_worker_token(p_token_hash);
  update public.job_stages
  set status = p_status,
      output = coalesce(p_output, output),
      started_at = case when p_status = 'running' then coalesce(started_at, now()) else started_at end,
      finished_at = case when p_status in ('done','failed') then now() else finished_at end,
      attempts = case when p_status = 'running' then attempts + 1 else attempts end
  where job_id = v_job_id and stage = p_stage;
end;
$$;

create or replace function public.worker_record_usage(
  p_token_hash text,
  p_provider text,
  p_stage text,
  p_units numeric,
  p_ok boolean default true
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_job_id uuid;
begin
  v_job_id := public.verify_worker_token(p_token_hash);
  insert into public.provider_usage (provider, job_id, stage, units, ok)
  values (p_provider, v_job_id, p_stage, p_units, p_ok);
end;
$$;

-- 13. Row Level Security (enable on EVERY table)
alter table public.profiles enable row level security;
alter table public.characters enable row level security;
alter table public.character_assets enable row level security;
alter table public.stories enable row level security;
alter table public.media_assets enable row level security;
alter table public.generation_jobs enable row level security;
alter table public.job_stages enable row level security;
alter table public.scenes enable row level security;
alter table public.provider_limits enable row level security;
alter table public.provider_usage enable row level security;
alter table public.worker_tokens enable row level security;
alter table public.app_flags enable row level security;

-- Policies
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles for select using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update using (id = auth.uid() or public.is_admin());

drop policy if exists characters_select_approved on public.characters;
create policy characters_select_approved on public.characters for select using (approved = true or public.is_admin());
drop policy if exists characters_admin_write on public.characters;
create policy characters_admin_write on public.characters for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists character_assets_select on public.character_assets;
create policy character_assets_select on public.character_assets for select using (
  public.is_admin() or exists(select 1 from public.characters c where c.id = character_id and c.approved = true)
);
drop policy if exists character_assets_admin_write on public.character_assets;
create policy character_assets_admin_write on public.character_assets for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists stories_own on public.stories;
create policy stories_own on public.stories for all using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid() or public.is_admin());

drop policy if exists generation_jobs_select_own on public.generation_jobs;
create policy generation_jobs_select_own on public.generation_jobs for select using (user_id = auth.uid() or public.is_admin());

drop policy if exists job_stages_select_own on public.job_stages;
create policy job_stages_select_own on public.job_stages for select using (
  public.is_admin() or exists(select 1 from public.generation_jobs j where j.id = job_id and j.user_id = auth.uid())
);

drop policy if exists scenes_select_own on public.scenes;
create policy scenes_select_own on public.scenes for select using (
  public.is_admin() or exists(select 1 from public.generation_jobs j where j.id = job_id and j.user_id = auth.uid())
);

drop policy if exists media_assets_select_own on public.media_assets;
create policy media_assets_select_own on public.media_assets for select using (user_id = auth.uid() or public.is_admin());

drop policy if exists provider_limits_admin on public.provider_limits;
create policy provider_limits_admin on public.provider_limits for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists provider_usage_admin on public.provider_usage;
create policy provider_usage_admin on public.provider_usage for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists app_flags_read_killswitch on public.app_flags;
create policy app_flags_read_killswitch on public.app_flags for select using (
  (key = 'kill_switch' and auth.role() = 'authenticated') or public.is_admin()
);
drop policy if exists app_flags_admin_write on public.app_flags;
create policy app_flags_admin_write on public.app_flags for all using (public.is_admin()) with check (public.is_admin());

-- Explicit grants for server-side service_role
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
-- Least-privilege anon/authenticated grants for RLS-filtered queries (column-restricted profile updates too)
grant select on public.profiles, public.characters, public.character_assets, public.stories,
  public.generation_jobs, public.job_stages, public.scenes, public.media_assets, public.app_flags
  to authenticated;
grant insert, update, delete on public.stories to authenticated;
revoke update on public.profiles from authenticated;
grant update (display_name) on public.profiles to authenticated;
