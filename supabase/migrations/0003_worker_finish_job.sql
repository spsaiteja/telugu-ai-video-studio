-- Phase 7 (Agent A): Complete least-privilege worker RPCs & anon EXECUTE grants (OQ-03).
-- Allows the ephemeral Sandbox worker (which holds ONLY the short-lived per-job
-- worker_token + public anon key — ZERO service_role key!) to finish/fail jobs cleanly.

create or replace function public.worker_finish_job(
  p_token_hash text,
  p_storage_key text,
  p_bytes bigint,
  p_mime text default 'video/mp4',
  p_cpu_seconds_est numeric default null,
  p_duration_ms int default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_job_id uuid;
  v_user_id uuid;
  v_asset_id uuid;
begin
  v_job_id := public.verify_worker_token(p_token_hash);

  select user_id into v_user_id
  from public.generation_jobs
  where id = v_job_id;

  if v_user_id is null then
    raise exception 'Job not found.' using errcode = 'P0002';
  end if;

  insert into public.media_assets (
    user_id, job_id, kind, storage_backend, storage_key, bytes, mime, keep
  )
  values (
    v_user_id, v_job_id, 'video', 'supabase', p_storage_key, greatest(p_bytes, 0), p_mime, false
  )
  on conflict (storage_key) do update
    set bytes = excluded.bytes, mime = excluded.mime
  returning id into v_asset_id;

  update public.job_stages
  set status = 'done',
      output = jsonb_build_object('storage_key', p_storage_key, 'bytes', p_bytes, 'duration_ms', p_duration_ms),
      finished_at = now()
  where job_id = v_job_id and stage = 'upload';

  update public.generation_jobs
  set status = 'succeeded',
      current_stage = 'upload',
      output_asset_id = v_asset_id,
      cpu_seconds_est = coalesce(p_cpu_seconds_est, cpu_seconds_est),
      heartbeat_at = now(),
      finished_at = now(),
      user_message_te = null,
      user_message_en = null
  where id = v_job_id;

  -- Revoke single-use worker token once job completes
  update public.worker_tokens
  set revoked = true
  where job_id = v_job_id;

  return v_asset_id;
end;
$$;

create or replace function public.worker_fail_job(
  p_token_hash text,
  p_error_detail text,
  p_user_message_te text,
  p_user_message_en text,
  p_status text default 'failed'
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_job_id uuid;
  v_safe_status text;
begin
  v_job_id := public.verify_worker_token(p_token_hash);

  v_safe_status := case
    when p_status in ('failed', 'paused_killswitch', 'paused_quota') then p_status
    else 'failed'
  end;

  update public.generation_jobs
  set status = v_safe_status,
      error_detail = left(coalesce(p_error_detail, ''), 1000),
      user_message_te = p_user_message_te,
      user_message_en = p_user_message_en,
      finished_at = case when v_safe_status = 'failed' then now() else finished_at end
  where id = v_job_id;

  update public.worker_tokens
  set revoked = true
  where job_id = v_job_id;
end;
$$;

-- Narrow RPC-only EXECUTE grants to anon (table access remains locked down by RLS!).
-- Every RPC validates a non-expired, non-revoked SHA-256 worker_token hash before acting.
grant execute on function public.verify_worker_token(text) to anon, service_role;
grant execute on function public.worker_check_killswitch(text) to anon, service_role;
grant execute on function public.worker_heartbeat(text, text) to anon, service_role;
grant execute on function public.worker_update_stage(text, text, text, jsonb) to anon, service_role;
grant execute on function public.worker_record_usage(text, text, text, numeric, boolean) to anon, service_role;
grant execute on function public.worker_finish_job(text, text, bigint, text, numeric, int) to anon, service_role;
grant execute on function public.worker_fail_job(text, text, text, text, text) to anon, service_role;
