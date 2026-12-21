-- Studio Voix payant (fal.ai, MiniMax Speech-02 HD).
-- Tarif relevé sur la fiche fal.ai du modèle le 21/12/2026 : 0,10 $ par 1 000 caractères.
-- Facturation estimée par tranche de 1 000 caractères entamée (arrondi au supérieur, par prudence).
-- Le clonage de voix N'EST PAS activé ici (aucun modèle de clonage vérifié par un essai réel).

-- 1. Nouveau type « voice » dans les contraintes de la file de génération.
alter table public.gen_jobs drop constraint if exists gen_jobs_kind_check;
alter table public.gen_jobs add constraint gen_jobs_kind_check check (kind in ('video', 'music', 'image', 'voice'));
alter table public.gen_limits drop constraint if exists gen_limits_kind_check;
alter table public.gen_limits add constraint gen_limits_kind_check check (kind in ('video', 'music', 'image', 'voice'));
alter table public.gen_paid_log drop constraint if exists gen_paid_log_kind_check;
alter table public.gen_paid_log add constraint gen_paid_log_kind_check check (kind in ('video', 'music', 'image', 'voice'));

-- Table des créations : accepte « voice » si elle a une contrainte sur le type qui ne l'autorise pas encore.
do $$
declare r record;
begin
  for r in select c.conname, pg_get_constraintdef(c.oid) as def from pg_constraint c
           where c.conrelid = 'public.generations'::regclass and c.contype = 'c'
             and pg_get_constraintdef(c.oid) ilike '%kind%' and pg_get_constraintdef(c.oid) not ilike '%''voice''%'
  loop
    execute format('alter table public.generations drop constraint %I', r.conname);
    execute format('alter table public.generations add constraint %I %s', r.conname,
      replace(r.def, '''music''', '''music'', ''voice'''));
  end loop;
end $$;

-- Texte vocal jusqu'à 5 000 caractères : lève toute limite de longueur de prompt plus stricte sur les tables concernées.
do $$
declare r record; t text;
begin
  foreach t in array array['gen_jobs', 'generations'] loop
    for r in select c.conname, pg_get_constraintdef(c.oid) as def from pg_constraint c
             where c.conrelid = ('public.' || t)::regclass and c.contype = 'c'
               and pg_get_constraintdef(c.oid) ilike '%prompt%' and pg_get_constraintdef(c.oid) ilike '%char_length%'
    loop
      execute format('alter table public.%I drop constraint %I', t, r.conname);
    end loop;
    execute format('alter table public.%I add constraint %I check (prompt is null or char_length(prompt) <= 5000)', t, t || '_prompt_max');
  end loop;
end $$;

insert into public.gen_limits (kind, daily_per_user, max_active) values ('voice', 30, 3) on conflict (kind) do nothing;
alter table public.gen_paid_config add column if not exists user_daily_voice integer not null default 30 check (user_daily_voice >= 0 and user_daily_voice <= 100);

-- 2. Modèle et tarif.
insert into public.ai_models (id, provider_id, studio, label, billing_unit, active, is_default, input_kind, public_name) values
  ('fal-ai/minimax/speech-02-hd', 'fal', 'voice', 'MiniMax Speech-02 HD (texte vers voix)', 'per_1000_chars', true, true, 'text', 'T-Jepa Voix')
on conflict do nothing;
insert into public.ai_model_pricing (model_id, unit_price_usd, source_url, note, checked_at)
select 'fal-ai/minimax/speech-02-hd', 0.10, 'https://fal.ai/models/fal-ai/minimax/speech-02-hd',
  'Tarif relevé sur la fiche fal.ai : 0,10 $ par 1 000 caractères (une page tierce ancienne indique 0,05 $ : non retenu). Calcul par tranche de 1 000 caractères entamée. Version Turbo (0,06 $) non retenue.', '2026-12-21'
where not exists (select 1 from public.ai_model_pricing where model_id = 'fal-ai/minimax/speech-02-hd');

