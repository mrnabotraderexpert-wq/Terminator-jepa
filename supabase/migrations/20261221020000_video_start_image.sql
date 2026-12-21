-- Phase 3 : image de départ pour la vidéo (image vers vidéo).
-- Le fichier de référence est envoyé par l'utilisateur dans son propre dossier (creations/<uid>/ref/<uuid>.jpg|png|webp).
alter table public.ai_models add column if not exists input_kind text not null default 'text' check (input_kind in ('text', 'image'));

insert into public.ai_models (id, provider_id, studio, label, billing_unit, active, is_default, input_kind, public_name) values
  ('fal-ai/wan/v2.2-5b/image-to-video', 'fal', 'video', 'Wan 2.2 5B (image vers vidéo)', 'per_video', true, false, 'image', 'T-Jepa Vidéo (image)')
on conflict do nothing;
insert into public.ai_model_pricing (model_id, unit_price_usd, source_url, note, checked_at)
select 'fal-ai/wan/v2.2-5b/image-to-video', 0.15, 'https://fal.ai/models/fal-ai/wan/v2.2-5b/image-to-video', 'Tarif relevé sur la page du modèle : 0,15 $ par vidéo.', '2026-12-21'
where not exists (select 1 from public.ai_model_pricing where model_id = 'fal-ai/wan/v2.2-5b/image-to-video');

create or replace function public.ai_pick_model(p_kind text, p_params jsonb)
 returns text
 language sql
 stable security definer
 set search_path to ''
as $function$
  select id from public.ai_models
   where studio = p_kind and active
     and case when p_kind = 'video' and coalesce(p_params, '{}'::jsonb) ? 'image_path' then input_kind = 'image' else is_default and input_kind = 'text' end
   order by is_default desc, id limit 1;
$function$;
revoke all on function public.ai_pick_model(text, jsonb) from public, anon, authenticated;
grant execute on function public.ai_pick_model(text, jsonb) to service_role;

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
  if p_kind = 'video' then return v_cfg.video_credits; end if;
  return v_cfg.music_credits_per_30s * greatest(1, ceil(v_secs / 30.0))::int;
end $function$;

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
  if p_kind not in ('video','music') then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  if char_length(v_prompt) < 3 or char_length(v_prompt) > 1000 then raise exception 'bad_prompt' using errcode = 'P0001'; end if;
  if jsonb_typeof(v_params) <> 'object' or char_length(v_params::text) > 2000 then raise exception 'bad_params' using errcode = 'P0001'; end if;
  if v_params ? 'seconds' then
    if jsonb_typeof(v_params -> 'seconds') <> 'number' then raise exception 'bad_params' using errcode = 'P0001'; end if;
    v_secs := (v_params ->> 'seconds')::numeric;
    if v_secs <> trunc(v_secs) then raise exception 'bad_params' using errcode = 'P0001'; end if;
    if p_kind = 'music' and (v_secs < 5 or v_secs > 225) then raise exception 'bad_params' using errcode = 'P0001'; end if;
    if p_kind = 'video' and (v_secs < 2 or v_secs > 6) then raise exception 'bad_params' using errcode = 'P0001'; end if;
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

create or replace function public.ai_studio_info(p_kind text, p_seconds numeric default null, p_with_image boolean default false)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_id text; v_model public.ai_models; v_cost int; v_params jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_kind not in ('video', 'music') then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  v_params := case when p_seconds is null then '{}'::jsonb else jsonb_build_object('seconds', p_seconds) end;
  if p_kind = 'video' and coalesce(p_with_image, false) then v_params := v_params || jsonb_build_object('image_path', 'x'); end if;
  v_id := public.ai_pick_model(p_kind, v_params);
  if v_id is null then return jsonb_build_object('available', false); end if;
  select * into v_model from public.ai_models where id = v_id;
  v_cost := public.credit_cost(p_kind, v_params);
  return jsonb_build_object('available', true, 'name', coalesce(v_model.public_name, 'Modèle IA'), 'credits', v_cost);
end $function$;
revoke all on function public.ai_studio_info(text, numeric, boolean) from public, anon;
grant execute on function public.ai_studio_info(text, numeric, boolean) to authenticated;
drop function if exists public.ai_studio_info(text, numeric);

revoke all on function public.credit_cost(text, jsonb) from public, anon, authenticated;
