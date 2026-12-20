create table if not exists public.credit_config (
  id integer primary key default 1 check (id = 1),
  enabled boolean not null default false,
  merchant_name text not null default 'TERMINATOR JEPA' check (char_length(merchant_name) between 1 and 40),
  merchant_orange text check (merchant_orange is null or merchant_orange ~ '^[0-9]{8,10}$'),
  merchant_moov text check (merchant_moov is null or merchant_moov ~ '^[0-9]{8,10}$'),
  video_credits integer not null default 10 check (video_credits between 1 and 10000),
  music_credits_per_30s integer not null default 1 check (music_credits_per_30s between 1 and 10000),
  order_hours integer not null default 24 check (order_hours in (1, 24, 168, 720)),
  max_orders_per_hour integer not null default 5 check (max_orders_per_hour between 1 and 30),
  updated_at timestamptz not null default now()
);
insert into public.credit_config (id) values (1) on conflict do nothing;

create table if not exists public.credit_packs (
  id text primary key check (id ~ '^[a-z0-9_-]{1,40}$'),
  label text not null check (char_length(label) between 1 and 60),
  credits integer not null check (credits between 1 and 1000000),
  price_fcfa integer not null check (price_fcfa between 1 and 5000000),
  active boolean not null default true,
  sort integer not null default 0
);
insert into public.credit_packs (id, label, credits, price_fcfa, sort) values
  ('decouverte', 'Découverte', 10, 500, 1),
  ('standard', 'Standard', 22, 1000, 2),
  ('creatif', 'Créatif', 60, 2500, 3),
  ('pro', 'Pro', 130, 5000, 4)
on conflict do nothing;

create table if not exists public.credit_wallets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  balance integer not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.credit_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_id text not null,
  credits integer not null check (credits > 0),
  amount_fcfa integer not null check (amount_fcfa > 0),
  status text not null default 'creating' check (status in ('creating', 'pending', 'paid', 'to_check', 'expired', 'failed')),
  maya_id text unique,
  maya_key text,
  detail text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  settled_at timestamptz
);
create index if not exists credit_orders_user_idx on public.credit_orders (user_id, created_at desc);

create table if not exists public.credit_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  delta integer not null check (delta <> 0),
  reason text not null check (reason in ('purchase', 'generation', 'refund', 'admin')),
  job_id uuid,
  order_id uuid,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists credit_ledger_user_idx on public.credit_ledger (user_id, id desc);
create unique index if not exists credit_ledger_one_purchase on public.credit_ledger (order_id) where reason = 'purchase';
create unique index if not exists credit_ledger_one_charge on public.credit_ledger (job_id) where reason = 'generation';
create unique index if not exists credit_ledger_one_refund on public.credit_ledger (job_id) where reason = 'refund';

alter table public.gen_jobs add column if not exists credits_charged integer not null default 0 check (credits_charged >= 0);

alter table public.credit_config enable row level security;
alter table public.credit_packs enable row level security;
alter table public.credit_wallets enable row level security;
alter table public.credit_orders enable row level security;
alter table public.credit_ledger enable row level security;
revoke all on public.credit_config, public.credit_packs, public.credit_wallets, public.credit_orders, public.credit_ledger from anon, authenticated;

create or replace function public.credit_cost(p_kind text, p_params jsonb)
 returns integer
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_cfg public.credit_config; v_secs numeric;
begin
  select * into v_cfg from public.credit_config where id = 1;
  if p_kind = 'video' then return v_cfg.video_credits; end if;
  v_secs := case when jsonb_typeof(p_params -> 'seconds') = 'number' then (p_params ->> 'seconds')::numeric else 20 end;
  return v_cfg.music_credits_per_30s * greatest(1, ceil(v_secs / 30.0))::int;
end $function$;

create or replace function public.gen_jobs_credit_refund()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if old.credits_charged > 0 and new.credits_charged = old.credits_charged
     and (new.status in ('failed', 'cancelled', 'expired') or new.backend = 'free') then
    insert into public.credit_wallets (user_id, balance) values (old.user_id, old.credits_charged)
      on conflict (user_id) do update set balance = public.credit_wallets.balance + excluded.balance, updated_at = now();
    insert into public.credit_ledger (user_id, delta, reason, job_id, note)
      values (old.user_id, old.credits_charged, 'refund', old.id, 'Remboursement automatique');
    new.credits_charged := 0;
  end if;
  return new;
end $function$;

drop trigger if exists gen_jobs_credit_refund on public.gen_jobs;
create trigger gen_jobs_credit_refund before update on public.gen_jobs
  for each row execute function public.gen_jobs_credit_refund();