-- 3. Prix : le nombre de caractères est fourni par le serveur (params.chars), jamais par le client.
create or replace function public.credit_cost(p_kind text, p_params jsonb)
 returns integer
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_cfg public.credit_config; v_secs numeric; v_model text; v_q jsonb; v_chars numeric;
begin
  select * into v_cfg from public.credit_config where id = 1;
  v_secs := case when jsonb_typeof(p_params -> 'seconds') = 'number' then (p_params ->> 'seconds')::numeric else 20 end;
  v_chars := case when jsonb_typeof(p_params -> 'chars') = 'number' then (p_params ->> 'chars')::numeric else 1 end;
  v_model := public.ai_pick_model(p_kind, p_params);
  if v_model is not null then
    v_q := public.ai_quote(v_model, case when p_kind = 'music' then v_secs
                                         when p_kind = 'voice' then ceil(greatest(v_chars, 1) / 1000.0)
                                         else 1 end);
    if v_q is not null and (v_q ->> 'configured')::boolean then return (v_q ->> 'credits')::int; end if;
  end if;
  if p_kind = 'voice' then raise exception 'price_not_set' using errcode = 'P0001'; end if;
  if p_kind = 'image' then
    if coalesce(p_params, '{}'::jsonb) ? 'image_path' then
      if v_cfg.image_ref_credits is null then raise exception 'price_not_set' using errcode = 'P0001'; end if;
      return v_cfg.image_ref_credits;
    end if;
    if v_cfg.image_credits is null then raise exception 'price_not_set' using errcode = 'P0001'; end if;
    return v_cfg.image_credits;
  end if;
  if p_kind = 'video' then return v_cfg.video_credits; end if;
  return v_cfg.music_credits_per_30s * greatest(1, ceil(v_secs / 30.0))::int;
end $function$;
revoke all on function public.credit_cost(text, jsonb) from public, anon, authenticated;

-- 4. Mise en file + débit atomique (même fonction que les autres studios, avec le type « voice »).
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
  v_min int; v_max int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_kind not in ('video','music','image','voice') then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  v_min := case when p_kind = 'voice' then 1 else 3 end;
  v_max := case when p_kind = 'voice' then 5000 else 1000 end;
  if char_length(v_prompt) < v_min or char_length(v_prompt) > v_max then raise exception 'bad_prompt' using errcode = 'P0001'; end if;
  if jsonb_typeof(v_params) <> 'object' or char_length(v_params::text) > 2000 then raise exception 'bad_params' using errcode = 'P0001'; end if;
  if v_params ? 'seconds' then
    if p_kind in ('image', 'voice') or jsonb_typeof(v_params -> 'seconds') <> 'number' then raise exception 'bad_params' using errcode = 'P0001'; end if;
    v_secs := (v_params ->> 'seconds')::numeric;
    if v_secs <> trunc(v_secs) then raise exception 'bad_params' using errcode = 'P0001'; end if;
    if p_kind = 'music' and (v_secs < 5 or v_secs > 225) then raise exception 'bad_params' using errcode = 'P0001'; end if;
    if p_kind = 'video' and (v_secs < 2 or v_secs > 6) then raise exception 'bad_params' using errcode = 'P0001'; end if;
  end if;
  if p_kind = 'image' and v_params ? 'aspect_ratio' and (jsonb_typeof(v_params -> 'aspect_ratio') <> 'string' or (v_params ->> 'aspect_ratio') not in ('1:1','16:9','9:16')) then
    raise exception 'bad_params' using errcode = 'P0001';
  end if;
  if p_kind = 'voice' then
    if v_params ? 'voice_id' and (jsonb_typeof(v_params -> 'voice_id') <> 'string' or (v_params ->> 'voice_id') not in
       ('Wise_Woman','Friendly_Person','Inspirational_girl','Deep_Voice_Man','Calm_Woman','Casual_Guy','Lively_Girl','Patient_Man','Young_Knight','Determined_Man','Lovely_Girl','Decent_Boy','Imposing_Manner','Elegant_Man','Abbess','Sweet_Girl_2','Exuberant_Girl')) then
      raise exception 'bad_params' using errcode = 'P0001';
    end if;
    if v_params ? 'speed' and (jsonb_typeof(v_params -> 'speed') <> 'number' or (v_params ->> 'speed')::numeric < 0.5 or (v_params ->> 'speed')::numeric > 2) then
      raise exception 'bad_params' using errcode = 'P0001';
    end if;
    if v_params ? 'emotion' and (jsonb_typeof(v_params -> 'emotion') <> 'string' or (v_params ->> 'emotion') not in ('happy','sad','angry','fearful','disgusted','surprised','neutral')) then
      raise exception 'bad_params' using errcode = 'P0001';
    end if;
    if v_params ? 'language' and (jsonb_typeof(v_params -> 'language') <> 'string' or (v_params ->> 'language') not in
       ('auto','French','English','Spanish','Portuguese','German','Italian','Arabic','Turkish','Dutch','Russian','Japanese','Korean','Hindi','Indonesian','Vietnamese','Chinese')) then
      raise exception 'bad_params' using errcode = 'P0001';
    end if;
    -- Seule valeur retenue pour le calcul du prix : la longueur réelle du texte, mesurée ici.
    v_params := v_params || jsonb_build_object('chars', char_length(v_prompt));
  end if;
  if v_params ? 'image_path' then
    if p_kind not in ('video','image') or jsonb_typeof(v_params -> 'image_path') <> 'string'
       or (v_params ->> 'image_path') !~ ('^' || v_uid::text || '/ref/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') then
      raise exception 'bad_params' using errcode = 'P0001';
    end if;
    if not exists (select 1 from storage.objects where bucket_id = 'creations' and name = v_params ->> 'image_path') then
      raise exception 'bad_image' using errcode = 'P0001';
    end if;
  end if;
  perform public.gen_reap();
  select * into v_lim from public.gen_limits where kind = p_kind;
  if v_lim.kind is null then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  select count(*) into v_used from public.gen_jobs
    where user_id = v_uid and kind = p_kind and created_at > now() - interval '24 hours' and status not in ('cancelled','expired');
  if v_used >= v_lim.daily_per_user then raise exception 'daily_quota' using errcode = 'P0001'; end if;
  select count(*) into v_active from public.gen_jobs where user_id = v_uid and kind = p_kind and status in ('queued','running');
  if v_active >= v_lim.max_active then raise exception 'too_many_active' using errcode = 'P0001'; end if;
  select * into v_cfg from public.gen_paid_config where id = 1;
  if not coalesce(v_cfg.enabled, false) then raise exception 'paid_off' using errcode = 'P0001'; end if;
  v_model := public.ai_pick_model(p_kind, v_params);
  if v_model is null then raise exception 'model_off' using errcode = 'P0001'; end if;
  v_units := case when p_kind = 'music' then coalesce((v_params ->> 'seconds')::numeric, 20)
                  when p_kind = 'voice' then ceil(char_length(v_prompt) / 1000.0)
                  else 1 end;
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

