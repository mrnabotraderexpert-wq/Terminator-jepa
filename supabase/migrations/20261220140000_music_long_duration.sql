create or replace function public.gen_enqueue(p_kind text, p_prompt text, p_params jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid(); v_lim public.gen_limits; v_used int; v_active int; v_job public.gen_jobs; v_pos int; v_cfg public.gen_paid_config; v_paid boolean := false;
  v_prompt text := btrim(coalesce(p_prompt, '')); v_params jsonb := coalesce(p_params, '{}'::jsonb); v_secs numeric; v_long boolean := false;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_kind not in ('video','music') then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  if char_length(v_prompt) < 3 or char_length(v_prompt) > 1000 then raise exception 'bad_prompt' using errcode = 'P0001'; end if;
  if jsonb_typeof(v_params) <> 'object' or char_length(v_params::text) > 2000 then raise exception 'bad_params' using errcode = 'P0001'; end if;
  if p_kind = 'music' and v_params ? 'seconds' then
    if jsonb_typeof(v_params -> 'seconds') <> 'number' then raise exception 'bad_params' using errcode = 'P0001'; end if;
    v_secs := (v_params ->> 'seconds')::numeric;
    if v_secs <> trunc(v_secs) or v_secs < 5 or v_secs > 225 then raise exception 'bad_params' using errcode = 'P0001'; end if;
    v_long := v_secs > 30;
  end if;
  perform public.gen_reap();
  select * into v_lim from public.gen_limits where kind = p_kind;
  select count(*) into v_used from public.gen_jobs
    where user_id = v_uid and kind = p_kind and created_at > now() - interval '24 hours' and status not in ('cancelled','expired');
  if v_used >= v_lim.daily_per_user then raise exception 'daily_quota' using errcode = 'P0001'; end if;
  select count(*) into v_active from public.gen_jobs where user_id = v_uid and kind = p_kind and status in ('queued','running');
  if v_active >= v_lim.max_active then raise exception 'too_many_active' using errcode = 'P0001'; end if;
  select * into v_cfg from public.gen_paid_config where id = 1;
  if v_long and not coalesce(v_cfg.enabled, false) then raise exception 'long_music_off' using errcode = 'P0001'; end if;
  if v_long or (v_cfg.enabled and (v_cfg.mode = 'always' or not exists (
       select 1 from public.gen_workers where revoked_at is null and last_seen_at > now() - interval '3 minutes' and p_kind = any(kinds) and name <> 'fal-paid'))) then
    v_paid := true;
  end if;
  insert into public.gen_jobs (user_id, kind, prompt, params, status_detail, backend)
    values (v_uid, p_kind, v_prompt, v_params, 'En file d’attente', case when v_paid then 'paid' else 'free' end) returning * into v_job;
  select count(*) into v_pos from public.gen_jobs where status = 'queued' and kind = p_kind and backend = v_job.backend and created_at <= v_job.created_at;
  return jsonb_build_object('id', v_job.id, 'position', v_pos, 'daily_left', v_lim.daily_per_user - v_used - 1, 'paid', v_paid);
end $function$;

create or replace function public.gen_paid_reserve(p_job uuid, p_user uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_job public.gen_jobs; v_cfg public.gen_paid_config; v_est int; v_cap int; v_user int; v_spent int; v_reason text; v_long boolean;
begin
  select * into v_job from public.gen_jobs where id = p_job and user_id = p_user and status = 'queued' and backend = 'paid' and provider_ref is null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_available'); end if;
  select * into v_cfg from public.gen_paid_config where id = 1;
  v_long := v_job.kind = 'music' and jsonb_typeof(v_job.params -> 'seconds') = 'number' and (v_job.params ->> 'seconds')::numeric > 30;
  v_est := case v_job.kind when 'video' then v_cfg.video_cents else v_cfg.music_cents end;
  v_cap := case v_job.kind when 'video' then v_cfg.user_daily_video else v_cfg.user_daily_music end;
  select count(*) into v_user from public.gen_paid_log where user_id = p_user and kind = v_job.kind and created_at > now() - interval '24 hours';
  select coalesce(sum(est_cents), 0) into v_spent from public.gen_paid_log where created_at > now() - interval '24 hours';
  if not v_cfg.enabled then v_reason := 'disabled';
  elsif v_user >= v_cap then v_reason := 'user_cap';
  elsif v_spent + v_est > v_cfg.daily_budget_cents then v_reason := 'budget_cap';
  end if;
  if v_reason is not null then
    if not v_long and (v_cfg.mode = 'fallback' or v_reason = 'disabled') then
      update public.gen_jobs set backend = 'free', status_detail = 'En file d’attente', updated_at = now() where id = p_job;
    else
      update public.gen_jobs set status = 'failed', error_code = v_reason, finished_at = now(), updated_at = now(),
        status_detail = case v_reason when 'user_cap' then 'Limite quotidienne atteinte pour ce type de création. Réessaie demain.'
                                      when 'disabled' then 'La génération longue est indisponible pour le moment. Réessaie plus tard.'
                                      else 'Le service a atteint sa capacité du jour. Réessaie demain.' end where id = p_job;
    end if;
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;
  insert into public.gen_paid_log (job_id, user_id, kind, est_cents) values (p_job, p_user, v_job.kind, v_est);
  update public.gen_jobs set status = 'running', attempts = attempts + 1, worker_id = v_cfg.worker_id, provider = 'fal', started_at = now(),
    lease_expires_at = now() + interval '90 minutes', progress = 0, status_detail = 'Génération en cours', updated_at = now() where id = p_job;
  return jsonb_build_object('ok', true, 'kind', v_job.kind, 'prompt', v_job.prompt, 'params', v_job.params, 'worker_id', v_cfg.worker_id);
end $function$;
