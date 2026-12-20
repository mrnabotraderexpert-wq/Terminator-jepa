
alter table public.gen_jobs
  add column if not exists backend text not null default 'free' check (backend in ('free','paid')),
  add column if not exists provider_ref jsonb;

create table if not exists public.gen_paid_config (
  id integer primary key default 1 check (id = 1),
  enabled boolean not null default false,
  mode text not null default 'fallback' check (mode in ('fallback','always')),
  daily_budget_cents integer not null default 0 check (daily_budget_cents between 0 and 100000),
  video_cents integer not null default 50 check (video_cents between 0 and 5000),
  music_cents integer not null default 5 check (music_cents between 0 and 5000),
  user_daily_video integer not null default 2 check (user_daily_video between 0 and 100),
  user_daily_music integer not null default 4 check (user_daily_music between 0 and 100),
  worker_id uuid references public.gen_workers(id),
  webhook_secret text not null default encode(gen_random_bytes(24), 'hex'),
  updated_at timestamptz not null default now()
);
create table if not exists public.gen_paid_log (
  job_id uuid, user_id uuid, kind text, est_cents integer not null, created_at timestamptz not null default now()
);
alter table public.gen_paid_config enable row level security;
alter table public.gen_paid_log enable row level security;
insert into public.gen_paid_config (id) values (1) on conflict do nothing;

