-- Appliquée en ligne sous le nom « daily_image_bonus ».
alter table public.bonus_config add column images int not null default 4;
create table public.bonus_image_log (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, created_at timestamptz not null default now());
create index on public.bonus_image_log (user_id, created_at);
alter table public.bonus_image_log enable row level security;
create function public.bonus_claim_image(p_user uuid) returns jsonb language plpgsql security definer set search_path = '' as $f$
declare c public.bonus_config; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('bonus_image' || p_user::text));
  select * into c from public.bonus_config where id = 1;
  if not c.enabled or not (exists (select 1 from auth.users where id = p_user and created_at > now() - make_interval(hours => c.welcome_hours))
     or exists (select 1 from public.credit_orders where user_id = p_user and status = 'paid' and settled_at > now() - make_interval(days => c.buyer_days))) then
    return jsonb_build_object('ok', false, 'reason', 'bonus_suspended');
  end if;
  if (select count(*) from public.bonus_image_log where user_id = p_user and created_at > now() - interval '24 hours') >= c.images then
    return jsonb_build_object('ok', false, 'reason', 'bonus_used');
  end if;
  insert into public.bonus_image_log (user_id) values (p_user) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $f$;
create function public.bonus_release_image(p_id uuid) returns void language sql security definer set search_path = '' as $f$
  delete from public.bonus_image_log where id = p_id;
$f$;
revoke all on function public.bonus_claim_image(uuid), public.bonus_release_image(uuid) from public, anon, authenticated;
grant execute on function public.bonus_claim_image(uuid), public.bonus_release_image(uuid) to service_role;
do $p$
declare d text := pg_get_functiondef('public.bonus_status()'::regprocedure); a text := $a$'next_at', v_next, $a$;
begin
  if position(a in d) = 0 then raise exception 'repère absent'; end if;
  execute replace(d, a, a || $b$'image_left', case when v_state in ('welcome','buyer') then greatest(c.images - (select count(*) from public.bonus_image_log where user_id = v_uid and created_at > now() - interval '24 hours'), 0) else 0 end, $b$);
end $p$;
