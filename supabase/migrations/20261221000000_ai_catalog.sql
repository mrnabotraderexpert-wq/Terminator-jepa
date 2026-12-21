create table if not exists public.ai_providers (
  id text primary key check (id ~ '^[a-z0-9_-]{1,30}$'),
  label text not null check (char_length(label) between 1 and 60),
  active boolean not null default true
);
insert into public.ai_providers (id, label) values ('fal', 'fal.ai') on conflict do nothing;

create table if not exists public.ai_models (
  id text primary key check (char_length(id) between 3 and 120),
  provider_id text not null references public.ai_providers(id),
  studio text not null check (studio in ('image', 'video', 'music', 'voice', 'avatar', 'retouch', 'montage', '3d')),
  label text not null check (char_length(label) between 1 and 80),
  billing_unit text not null check (billing_unit in ('per_second', 'per_video', 'per_image', 'per_1000_chars', 'per_request')),
  active boolean not null default false,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.ai_models add column if not exists public_name text check (public_name is null or char_length(btrim(public_name)) between 1 and 40);
create unique index if not exists ai_models_one_default on public.ai_models (studio) where is_default;

create table if not exists public.ai_model_pricing (
  id bigint generated always as identity primary key,
  model_id text not null references public.ai_models(id) on delete cascade,
  unit_price_usd numeric(12, 6) not null check (unit_price_usd > 0 and unit_price_usd <= 1000),
  source_url text not null check (source_url ~ '^https://'),
  note text,
  checked_at timestamptz not null default now()
);
create index if not exists ai_model_pricing_idx on public.ai_model_pricing (model_id, checked_at desc, id desc);

create table if not exists public.ai_pricing_config (
  id integer primary key default 1 check (id = 1),
  usd_to_fcfa numeric(10, 2) check (usd_to_fcfa is null or (usd_to_fcfa > 0 and usd_to_fcfa <= 10000)),
  fcfa_per_credit numeric(10, 2) check (fcfa_per_credit is null or (fcfa_per_credit > 0 and fcfa_per_credit <= 100000)),
  margin_pct numeric(7, 2) check (margin_pct is null or (margin_pct >= 0 and margin_pct <= 1000)),
  min_margin_pct numeric(7, 2) check (min_margin_pct is null or (min_margin_pct >= 0 and min_margin_pct <= 1000)),
  updated_at timestamptz not null default now()
);
insert into public.ai_pricing_config (id) values (1) on conflict do nothing;

create table if not exists public.generation_costs (
  job_id uuid primary key references public.gen_jobs(id) on delete cascade,
  model_id text not null,
  units numeric not null,
  est_cost_usd numeric(12, 6),
  credits_charged integer not null default 0,
  revenue_fcfa numeric(14, 2),
  margin_fcfa numeric(14, 2),
  created_at timestamptz not null default now()
);

alter table public.ai_providers enable row level security;
alter table public.ai_models enable row level security;
alter table public.ai_model_pricing enable row level security;
alter table public.ai_pricing_config enable row level security;
alter table public.generation_costs enable row level security;
revoke all on public.ai_providers, public.ai_models, public.ai_model_pricing, public.ai_pricing_config, public.generation_costs from anon, authenticated;
grant all on public.ai_providers, public.ai_models, public.ai_model_pricing, public.ai_pricing_config, public.generation_costs to service_role;

insert into public.ai_models (id, provider_id, studio, label, billing_unit, active, is_default) values
  ('fal-ai/ace-step', 'fal', 'music', 'ACE-Step (musique)', 'per_second', true, true),
  ('fal-ai/wan/v2.2-5b/text-to-video', 'fal', 'video', 'Wan 2.2 5B (texte vers vidéo)', 'per_video', true, true)
on conflict do nothing;
update public.ai_models set public_name = 'T-Jepa Musique' where id = 'fal-ai/ace-step' and public_name is null;
update public.ai_models set public_name = 'T-Jepa Vidéo' where id = 'fal-ai/wan/v2.2-5b/text-to-video' and public_name is null;

insert into public.ai_model_pricing (model_id, unit_price_usd, source_url, note, checked_at)
select 'fal-ai/ace-step', 0.0002, 'https://fal.ai/models/fal-ai/ace-step', 'Tarif relevé sur la page du modèle : 0,0002 $ par seconde générée.', '2026-12-21'
where not exists (select 1 from public.ai_model_pricing where model_id = 'fal-ai/ace-step');
insert into public.ai_model_pricing (model_id, unit_price_usd, source_url, note, checked_at)
select 'fal-ai/wan/v2.2-5b/text-to-video', 0.15, 'https://fal.ai/models/fal-ai/wan/v2.2-5b/text-to-video', 'Tarif relevé sur la page du modèle : 0,15 $ par vidéo.', '2026-12-21'
where not exists (select 1 from public.ai_model_pricing where model_id = 'fal-ai/wan/v2.2-5b/text-to-video');

create or replace function public.ai_quote(p_model text, p_units numeric)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_price numeric; v_c public.ai_pricing_config; v_cost numeric; v_fcfa numeric; v_credits int; v_rev numeric;
begin
  select unit_price_usd into v_price from public.ai_model_pricing where model_id = p_model order by checked_at desc, id desc limit 1;
  if v_price is null or p_units is null or p_units <= 0 then return null; end if;
  v_cost := v_price * p_units;
  select * into v_c from public.ai_pricing_config where id = 1;
  if v_c.usd_to_fcfa is null or v_c.fcfa_per_credit is null or v_c.margin_pct is null then
    return jsonb_build_object('configured', false, 'cost_usd', v_cost);
  end if;
  v_fcfa := v_cost * v_c.usd_to_fcfa;
  v_credits := greatest(1, ceil(v_fcfa * (1 + v_c.margin_pct / 100) / v_c.fcfa_per_credit))::int;
  v_rev := v_credits * v_c.fcfa_per_credit;
  return jsonb_build_object('configured', true, 'cost_usd', v_cost, 'cost_fcfa', round(v_fcfa, 2), 'credits', v_credits,
    'revenue_fcfa', round(v_rev, 2), 'margin_fcfa', round(v_rev - v_fcfa, 2));
end $function$;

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
  select id into v_model from public.ai_models where studio = p_kind and is_default and active limit 1;
  if v_model is not null then
    v_q := public.ai_quote(v_model, case when p_kind = 'music' then v_secs else 1 end);
    if v_q is not null and (v_q ->> 'configured')::boolean then return (v_q ->> 'credits')::int; end if;
  end if;
  if p_kind = 'video' then return v_cfg.video_credits; end if;
  return v_cfg.music_credits_per_30s * greatest(1, ceil(v_secs / 30.0))::int;
end $function$;

create or replace function public.admin_catalog()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'config', (select jsonb_build_object('usd_to_fcfa', usd_to_fcfa, 'fcfa_per_credit', fcfa_per_credit, 'margin_pct', margin_pct, 'min_margin_pct', min_margin_pct) from public.ai_pricing_config where id = 1),
    'models', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'label', m.label, 'public_name', m.public_name, 'studio', m.studio, 'unit', m.billing_unit, 'active', m.active, 'is_default', m.is_default,
        'price_usd', p.unit_price_usd, 'checked_at', p.checked_at, 'source_url', p.source_url) order by m.studio, m.id)
      from public.ai_models m left join lateral (select * from public.ai_model_pricing x where x.model_id = m.id order by x.checked_at desc, x.id desc limit 1) p on true), '[]'::jsonb),
    'stats_7d', coalesce((select jsonb_agg(jsonb_build_object('model_id', s.model_id, 'jobs', s.n, 'cost_usd', s.cost, 'revenue_fcfa', s.rev, 'margin_fcfa', s.mar))
      from (select c.model_id, count(*) n, round(sum(c.est_cost_usd), 4) cost, sum(case when j.credits_charged > 0 then c.revenue_fcfa end) rev, sum(case when j.credits_charged > 0 then c.margin_fcfa end) mar
              from public.generation_costs c join public.gen_jobs j on j.id = c.job_id
             where c.created_at > now() - interval '7 days' and j.status not in ('failed', 'cancelled', 'expired') group by c.model_id) s), '[]'::jsonb));