create or replace function public.gen_enqueue(p_kind text, p_prompt text, p_params jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid(); v_lim public.gen_limits; v_used int; v_active int; v_job public.gen_jobs; v_pos int; v_cfg public.gen_paid_config; v_paid boolean := false;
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
  if v_long and not coalesce(v_cfg.enabled, false) then raise exception 'long_music_off' using errcode = 'P0001'; end if;
  if v_long or (v_cfg.enabled and (v_cfg.mode = 'always' or not exists (
       select 1 from public.gen_workers where revoked_at is null and last_seen_at > now() - interval '3 minutes' and p_kind = any(kinds) and name <> 'fal-paid'))) then
    v_paid := true;
  end if;
  select coalesce(enabled, false) into v_credits_on from public.credit_config where id = 1;
  if v_paid and coalesce(v_credits_on, false) then
    v_cost := public.credit_cost(p_kind, v_params);
    select balance into v_bal from public.credit_wallets where user_id = v_uid;
    if coalesce(v_bal, 0) < v_cost then
      if v_long or v_cfg.mode = 'always' then raise exception 'insufficient_credits' using errcode = 'P0001'; end if;
      v_paid := false; v_cost := 0;
    end if;
  end if;
  insert into public.gen_jobs (user_id, kind, prompt, params, status_detail, backend)
    values (v_uid, p_kind, v_prompt, v_params, 'En file d’attente', case when v_paid then 'paid' else 'free' end) returning * into v_job;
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

create or replace function public.credit_overview()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_uid uuid := auth.uid(); v_cfg public.credit_config; v_bal int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select * into v_cfg from public.credit_config where id = 1;
  select coalesce(balance, 0) into v_bal from public.credit_wallets where user_id = v_uid;
  v_bal := coalesce(v_bal, 0);
  if not coalesce(v_cfg.enabled, false) then
    return jsonb_build_object('enabled', false, 'balance', v_bal);
  end if;
  return jsonb_build_object(
    'enabled', true,
    'balance', v_bal,
    'costs', jsonb_build_object('video', v_cfg.video_credits, 'music_30s', v_cfg.music_credits_per_30s),
    'packs', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'label', p.label, 'credits', p.credits, 'price_fcfa', p.price_fcfa) order by p.sort, p.price_fcfa)
                         from public.credit_packs p where p.active), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('delta', l.delta, 'reason', l.reason, 'at', l.created_at) order by l.id desc)
                           from (select * from public.credit_ledger where user_id = v_uid order by id desc limit 15) l), '[]'::jsonb),
    'order', (select jsonb_build_object('id', o.id, 'status', o.status, 'credits', o.credits, 'amount_fcfa', o.amount_fcfa, 'maya_id', o.maya_id, 'expires_at', o.expires_at)
                from public.credit_orders o
               where o.user_id = v_uid and o.status in ('pending', 'to_check', 'expired') and o.maya_id is not null and o.created_at > now() - interval '7 days'
               order by o.created_at desc limit 1));
end $function$;