-- 5. Réserve de dépense (plafonds du jour) : le voice est estimé d'après le tarif enregistré et la longueur réelle du texte.
create or replace function public.gen_paid_reserve(p_job uuid, p_user uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_job public.gen_jobs; v_cfg public.gen_paid_config; v_est int; v_cap int; v_user int; v_spent int; v_reason text; v_price numeric;
begin
  select * into v_job from public.gen_jobs where id = p_job and user_id = p_user and status = 'queued' and backend = 'paid' and provider_ref is null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_available'); end if;
  select * into v_cfg from public.gen_paid_config where id = 1;
  if v_job.kind = 'voice' then
    select unit_price_usd into v_price from public.ai_model_pricing where model_id = public.ai_pick_model('voice', '{}'::jsonb) order by checked_at desc, id desc limit 1;
    v_est := case when v_price is null then 50 else greatest(1, ceil(ceil(char_length(v_job.prompt) / 1000.0) * v_price * 100))::int end;
  else
    v_est := case v_job.kind when 'video' then v_cfg.video_cents when 'image' then (case when v_job.params ? 'image_path' then v_cfg.image_ref_cents else v_cfg.image_cents end) else v_cfg.music_cents end;
  end if;
  v_cap := case v_job.kind when 'video' then v_cfg.user_daily_video when 'image' then v_cfg.user_daily_image when 'voice' then v_cfg.user_daily_voice else v_cfg.user_daily_music end;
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

-- 6. Aperçu du prix pour le formulaire (même calcul que le débit). Nouvelle signature : on remplace l'ancienne.
drop function if exists public.ai_studio_info(text, numeric, boolean);
create or replace function public.ai_studio_info(p_kind text, p_seconds numeric default null, p_with_image boolean default false, p_chars integer default null)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_id text; v_model public.ai_models; v_cost int; v_params jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_kind not in ('video', 'music', 'image', 'voice') then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  v_params := case when p_kind = 'voice' then jsonb_build_object('chars', least(5000, greatest(1, coalesce(p_chars, 1))))
                   when p_seconds is null or p_kind = 'image' then '{}'::jsonb
                   else jsonb_build_object('seconds', p_seconds) end;
  if p_kind in ('video', 'image') and coalesce(p_with_image, false) then v_params := v_params || jsonb_build_object('image_path', 'x'); end if;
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
revoke all on function public.ai_studio_info(text, numeric, boolean, integer) from public, anon;
grant execute on function public.ai_studio_info(text, numeric, boolean, integer) to authenticated;
