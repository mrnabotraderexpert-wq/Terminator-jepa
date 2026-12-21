alter table public.gen_jobs drop constraint if exists gen_jobs_kind_check;
alter table public.gen_jobs add constraint gen_jobs_kind_check check (kind in ('video', 'music', 'image'));
alter table public.gen_limits drop constraint if exists gen_limits_kind_check;
alter table public.gen_limits add constraint gen_limits_kind_check check (kind in ('video', 'music', 'image'));
alter table public.gen_paid_log drop constraint if exists gen_paid_log_kind_check;
alter table public.gen_paid_log add constraint gen_paid_log_kind_check check (kind in ('video', 'music', 'image'));

insert into public.gen_limits (kind, daily_per_user, max_active) values ('image', 10, 2) on conflict (kind) do nothing;

alter table public.gen_paid_config add column if not exists image_cents integer not null default 1 check (image_cents >= 0 and image_cents <= 5000);
alter table public.gen_paid_config add column if not exists user_daily_image integer not null default 50 check (user_daily_image >= 0 and user_daily_image <= 100);
alter table public.credit_config add column if not exists image_credits integer check (image_credits is null or image_credits >= 1);

insert into public.ai_models (id, provider_id, studio, label, billing_unit, active, is_default, input_kind, public_name) values
  ('fal-ai/flux/schnell', 'fal', 'image', 'FLUX.1 schnell (texte vers image)', 'per_image', true, true, 'text', 'T-Jepa Image')
on conflict do nothing;
insert into public.ai_model_pricing (model_id, unit_price_usd, source_url, note, checked_at)
select 'fal-ai/flux/schnell', 0.003, 'https://fal.ai/models/fal-ai/flux/schnell', 'Tarif relevé sur la page du modèle : 0,003 $ par mégapixel (arrondi au supérieur) ; formats limités à 1 mégapixel, soit 0,003 $ par image.', '2026-12-21'
where not exists (select 1 from public.ai_model_pricing where model_id = 'fal-ai/flux/schnell');

create or replace function public.credit_cost(p_kind text, p_params jsonb)
 returns integer
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_cfg public.credit_config; v_secs numeric; v_model text; v_q jsonb;
begin
  select * into v_cfg from public.credit_config where id = 1;
  v_secs := case when jsonb_typeof(p_params -> 'seconds') = 'number' then (p_params ->> 'seconds')::numeric else 20 end;
  v_model := public.ai_pick_model(p_kind, p_params);
  if v_model is not null then
    v_q := public.ai_quote(v_model, case when p_kind = 'music' then v_secs else 1 end);
    if v_q is not null and (v_q ->> 'configured')::boolean then return (v_q ->> 'credits')::int; end if;
  end if;
  if p_kind = 'image' then
    if v_cfg.image_credits is null then raise exception 'price_not_set' using errcode = 'P0001'; end if;
    return v_cfg.image_credits;
  end if;
  if p_kind = 'video' then return v_cfg.video_credits; end if;
  return v_cfg.music_credits_per_30s * greatest(1, ceil(v_secs / 30.0))::int;
end $function$;
revoke all on function public.credit_cost(text, jsonb) from public, anon, authenticated;

