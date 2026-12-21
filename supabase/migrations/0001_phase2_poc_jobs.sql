-- Phase 2 minimal POC jobs table (tracks fixture & Gemini POC runs).
-- Includes `failed_stale` per owner decision OQ-02 and explicit service_role grants.
-- Full multi-user schema + RLS + least-privilege RPCs + role trigger arrive in Phase 3.

create table if not exists public.poc_jobs (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'queued'
    check (status in ('queued','running','succeeded','failed','failed_stale','paused_quota','paused_killswitch','cancelled')),
  source text not null default 'fixture' check (source in ('fixture','gemini')),
  title_te text,
  script jsonb,
  stages jsonb not null default '[]'::jsonb,
  output_key text,
  mp4_bytes bigint,
  ffprobe jsonb,
  cpu_seconds_est numeric,
  total_wall_ms int,
  error_detail text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

alter table public.poc_jobs enable row level security;

grant usage on schema public to service_role;
grant select, insert, update, delete on table public.poc_jobs to service_role;
