create table public.bonus_config (
  id int primary key default 1 check (id = 1), enabled boolean not null default true,
  welcome_hours int not null default 48, welcome_music int not null default 2,
  buyer_days int not null default 30, buyer_music int not null default 1,
  max_seconds int not null default 30, daily_cap_usd numeric not null default 0.50);
insert into public.bonus_config (id) values (1);
alter table public.bonus_config enable row level security;

create function public.bonus_status() returns jsonb language plpgsql security definer set search_path = '' as $f$
declare v_uid uuid := auth.uid(); c public.bonus_config; v_state text := 'suspended'; v_quota int := 0; v_used int; v_all int; v_price numeric; v_next timestamptz;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select * into c from public.bonus_config where id = 1;
  if exists (select 1 from auth.users where id = v_uid and created_at > now() - make_interval(hours => c.welcome_hours)) then v_state := 'welcome'; v_quota := c.welcome_music;
  elsif exists (select 1 from public.credit_orders where user_id = v_uid and status = 'paid' and settled_at > now() - make_interval(days => c.buyer_days)) then v_state := 'buyer'; v_quota := c.buyer_music;
  end if;
  if not c.enabled then v_state := 'off'; v_quota := 0; end if;
  select count(*), min(created_at) + interval '24 hours' into v_used, v_next from public.gen_jobs
    where user_id = v_uid and kind = 'music' and params ? 'bonus' and created_at > now() - interval '24 hours' and status not in ('failed','cancelled','expired');
  select count(*) into v_all from public.gen_jobs where kind = 'music' and params ? 'bonus' and created_at > now() - interval '24 hours' and status not in ('failed','cancelled','expired');
  select unit_price_usd into v_price from public.ai_model_pricing where model_id = public.ai_pick_model('music', '{}'::jsonb) order by checked_at desc, id desc limit 1;
  return jsonb_build_object('state', v_state, 'quota', v_quota, 'left', greatest(v_quota - v_used, 0), 'next_at', v_next, 'seconds', c.max_seconds,
    'budget_ok', v_price is not null and (v_all + 1) * v_price * c.max_seconds <= c.daily_cap_usd);
end $f$;
revoke all on function public.bonus_status() from public, anon;
grant execute on function public.bonus_status() to authenticated;

create function pg_temp.patch(sig text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(('public.' || sig)::regprocedure);
begin
  if position(a in d) = 0 then raise exception 'repère absent : %', a; end if;
  execute replace(d, a, b);
end $f$;
select pg_temp.patch('gen_enqueue(text,text,jsonb)', $a$  if v_params ? 'seconds' then$a$, $b$  v_params := v_params - 'bonus';
  if v_params ? 'seconds' then$b$);
select pg_temp.patch('gen_enqueue(text,text,jsonb)', $a$  if coalesce(v_credits_on, false) then
    v_cost := public.credit_cost(p_kind, v_params);$a$, $b$  if p_kind = 'music' and coalesce(v_secs, 20) <= (select max_seconds from public.bonus_config where id = 1) then
    perform pg_advisory_xact_lock(hashtext('terminator_bonus'));
    if (select (s ->> 'left')::int > 0 and (s ->> 'budget_ok')::boolean from (select public.bonus_status() s) x) then
      v_params := v_params || '{"bonus": true}'::jsonb; v_credits_on := false;
    end if;
  end if;
  if coalesce(v_credits_on, false) then
    v_cost := public.credit_cost(p_kind, v_params);$b$);
