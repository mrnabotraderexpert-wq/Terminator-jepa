-- TERMINATOR JEPA: retrait définitif du backend GPU gratuit Kaggle/Colab.
-- Le worker Cloudflare générique et le worker fal-paid sont conservés.
-- Cette migration doit être appliquée après toutes les migrations historiques.

-- Aucun worker externe gratuit ne peut encore réclamer de tâches.
update public.gen_workers
   set revoked_at = coalesce(revoked_at, now())
 where name <> 'fal-paid' and revoked_at is null;

-- Les tâches gratuites déjà en attente sont arrêtées ; le trigger de crédits
-- existant restitue les crédits réservés, sans toucher aux tâches payantes.
update public.gen_jobs
   set status = 'failed',
       status_detail = 'Le service GPU gratuit a été retiré. Relance cette création avec le service payant disponible.',
       finished_at = now(), updated_at = now()
 where backend = 'free' and status in ('queued', 'running');

-- Le mode de fonctionnement est désormais exclusivement payant.
alter table public.gen_paid_config drop constraint if exists gen_paid_config_mode_check;
alter table public.gen_paid_config add constraint gen_paid_config_mode_check check (mode = 'always');
update public.gen_paid_config set mode = 'always', updated_at = now() where id = 1;
alter table public.gen_paid_config alter column mode set default 'always';

create or replace function public.gen_enqueue(p_kind text, p_prompt text, p_params jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid(); v_lim public.gen_limits; v_used int; v_active int; v_job public.gen_jobs; v_pos int; v_cfg public.gen_paid_config; v_paid boolean := true;
  v_prompt text := btrim(coalesce(p_prompt, '')); v_params jsonb := coalesce(p_params, '{}'::jsonb); v_secs numeric; v_long boolean := false;
  v_credits_on boolean := false; v_cost int := 0; v_bal int; v_new_bal int;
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
  if not coalesce(v_cfg.enabled, false) then raise exception 'paid_generation_disabled' using errcode = 'P0001'; end if;
  select coalesce(enabled, false) into v_credits_on from public.credit_config where id = 1;
  if not coalesce(v_credits_on, false) then raise exception 'credits_disabled' using errcode = 'P0001'; end if;
  v_paid := true;
  if v_paid then
    v_cost := public.credit_cost(p_kind, v_params);
    select balance into v_bal from public.credit_wallets where user_id = v_uid;
    if coalesce(v_bal, 0) < v_cost then
      raise exception 'insufficient_credits' using errcode = 'P0001';
    end if;
  end if;
  insert into public.gen_jobs (user_id, kind, prompt, params, status_detail, backend)
    values (v_uid, p_kind, v_prompt, v_params, 'En file d’attente', 'paid') returning * into v_job;
  if v_cost > 0 then
    update public.credit_wallets set balance = balance - v_cost, updated_at = now() where user_id = v_uid and balance >= v_cost returning balance into v_new_bal;
    if not found then raise exception 'insufficient_credits' using errcode = 'P0001'; end if;
    insert into public.credit_ledger (user_id, delta, reason, job_id, note) values (v_uid, -v_cost, 'generation', v_job.id, p_kind);
    update public.gen_jobs set credits_charged = v_cost where id = v_job.id;
  end if;
  select count(*) into v_pos from public.gen_jobs where status = 'queued' and kind = p_kind and backend = v_job.backend and created_at <= v_job.created_at;
  return jsonb_build_object('id', v_job.id, 'position', v_pos, 'daily_left', v_lim.daily_per_user - v_used - 1, 'paid', v_paid,
    'credits_charged', v_cost, 'balance', v_new_bal);
end $function$;

-- Une limite fournisseur ou un échec d'envoi fait échouer la tâche ; jamais de repli gratuit.
create or replace function public.gen_paid_reserve(p_job uuid, p_user uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_job public.gen_jobs; v_cfg public.gen_paid_config; v_est int; v_cap int; v_user int; v_spent int; v_reason text;
begin
  select * into v_job from public.gen_jobs where id = p_job and user_id = p_user and status = 'queued' and backend = 'paid' and provider_ref is null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_available'); end if;
  select * into v_cfg from public.gen_paid_config where id = 1;
  v_est := case v_job.kind when 'video' then v_cfg.video_cents else v_cfg.music_cents end;
  v_cap := case v_job.kind when 'video' then v_cfg.user_daily_video else v_cfg.user_daily_music end;
  select count(*) into v_user from public.gen_paid_log where user_id = p_user and kind = v_job.kind and created_at > now() - interval '24 hours';
  select coalesce(sum(est_cents), 0) into v_spent from public.gen_paid_log where created_at > now() - interval '24 hours';
  if not coalesce(v_cfg.enabled, false) then v_reason := 'disabled';
  elsif v_user >= v_cap then v_reason := 'user_cap';
  elsif v_spent + v_est > v_cfg.daily_budget_cents then v_reason := 'budget_cap';
  end if;
  if v_reason is not null then
    update public.gen_jobs set status = 'failed', error_code = v_reason, finished_at = now(), updated_at = now(),
      status_detail = case v_reason when 'user_cap' then 'Limite quotidienne atteinte pour ce type de création. Réessaie demain.'
                                    when 'disabled' then 'Le service de génération payante est désactivé.'
                                    else 'Le service a atteint sa capacité du jour. Réessaie demain.' end where id = p_job;
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;
  insert into public.gen_paid_log (job_id, user_id, kind, est_cents) values (p_job, p_user, v_job.kind, v_est);
  update public.gen_jobs set status = 'running', attempts = attempts + 1, worker_id = v_cfg.worker_id, provider = 'fal', started_at = now(),
    lease_expires_at = now() + interval '90 minutes', progress = 0, status_detail = 'Génération en cours', updated_at = now() where id = p_job;
  return jsonb_build_object('ok', true, 'kind', v_job.kind, 'prompt', v_job.prompt, 'params', v_job.params, 'worker_id', v_cfg.worker_id);
end $function$;

create or replace function public.gen_paid_release(p_job uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  delete from public.gen_paid_log where job_id = p_job;
  update public.gen_jobs set status = 'failed', error_code = 'paid_submit', worker_id = null, lease_expires_at = null, finished_at = now(),
    status_detail = 'Le service est momentanément indisponible. Réessaie plus tard.', updated_at = now()
  where id = p_job and status = 'running' and backend = 'paid';
end $function$;

create or replace function public.gen_queue_info()
 returns jsonb
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
    'queued', (select count(*) from public.gen_jobs where status = 'queued' and backend = 'paid'),
    'paid_active', coalesce((select enabled from public.gen_paid_config where id = 1), false),
    'paid_mode', (select case when enabled then 'always' end from public.gen_paid_config where id = 1)
  );
$function$;
revoke all on function public.gen_queue_info() from public, anon;
grant execute on function public.gen_queue_info() to authenticated;