create or replace function public.gen_enqueue(p_kind text, p_prompt text, p_params jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid(); v_lim public.gen_limits; v_used int; v_active int; v_job public.gen_jobs; v_pos int; v_cfg public.gen_paid_config;
  v_prompt text := btrim(coalesce(p_prompt, '')); v_params jsonb := coalesce(p_params, '{}'::jsonb); v_secs numeric;
  v_model text; v_units numeric; v_q jsonb; v_pc public.ai_pricing_config; v_credits_on boolean := false; v_cost int := 0; v_bal int; v_new_bal int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_kind not in ('video','music','image') then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  if char_length(v_prompt) < 3 or char_length(v_prompt) > 1000 then raise exception 'bad_prompt' using errcode = 'P0001'; end if;
  if jsonb_typeof(v_params) <> 'object' or char_length(v_params::text) > 2000 then raise exception 'bad_params' using errcode = 'P0001'; end if;
  if v_params ? 'seconds' then
    if p_kind = 'image' or jsonb_typeof(v_params -> 'seconds') <> 'number' then raise exception 'bad_params' using errcode = 'P0001'; end if;
    v_secs := (v_params ->> 'seconds')::numeric;
    if v_secs <> trunc(v_secs) then raise exception 'bad_params' using errcode = 'P0001'; end if;
    if p_kind = 'music' and (v_secs < 5 or v_secs > 225) then raise exception 'bad_params' using errcode = 'P0001'; end if;
    if p_kind = 'video' and (v_secs < 2 or v_secs > 6) then raise exception 'bad_params' using errcode = 'P0001'; end if;
  end if;
  if p_kind = 'image' and v_params ? 'aspect_ratio' and (jsonb_typeof(v_params -> 'aspect_ratio') <> 'string' or (v_params ->> 'aspect_ratio') not in ('1:1','16:9','9:16')) then
    raise exception 'bad_params' using errcode = 'P0001';
  end if;
  if v_params ? 'image_path' then
    if p_kind <> 'video' or jsonb_typeof(v_params -> 'image_path') <> 'string'
       or (v_params ->> 'image_path') !~ ('^' || v_uid::text || '/ref/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') then
      raise exception 'bad_params' using errcode = 'P0001';
    end if;
    if not exists (select 1 from storage.objects where bucket_id = 'creations' and name = v_params ->> 'image_path') then
      raise exception 'bad_image' using errcode = 'P0001';
    end if;
  end if;
  perform public.gen_reap();
  select * into v_lim from public.gen_limits where kind = p_kind;
  select count(*) into v_used from public.gen_jobs
    where user_id = v_uid and kind = p_kind and created_at > now() - interval '24 hours' and status not in ('cancelled','expired');
  if v_used >= v_lim.daily_per_user then raise exception 'daily_quota' using errcode = 'P0001'; end if;
  select count(*) into v_active from public.gen_jobs where user_id = v_uid and kind = p_kind and status in ('queued','running');
  if v_active >= v_lim.max_active then raise exception 'too_many_active' using errcode = 'P0001'; end if;
  select * into v_cfg from public.gen_paid_config where id = 1;
  if not coalesce(v_cfg.enabled, false) then raise exception 'paid_off' using errcode = 'P0001'; end if;
  v_model := public.ai_pick_model(p_kind, v_params);
  if v_model is null then raise exception 'model_off' using errcode = 'P0001'; end if;
  v_units := case when p_kind = 'music' then coalesce((v_params ->> 'seconds')::numeric, 20) else 1 end;
  v_q := public.ai_quote(v_model, v_units);
  select * into v_pc from public.ai_pricing_config where id = 1;
  select coalesce(enabled, false) into v_credits_on from public.credit_config where id = 1;
  if coalesce(v_credits_on, false) then
    v_cost := public.credit_cost(p_kind, v_params);
    select balance into v_bal from public.credit_wallets where user_id = v_uid;
    if coalesce(v_bal, 0) < v_cost then raise exception 'insufficient_credits' using errcode = 'P0001'; end if;
    if v_q is not null and v_pc.fcfa_per_credit is not null and v_pc.usd_to_fcfa is not null and v_pc.min_margin_pct is not null
       and v_cost * v_pc.fcfa_per_credit < (v_q ->> 'cost_usd')::numeric * v_pc.usd_to_fcfa * (1 + v_pc.min_margin_pct / 100) then
      raise exception 'margin_too_low' using errcode = 'P0001';
    end if;
  end if;
  insert into public.gen_jobs (user_id, kind, prompt, params, status_detail, backend)
    values (v_uid, p_kind, v_prompt, v_params, 'En file d’attente', 'paid') returning * into v_job;
  insert into public.generation_costs (job_id, model_id, units, est_cost_usd, credits_charged, revenue_fcfa, margin_fcfa)
  values (v_job.id, v_model, v_units, (v_q ->> 'cost_usd')::numeric, v_cost,
    case when v_cost > 0 and v_pc.fcfa_per_credit is not null then v_cost * v_pc.fcfa_per_credit end,
    case when v_cost > 0 and v_pc.fcfa_per_credit is not null and v_pc.usd_to_fcfa is not null and v_q is not null
      then round(v_cost * v_pc.fcfa_per_credit - (v_q ->> 'cost_usd')::numeric * v_pc.usd_to_fcfa, 2) end);
  if v_cost > 0 then
    update public.credit_wallets set balance = balance - v_cost, updated_at = now() where user_id = v_uid and balance >= v_cost returning balance into v_new_bal;
    if not found then raise exception 'insufficient_credits' using errcode = 'P0001'; end if;
    insert into public.credit_ledger (user_id, delta, reason, job_id, note) values (v_uid, -v_cost, 'generation', v_job.id, p_kind);
    update public.gen_jobs set credits_charged = v_cost where id = v_job.id;
  end if;
  select count(*) into v_pos from public.gen_jobs where status = 'queued' and kind = p_kind and backend = 'paid' and created_at <= v_job.created_at;
  return jsonb_build_object('id', v_job.id, 'position', v_pos, 'daily_left', v_lim.daily_per_user - v_used - 1, 'paid', true,
    'credits_charged', v_cost, 'balance', v_new_bal);
end $function$;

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
  v_est := case v_job.kind when 'video' then v_cfg.video_cents when 'image' then v_cfg.image_cents else v_cfg.music_cents end;
  v_cap := case v_job.kind when 'video' then v_cfg.user_daily_video when 'image' then v_cfg.user_daily_image else v_cfg.user_daily_music end;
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

create or replace function public.gen_complete(p_worker uuid, p_job uuid, p_ext text, p_provider text, p_model text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_job public.gen_jobs; v_path text; v_mime text;
begin
  select * into v_job from public.gen_jobs where id = p_job and worker_id = p_worker and status = 'running' for update;
  if not found then raise exception 'job_not_running' using errcode = 'P0001'; end if;
  if p_ext not in ('mp4','webm','mp3','wav','ogg','png','jpg','webp') then raise exception 'bad_extension' using errcode = 'P0001'; end if;
  if (v_job.kind = 'video') <> (p_ext in ('mp4','webm')) or (v_job.kind = 'image') <> (p_ext in ('png','jpg','webp')) then
    raise exception 'bad_extension_for_kind' using errcode = 'P0001';
  end if;
  v_path := v_job.user_id::text || '/' || v_job.id::text || '.' || p_ext;
  v_mime := case p_ext when 'mp4' then 'video/mp4' when 'webm' then 'video/webm' when 'mp3' then 'audio/mpeg' when 'wav' then 'audio/wav'
                       when 'png' then 'image/png' when 'jpg' then 'image/jpeg' when 'webp' then 'image/webp' else 'audio/ogg' end;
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

create or replace function public.ai_studio_info(p_kind text, p_seconds numeric default null, p_with_image boolean default false)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_id text; v_model public.ai_models; v_cost int; v_params jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_kind not in ('video', 'music', 'image') then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  v_params := case when p_seconds is null or p_kind = 'image' then '{}'::jsonb else jsonb_build_object('seconds', p_seconds) end;
  if p_kind = 'video' and coalesce(p_with_image, false) then v_params := v_params || jsonb_build_object('image_path', 'x'); end if;
  v_id := public.ai_pick_model(p_kind, v_params);
  if v_id is null then return jsonb_build_object('available', false); end if;
  select * into v_model from public.ai_models where id = v_id;
  begin
    v_cost := public.credit_cost(p_kind, v_params);
  exception when others then
    if sqlerrm = 'price_not_set' then return jsonb_build_object('available', false, 'reason', 'price_not_set'); end if;
    raise;
  end;
  return jsonb_build_object('available', true, 'name', coalesce(v_model.public_name, 'Modèle IA'), 'credits', v_cost);
end $function$;

create or replace function public.admin_set_credits(p_patch jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v public.credit_config;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_patch) <> 'object' then raise exception 'bad_params' using errcode = 'P0001'; end if;
  update public.credit_config set
    enabled = case when p_patch ? 'enabled' then (p_patch ->> 'enabled')::boolean else enabled end,
    merchant_name = case when p_patch ? 'merchant_name' then btrim(p_patch ->> 'merchant_name') else merchant_name end,
    merchant_orange = case when p_patch ? 'merchant_orange' then nullif(regexp_replace(regexp_replace(coalesce(p_patch ->> 'merchant_orange', ''), '\D', '', 'g'), '^(00)?223(?=[0-9]{8,10}$)', ''), '') else merchant_orange end,
    merchant_moov = case when p_patch ? 'merchant_moov' then nullif(regexp_replace(regexp_replace(coalesce(p_patch ->> 'merchant_moov', ''), '\D', '', 'g'), '^(00)?223(?=[0-9]{8,10}$)', ''), '') else merchant_moov end,
    video_credits = case when p_patch ? 'video_credits' then (p_patch ->> 'video_credits')::int else video_credits end,
    music_credits_per_30s = case when p_patch ? 'music_credits_per_30s' then (p_patch ->> 'music_credits_per_30s')::int else music_credits_per_30s end,
    image_credits = case when p_patch ? 'image_credits' then nullif(p_patch ->> 'image_credits', '')::int else image_credits end,
    order_hours = case when p_patch ? 'order_hours' then (p_patch ->> 'order_hours')::int else order_hours end,
    updated_at = now()
  where id = 1 returning * into v;
  if v.enabled and v.merchant_orange is null and v.merchant_moov is null then raise exception 'merchant_required' using errcode = 'P0001'; end if;
  return jsonb_build_object('ok', true);
end $function$;