create or replace function public.credit_order_start(p_user uuid, p_pack text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_cfg public.credit_config; v_pack public.credit_packs; v_recent int; v_id uuid;
begin
  select * into v_cfg from public.credit_config where id = 1;
  if not coalesce(v_cfg.enabled, false) then return jsonb_build_object('ok', false, 'reason', 'disabled'); end if;
  if v_cfg.merchant_orange is null and v_cfg.merchant_moov is null then return jsonb_build_object('ok', false, 'reason', 'not_configured'); end if;
  select * into v_pack from public.credit_packs where id = p_pack and active;
  if not found then return jsonb_build_object('ok', false, 'reason', 'pack_unavailable'); end if;
  update public.credit_orders set status = 'failed', detail = 'abandoned', settled_at = now()
    where user_id = p_user and status = 'creating' and created_at < now() - interval '5 minutes';
  update public.credit_orders set status = 'expired', settled_at = now()
    where user_id = p_user and status = 'pending' and expires_at < now();
  select count(*) into v_recent from public.credit_orders where user_id = p_user and created_at > now() - interval '1 hour';
  if v_recent >= v_cfg.max_orders_per_hour then return jsonb_build_object('ok', false, 'reason', 'too_many_orders'); end if;
  insert into public.credit_orders (user_id, pack_id, credits, amount_fcfa, expires_at)
    values (p_user, v_pack.id, v_pack.credits, v_pack.price_fcfa, now() + make_interval(hours => v_cfg.order_hours)) returning id into v_id;
  return jsonb_build_object('ok', true, 'order_id', v_id, 'credits', v_pack.credits, 'amount_fcfa', v_pack.price_fcfa,
    'name', v_cfg.merchant_name, 'orange', v_cfg.merchant_orange, 'moov', v_cfg.merchant_moov, 'hours', v_cfg.order_hours,
    'description', left('Credits ' || v_pack.label || ' - ' || v_pack.credits, 120));
end $function$;

create or replace function public.credit_order_attach(p_order uuid, p_maya_id text, p_maya_key text)
 returns boolean
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  update public.credit_orders set maya_id = p_maya_id, maya_key = p_maya_key, status = 'pending'
    where id = p_order and status = 'creating' and maya_id is null;
  return found;
end $function$;

create or replace function public.credit_order_fail(p_order uuid, p_detail text)
 returns void
 language sql
 security definer
 set search_path to ''
as $function$
  update public.credit_orders set status = 'failed', detail = left(coalesce(p_detail, 'failed'), 80), settled_at = now()
    where id = p_order and status = 'creating';
$function$;

create or replace function public.credit_order_expire(p_order uuid)
 returns void
 language sql
 security definer
 set search_path to ''
as $function$
  update public.credit_orders set status = 'expired', settled_at = now() where id = p_order and status = 'pending' and expires_at < now();
$function$;

create or replace function public.credit_order_settle(p_order uuid, p_state text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_o public.credit_orders; v_bal int;
begin
  if p_state not in ('paid', 'to_check') then raise exception 'bad_state' using errcode = 'P0001'; end if;
  select * into v_o from public.credit_orders where id = p_order for update;
  if not found or v_o.maya_id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_o.status = 'paid' then
    select balance into v_bal from public.credit_wallets where user_id = v_o.user_id;
    return jsonb_build_object('ok', true, 'state', 'paid', 'already', true, 'credits', v_o.credits, 'balance', coalesce(v_bal, 0));
  end if;
  if v_o.status not in ('pending', 'to_check', 'expired') then return jsonb_build_object('ok', false, 'reason', 'not_settleable'); end if;
  if p_state = 'to_check' then
    update public.credit_orders set status = 'to_check' where id = p_order and status in ('pending', 'expired');
    return jsonb_build_object('ok', true, 'state', 'to_check');
  end if;
  update public.credit_orders set status = 'paid', settled_at = now() where id = p_order;
  insert into public.credit_wallets (user_id, balance) values (v_o.user_id, v_o.credits)
    on conflict (user_id) do update set balance = public.credit_wallets.balance + excluded.balance, updated_at = now()
    returning balance into v_bal;
  insert into public.credit_ledger (user_id, delta, reason, order_id, note) values (v_o.user_id, v_o.credits, 'purchase', v_o.id, v_o.pack_id);
  return jsonb_build_object('ok', true, 'state', 'paid', 'already', false, 'credits', v_o.credits, 'balance', v_bal);
end $function$;

create or replace function public.credit_order_approve(p_order uuid)
 returns jsonb
 language sql
 security definer
 set search_path to ''
as $function$
  select public.credit_order_settle(p_order, 'paid');
$function$;

create or replace function public.credit_admin_grant(p_user uuid, p_amount integer, p_note text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_bal int;
begin
  if p_amount is null or p_amount = 0 then raise exception 'bad_amount' using errcode = 'P0001'; end if;
  update public.credit_wallets set balance = balance + p_amount, updated_at = now() where user_id = p_user returning balance into v_bal;
  if not found then
    if p_amount < 0 then raise exception 'insufficient_credits' using errcode = 'P0001'; end if;
    insert into public.credit_wallets (user_id, balance) values (p_user, p_amount) returning balance into v_bal;
  end if;
  insert into public.credit_ledger (user_id, delta, reason, note) values (p_user, p_amount, 'admin', left(p_note, 200));
  return jsonb_build_object('ok', true, 'balance', v_bal);
end $function$;

revoke all on function public.credit_cost(text, jsonb) from public, anon, authenticated;
revoke all on function public.gen_jobs_credit_refund() from public, anon, authenticated;
revoke all on function public.credit_overview() from public, anon;
grant execute on function public.credit_overview() to authenticated;
revoke all on function public.credit_order_start(uuid, text) from public, anon, authenticated;
revoke all on function public.credit_order_attach(uuid, text, text) from public, anon, authenticated;
revoke all on function public.credit_order_fail(uuid, text) from public, anon, authenticated;
revoke all on function public.credit_order_expire(uuid) from public, anon, authenticated;
revoke all on function public.credit_order_settle(uuid, text) from public, anon, authenticated;
revoke all on function public.credit_order_approve(uuid) from public, anon, authenticated;
revoke all on function public.credit_admin_grant(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.credit_order_start(uuid, text) to service_role;
grant execute on function public.credit_order_attach(uuid, text, text) to service_role;
grant execute on function public.credit_order_fail(uuid, text) to service_role;
grant execute on function public.credit_order_expire(uuid) to service_role;
grant execute on function public.credit_order_settle(uuid, text) to service_role;
grant execute on function public.credit_order_approve(uuid) to service_role;
grant execute on function public.credit_admin_grant(uuid, integer, text) to service_role;
grant all on public.credit_config, public.credit_packs, public.credit_wallets, public.credit_orders, public.credit_ledger to service_role;