CREATE OR REPLACE FUNCTION public.gen_paid_reserve(p_job uuid, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_job public.gen_jobs; v_cfg public.gen_paid_config; v_est int; v_cap int; v_user int; v_spent int; v_reason text;
begin
  select * into v_job from public.gen_jobs where id = p_job and user_id = p_user and status = 'queued' and backend = 'paid' and provider_ref is null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_available'); end if;
  select * into v_cfg from public.gen_paid_config where id = 1;
  v_est := case v_job.kind when 'video' then v_cfg.video_cents else v_cfg.music_cents end;
  v_cap := case v_job.kind when 'video' then v_cfg.user_daily_video else v_cfg.user_daily_music end;
  select count(*) into v_user from public.gen_paid_log where user_id = p_user and kind = v_job.kind and created_at > now() - interval '24 hours';
  select coalesce(sum(est_cents), 0) into v_spent from public.gen_paid_log where created_at > now() - interval '24 hours';
  if not v_cfg.enabled then v_reason := 'disabled';
  elsif v_user >= v_cap then v_reason := 'user_cap';
  elsif v_spent + v_est > v_cfg.daily_budget_cents then v_reason := 'budget_cap';
  end if;
  if v_reason is not null then
    if v_cfg.mode = 'fallback' or v_reason = 'disabled' then
      update public.gen_jobs set backend = 'free', status_detail = 'En file d’attente', updated_at = now() where id = p_job;
    else
      update public.gen_jobs set status = 'failed', error_code = v_reason, finished_at = now(), updated_at = now(),
        status_detail = case v_reason when 'user_cap' then 'Limite quotidienne atteinte pour ce type de création. Réessaie demain.'
                                      else 'Le service a atteint sa capacité du jour. Réessaie demain.' end where id = p_job;
    end if;
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;
  insert into public.gen_paid_log (job_id, user_id, kind, est_cents) values (p_job, p_user, v_job.kind, v_est);
  update public.gen_jobs set status = 'running', attempts = attempts + 1, worker_id = v_cfg.worker_id, provider = 'fal', started_at = now(),
    lease_expires_at = now() + interval '90 minutes', progress = 0, status_detail = 'Génération en cours', updated_at = now() where id = p_job;
  return jsonb_build_object('ok', true, 'kind', v_job.kind, 'prompt', v_job.prompt, 'params', v_job.params, 'worker_id', v_cfg.worker_id);
end $function$;

CREATE OR REPLACE FUNCTION public.gen_paid_attach(p_job uuid, p_ref jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update public.gen_jobs set provider_ref = p_ref, updated_at = now() where id = p_job and backend = 'paid';
$function$;

CREATE OR REPLACE FUNCTION public.gen_paid_fail(p_job uuid, p_detail text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update public.gen_jobs set status = 'failed', error_code = 'paid_error', worker_id = null, lease_expires_at = null, finished_at = now(),
    status_detail = left(coalesce(p_detail, 'La génération a échoué. Veuillez réessayer.'), 200), updated_at = now()
  where id = p_job and backend = 'paid' and status = 'running';
$function$;

CREATE OR REPLACE FUNCTION public.gen_paid_release(p_job uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_mode text;
begin
  select mode into v_mode from public.gen_paid_config where id = 1;
  delete from public.gen_paid_log where job_id = p_job;
  if v_mode = 'fallback' then
    update public.gen_jobs set status = 'queued', backend = 'free', worker_id = null, provider = null, lease_expires_at = null, attempts = greatest(attempts - 1, 0),
      status_detail = 'En file d’attente', updated_at = now() where id = p_job and status = 'running' and backend = 'paid';
  else
    update public.gen_jobs set status = 'failed', error_code = 'paid_submit', worker_id = null, lease_expires_at = null, finished_at = now(),
      status_detail = 'Le service est momentanément indisponible. Réessaie plus tard.', updated_at = now() where id = p_job and status = 'running' and backend = 'paid';
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.gen_enqueue(p_kind text, p_prompt text, p_params jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid(); v_lim public.gen_limits; v_used int; v_active int; v_job public.gen_jobs; v_pos int; v_cfg public.gen_paid_config; v_paid boolean := false;
  v_prompt text := btrim(coalesce(p_prompt, '')); v_params jsonb := coalesce(p_params, '{}'::jsonb);
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_kind not in ('video','music') then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  if char_length(v_prompt) < 3 or char_length(v_prompt) > 1000 then raise exception 'bad_prompt' using errcode = 'P0001'; end if;
  if jsonb_typeof(v_params) <> 'object' or char_length(v_params::text) > 2000 then raise exception 'bad_params' using errcode = 'P0001'; end if;
  perform public.gen_reap();
  select * into v_lim from public.gen_limits where kind = p_kind;
  select count(*) into v_used from public.gen_jobs
    where user_id = v_uid and kind = p_kind and created_at > now() - interval '24 hours' and status not in ('cancelled','expired');
  if v_used >= v_lim.daily_per_user then raise exception 'daily_quota' using errcode = 'P0001'; end if;
  select count(*) into v_active from public.gen_jobs where user_id = v_uid and kind = p_kind and status in ('queued','running');
  if v_active >= v_lim.max_active then raise exception 'too_many_active' using errcode = 'P0001'; end if;
  select * into v_cfg from public.gen_paid_config where id = 1;
  if v_cfg.enabled and (v_cfg.mode = 'always' or not exists (
       select 1 from public.gen_workers where revoked_at is null and last_seen_at > now() - interval '3 minutes' and p_kind = any(kinds) and name <> 'fal-paid')) then
    v_paid := true;
  end if;
  insert into public.gen_jobs (user_id, kind, prompt, params, status_detail, backend)
    values (v_uid, p_kind, v_prompt, v_params, 'En file d’attente', case when v_paid then 'paid' else 'free' end) returning * into v_job;
  select count(*) into v_pos from public.gen_jobs where status = 'queued' and kind = p_kind and backend = v_job.backend and created_at <= v_job.created_at;
  return jsonb_build_object('id', v_job.id, 'position', v_pos, 'daily_left', v_lim.daily_per_user - v_used - 1, 'paid', v_paid);
end $function$;

CREATE OR REPLACE FUNCTION public.gen_claim(p_worker uuid, p_kinds text[], p_lease_seconds integer DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_job public.gen_jobs; v_lease int := least(greatest(coalesce(p_lease_seconds, 300), 60), 1800);
begin
  perform public.gen_reap();
  select * into v_job from public.gen_jobs
    where status = 'queued' and backend = 'free' and next_run_at <= now() and expires_at > now() and kind = any(p_kinds)
    order by created_at limit 1 for update skip locked;
  if not found then return null; end if;
  update public.gen_jobs set status = 'running', attempts = attempts + 1, worker_id = p_worker,
    started_at = coalesce(started_at, now()), lease_expires_at = now() + make_interval(secs => v_lease),
    progress = 0, status_detail = 'Génération en cours', updated_at = now()
  where id = v_job.id returning * into v_job;
  return jsonb_build_object('id', v_job.id, 'user_id', v_job.user_id, 'kind', v_job.kind, 'prompt', v_job.prompt,
    'params', v_job.params, 'attempt', v_job.attempts, 'max_attempts', v_job.max_attempts);
end $function$;

CREATE OR REPLACE FUNCTION public.gen_poll(p_job uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := auth.uid(); v_job public.gen_jobs; v_pos int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  perform public.gen_reap();
  select * into v_job from public.gen_jobs where id = p_job and user_id = v_uid;
  if not found then return null; end if;
  if v_job.status = 'queued' then
    select count(*) into v_pos from public.gen_jobs where status = 'queued' and kind = v_job.kind and backend = v_job.backend and created_at <= v_job.created_at;
  end if;
  return jsonb_build_object('id', v_job.id, 'kind', v_job.kind, 'status', v_job.status, 'detail', v_job.status_detail,
    'progress', v_job.progress, 'position', v_pos, 'next_run_at', v_job.next_run_at, 'expires_at', v_job.expires_at,
    'result_path', v_job.result_path, 'result_mime', v_job.result_mime, 'error_code', v_job.error_code, 'attempts', v_job.attempts,
    'backend', v_job.backend);
end $function$;

CREATE OR REPLACE FUNCTION public.gen_reap()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.gen_jobs set status = 'failed', error_code = 'paid_timeout', status_detail = 'La génération a pris trop de temps. Veuillez relancer.',
    finished_at = now(), worker_id = null, lease_expires_at = null, updated_at = now()
  where status = 'running' and backend = 'paid' and lease_expires_at < now();
  update public.gen_jobs set
    status = case when attempts >= max_attempts then 'failed' else 'queued' end,
    error_code = case when attempts >= max_attempts then 'worker_timeout' else error_code end,
    status_detail = case when attempts >= max_attempts then 'Le GPU a cessé de répondre. Veuillez relancer.' else 'Reprise après une interruption du GPU' end,
    finished_at = case when attempts >= max_attempts then now() else null end,
    next_run_at = now() + make_interval(secs => 60 * greatest(attempts, 1)),
    worker_id = null, lease_expires_at = null, updated_at = now()
  where status = 'running' and backend = 'free' and lease_expires_at < now();
  update public.gen_jobs set status = 'expired', error_code = 'queue_timeout',
    status_detail = 'Aucun GPU gratuit disponible dans les 24 h. Veuillez relancer plus tard.', finished_at = now(), updated_at = now()
  where status = 'queued' and expires_at < now();
end $function$;

CREATE OR REPLACE FUNCTION public.gen_complete(p_worker uuid, p_job uuid, p_ext text, p_provider text, p_model text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_job public.gen_jobs; v_path text; v_mime text;
begin
  select * into v_job from public.gen_jobs where id = p_job and worker_id = p_worker and status = 'running' for update;
  if not found then raise exception 'job_not_running' using errcode = 'P0001'; end if;
  if p_ext not in ('mp4','webm','mp3','wav','ogg') then raise exception 'bad_extension' using errcode = 'P0001'; end if;
  if (v_job.kind = 'video') <> (p_ext in ('mp4','webm')) then raise exception 'bad_extension_for_kind' using errcode = 'P0001'; end if;
  v_path := v_job.user_id::text || '/' || v_job.id::text || '.' || p_ext;
  v_mime := case p_ext when 'mp4' then 'video/mp4' when 'webm' then 'video/webm' when 'mp3' then 'audio/mpeg' when 'wav' then 'audio/wav' else 'audio/ogg' end;
  if not exists (select 1 from storage.objects where bucket_id = 'creations' and name = v_path) then
    raise exception 'upload_missing' using errcode = 'P0001';
  end if;
  update public.gen_jobs set status = 'done', progress = 100, result_path = v_path, result_mime = v_mime,
    provider = left(p_provider, 40), model = left(p_model, 120), status_detail = 'Terminée', finished_at = now(),
    updated_at = now(), lease_expires_at = null, error_code = null where id = p_job;
  insert into public.generations (id, user_id, kind, prompt, model, status, storage_path)
    values (v_job.id, v_job.user_id, v_job.kind, v_job.prompt, left(p_model, 120), 'done', v_path) on conflict (id) do nothing;
  return jsonb_build_object('path', v_path, 'mime', v_mime);
end $function$;