end $function$;

create or replace function public.admin_model_set(p_id text, p_active boolean)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  update public.ai_models set active = coalesce(p_active, false) where id = p_id;
  if not found then raise exception 'unknown_model' using errcode = 'P0001'; end if;
  return jsonb_build_object('ok', true);
end $function$;

create or replace function public.admin_model_rename(p_id text, p_name text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 40 then raise exception 'bad_name' using errcode = 'P0001'; end if;
  update public.ai_models set public_name = btrim(p_name) where id = p_id;
  if not found then raise exception 'unknown_model' using errcode = 'P0001'; end if;
  return jsonb_build_object('ok', true);
end $function$;

create or replace function public.admin_price_set(p_model text, p_price numeric, p_source text, p_note text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.ai_models where id = p_model) then raise exception 'unknown_model' using errcode = 'P0001'; end if;
  if p_price is null or p_price <= 0 or p_price > 1000 then raise exception 'bad_price' using errcode = 'P0001'; end if;
  if p_source is null or p_source !~ '^https://' or char_length(p_source) > 300 then raise exception 'bad_source' using errcode = 'P0001'; end if;
  insert into public.ai_model_pricing (model_id, unit_price_usd, source_url, note) values (p_model, p_price, p_source, left(p_note, 200));
  return jsonb_build_object('ok', true);
end $function$;

create or replace function public.admin_pricing_config_set(p_patch jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v public.ai_pricing_config;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_patch) <> 'object' then raise exception 'bad_params' using errcode = 'P0001'; end if;
  update public.ai_pricing_config set
    usd_to_fcfa = case when p_patch ? 'usd_to_fcfa' then (p_patch ->> 'usd_to_fcfa')::numeric else usd_to_fcfa end,
    fcfa_per_credit = case when p_patch ? 'fcfa_per_credit' then (p_patch ->> 'fcfa_per_credit')::numeric else fcfa_per_credit end,
    margin_pct = case when p_patch ? 'margin_pct' then (p_patch ->> 'margin_pct')::numeric else margin_pct end,
    min_margin_pct = case when p_patch ? 'min_margin_pct' then (p_patch ->> 'min_margin_pct')::numeric else min_margin_pct end,
    updated_at = now()
  where id = 1 returning * into v;
  if v.margin_pct is not null and v.min_margin_pct is not null and v.margin_pct < v.min_margin_pct then
    raise exception 'margin_below_min' using errcode = 'P0001';
  end if;
  return jsonb_build_object('ok', true);
end $function$;

revoke all on function public.ai_quote(text, numeric) from public, anon, authenticated;
revoke all on function public.credit_cost(text, jsonb) from public, anon, authenticated;
revoke all on function public.admin_catalog() from public, anon;
revoke all on function public.admin_model_set(text, boolean) from public, anon;
revoke all on function public.admin_model_rename(text, text) from public, anon;
revoke all on function public.admin_price_set(text, numeric, text, text) from public, anon;
revoke all on function public.admin_pricing_config_set(jsonb) from public, anon;
grant execute on function public.admin_catalog() to authenticated;
grant execute on function public.admin_model_set(text, boolean) to authenticated;
grant execute on function public.admin_model_rename(text, text) to authenticated;
grant execute on function public.admin_price_set(text, numeric, text, text) to authenticated;
grant execute on function public.admin_pricing_config_set(jsonb) to authenticated;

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
  perform public.gen_reap();
  select * into v_lim from public.gen_limits where kind = p_kind;
  select count(*) into v_used from public.gen_jobs
    where user_id = v_uid and kind = p_kind and created_at > now() - interval '24 hours' and status not in ('cancelled','expired');
  if v_used >= v_lim.daily_per_user then raise exception 'daily_quota' using errcode = 'P0001'; end if;
  select count(*) into v_active from public.gen_jobs where user_id = v_uid and kind = p_kind and status in ('queued','running');
  if v_active >= v_lim.max_active then raise exception 'too_many_active' using errcode = 'P0001'; end if;
  select * into v_cfg from public.gen_paid_config where id = 1;
  if not coalesce(v_cfg.enabled, false) then raise exception 'paid_off' using errcode = 'P0001'; end if;
  select id into v_model from public.ai_models where studio = p_kind and is_default and active limit 1;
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
