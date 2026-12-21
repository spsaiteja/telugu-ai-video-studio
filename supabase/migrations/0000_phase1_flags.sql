-- Phase 1 minimal migration: DB flags table for active snapshot ID (OQ-10)
-- and kill switch foundation (OQ-01: no cron dependency).
-- Full application schema (jobs, RLS, RPCs, monthly CPU budgets, role trigger)
-- is scheduled for Phase 3 after Phase 1 cloud proof passes.

create table if not exists public.app_flags (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.app_flags enable row level security;

-- Default deny for anon/authenticated until Phase 3 role policies exist.
-- Explicit grants for server-side service_role only (never exposed to browser or Sandbox).
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.app_flags to service_role;

insert into public.app_flags (key, value)
values
  ('kill_switch', '{"on":false,"reason":""}'::jsonb),
  ('storage_cap_bytes', '{"bytes":838860800}'::jsonb) -- 800 MB conservative cap (Supabase Free 1 GB)
on conflict (key) do nothing;

-- Manual Supabase dashboard step (Free plan, no credit card):
-- Storage -> Create NEW **private** bucket named: telugu-studio-media
