create table if not exists public.app_admins (
  email text primary key check (email = lower(email))
);
insert into public.app_admins (email) values ('oumarmahamanenabo@gmail.com') on conflict do nothing;
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;
grant all on public.app_admins to service_role;

create or replace function public.is_admin()
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select exists (
    select 1 from auth.users u join public.app_admins a on a.email = lower(u.email)
    where u.id = auth.uid() and u.email_confirmed_at is not null);
$function$;

create or replace function public.admin_overview()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'paid', (select jsonb_build_object('enabled', enabled, 'mode', mode, 'daily_budget_cents', daily_budget_cents,
               'user_daily_video', user_daily_video, 'user_daily_music', user_daily_music) from public.gen_paid_config where id = 1),
    'spent_24h_cents', coalesce((select sum(est_cents) from public.gen_paid_log where created_at > now() - interval '24 hours'), 0),
    'credits', (select jsonb_build_object('enabled', enabled, 'merchant_name', merchant_name, 'merchant_orange', merchant_orange,
               'merchant_moov', merchant_moov, 'video_credits', video_credits, 'music_credits_per_30s', music_credits_per_30s,
               'order_hours', order_hours) from public.credit_config where id = 1),
    'packs', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'label', label, 'credits', credits, 'price_fcfa', price_fcfa, 'active', active, 'sort', sort) order by sort, price_fcfa) from public.credit_packs), '[]'::jsonb),
    'to_check', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'email', u.email, 'credits', o.credits, 'amount_fcfa', o.amount_fcfa, 'at', o.created_at) order by o.created_at)
                            from public.credit_orders o join auth.users u on u.id = o.user_id where o.status = 'to_check'), '[]'::jsonb),
    'sales_7d_fcfa', coalesce((select sum(amount_fcfa) from public.credit_orders where status = 'paid' and settled_at > now() - interval '7 days'), 0));
end $function$;

create or replace function public.admin_set_paid(p_patch jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_patch) <> 'object' then raise exception 'bad_params' using errcode = 'P0001'; end if;
  update public.gen_paid_config set
    enabled = case when p_patch ? 'enabled' then (p_patch ->> 'enabled')::boolean else enabled end,
    mode = case when p_patch ? 'mode' then p_patch ->> 'mode' else mode end,
    daily_budget_cents = case when p_patch ? 'daily_budget_cents' then (p_patch ->> 'daily_budget_cents')::int else daily_budget_cents end,
    user_daily_video = case when p_patch ? 'user_daily_video' then (p_patch ->> 'user_daily_video')::int else user_daily_video end,
    user_daily_music = case when p_patch ? 'user_daily_music' then (p_patch ->> 'user_daily_music')::int else user_daily_music end,
    updated_at = now()
  where id = 1;
  return jsonb_build_object('ok', true);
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
    order_hours = case when p_patch ? 'order_hours' then (p_patch ->> 'order_hours')::int else order_hours end,
    updated_at = now()
  where id = 1 returning * into v;
  if v.enabled and v.merchant_orange is null and v.merchant_moov is null then raise exception 'merchant_required' using errcode = 'P0001'; end if;
  return jsonb_build_object('ok', true);
end $function$;

create or replace function public.admin_pack_save(p_id text, p_label text, p_credits integer, p_price_fcfa integer, p_active boolean default true, p_sort integer default 0)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  insert into public.credit_packs (id, label, credits, price_fcfa, active, sort)
    values (p_id, btrim(p_label), p_credits, p_price_fcfa, coalesce(p_active, true), coalesce(p_sort, 0))
    on conflict (id) do update set label = excluded.label, credits = excluded.credits, price_fcfa = excluded.price_fcfa, active = excluded.active, sort = excluded.sort;
  return jsonb_build_object('ok', true);
end $function$;

create or replace function public.admin_order_approve(p_order uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  return public.credit_order_settle(p_order, 'paid');
end $function$;

create or replace function public.admin_grant_by_email(p_email text, p_amount integer, p_note text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_uid uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'P0001'; end if;
  select id into v_uid from auth.users where lower(email) = lower(btrim(p_email));
  if v_uid is null then raise exception 'user_not_found' using errcode = 'P0001'; end if;
  return public.credit_admin_grant(v_uid, p_amount, p_note);
end $function$;

revoke all on function public.is_admin() from public, anon;
revoke all on function public.admin_overview() from public, anon;
revoke all on function public.admin_set_paid(jsonb) from public, anon;
revoke all on function public.admin_set_credits(jsonb) from public, anon;
revoke all on function public.admin_pack_save(text, text, integer, integer, boolean, integer) from public, anon;
revoke all on function public.admin_order_approve(uuid) from public, anon;
revoke all on function public.admin_grant_by_email(text, integer, text) from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.admin_overview() to authenticated;
grant execute on function public.admin_set_paid(jsonb) to authenticated;
grant execute on function public.admin_set_credits(jsonb) to authenticated;
grant execute on function public.admin_pack_save(text, text, integer, integer, boolean, integer) to authenticated;
grant execute on function public.admin_order_approve(uuid) to authenticated;
grant execute on function public.admin_grant_by_email(text, integer, text) to authenticated;
