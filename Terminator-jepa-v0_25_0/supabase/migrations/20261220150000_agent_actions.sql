create table public.agent_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mission_id uuid references public.agent_missions(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  connector text not null check (connector in ('email','telegram','slack')),
  origin text not null default 'user' check (origin in ('user','agent')),
  agent_slug text,
  summary text not null check (char_length(summary) between 3 and 200),
  params jsonb not null,
  status text not null default 'pending_approval' check (status in ('pending_approval','approved','running','sent','failed','rejected','cancelled','expired')),
  error_code text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz not null default now() + interval '3 days'
);
create index agent_actions_user_idx on public.agent_actions (user_id, created_at desc);
create index agent_actions_open_idx on public.agent_actions (status) where status in ('pending_approval','approved','running');

alter table public.agent_actions enable row level security;
create policy "actions: lecture propre" on public.agent_actions for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.agent_actions from anon, authenticated;
grant select on public.agent_actions to authenticated;

create function public.agent__action_valid(p_connector text, p_params jsonb)
 returns jsonb language plpgsql immutable set search_path to ''
as $$
declare v_to text; v_subject text; v_body text; v_text text;
begin
  if p_params is null or jsonb_typeof(p_params) <> 'object' then raise exception 'bad_params'; end if;
  if p_connector = 'email' then
    if exists (select 1 from jsonb_object_keys(p_params) k where k not in ('to','subject','body')) then raise exception 'bad_params'; end if;
    if jsonb_typeof(p_params->'to') is distinct from 'string' or jsonb_typeof(p_params->'subject') is distinct from 'string' or jsonb_typeof(p_params->'body') is distinct from 'string' then raise exception 'bad_params'; end if;
    v_to := btrim(p_params->>'to'); v_subject := btrim(p_params->>'subject'); v_body := btrim(p_params->>'body');
    if char_length(v_to) > 254 or v_to !~ '^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$' then raise exception 'bad_params'; end if;
    if char_length(v_subject) not between 1 and 150 or v_subject ~ '[\r\n]' then raise exception 'bad_params'; end if;
    if char_length(v_body) not between 1 and 5000 then raise exception 'bad_params'; end if;
    return jsonb_build_object('to', v_to, 'subject', v_subject, 'body', v_body);
  elsif p_connector in ('telegram','slack') then
    if exists (select 1 from jsonb_object_keys(p_params) k where k <> 'text') then raise exception 'bad_params'; end if;
    if jsonb_typeof(p_params->'text') is distinct from 'string' then raise exception 'bad_params'; end if;
    v_text := btrim(p_params->>'text');
    if char_length(v_text) not between 1 and 3500 then raise exception 'bad_params'; end if;
    return jsonb_build_object('text', v_text);
  end if;
  raise exception 'bad_connector';
end $$;

create function public.agent__action_insert(p_user uuid, p_mission uuid, p_task uuid, p_agent text, p_origin text, p_connector text, p_summary text, p_params jsonb)
 returns uuid language plpgsql security definer set search_path to ''
as $$
declare v_params jsonb; v_summary text := btrim(coalesce(p_summary, '')); v_id uuid;
begin
  if char_length(v_summary) not between 3 and 200 then raise exception 'bad_summary'; end if;
  v_params := public.agent__action_valid(p_connector, p_params);
  if (select count(*) from public.agent_actions where user_id = p_user and status = 'pending_approval' and expires_at > now()) >= 10 then raise exception 'too_many_pending'; end if;
  if (select count(*) from public.agent_actions where user_id = p_user and created_at > now() - interval '24 hours') >= 30 then raise exception 'daily_quota'; end if;
  insert into public.agent_actions (user_id, mission_id, task_id, agent_slug, origin, connector, summary, params)
  values (p_user, p_mission, p_task, p_agent, p_origin, p_connector, v_summary, v_params) returning id into v_id;
  return v_id;
end $$;

create function public.action_create(p_connector text, p_summary text, p_params jsonb)
 returns uuid language plpgsql security definer set search_path to ''
as $$
begin
  return public.agent__action_insert(public.agent__uid(), null, null, null, 'user', p_connector, p_summary, p_params);
end $$;

create function public.action_propose(p_user uuid, p_mission uuid, p_task uuid, p_agent text, p_connector text, p_summary text, p_params jsonb)
 returns uuid language plpgsql security definer set search_path to ''
as $$
begin
  if p_task is null or not exists (select 1 from public.tasks where id = p_task and user_id = p_user) then raise exception 'not_found'; end if;
  if p_mission is not null and not exists (select 1 from public.agent_missions where id = p_mission and user_id = p_user) then raise exception 'not_found'; end if;
  return public.agent__action_insert(p_user, p_mission, p_task, p_agent, 'agent', p_connector, p_summary, p_params);
end $$;

create function public.action_decide(p_id uuid, p_approve boolean)
 returns text language plpgsql security definer set search_path to ''
as $$
declare a public.agent_actions%rowtype;
begin
  select * into a from public.agent_actions where id = p_id and user_id = public.agent__uid() and status = 'pending_approval' for update;
  if not found then raise exception 'not_found'; end if;
  if a.expires_at <= now() then
    update public.agent_actions set status = 'expired', finished_at = now() where id = a.id;
    return 'expired';
  end if;
  update public.agent_actions set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now() where id = a.id;
  return case when p_approve then 'approved' else 'rejected' end;
end $$;

create function public.action_cancel(p_id uuid)
 returns void language plpgsql security definer set search_path to ''
as $$
begin
  update public.agent_actions set status = 'cancelled', finished_at = now() where id = p_id and user_id = public.agent__uid() and status in ('pending_approval','approved');
  if not found then raise exception 'not_found'; end if;
end $$;

create function public.action_claim(p_id uuid, p_user uuid)
 returns jsonb language plpgsql security definer set search_path to ''
as $$
declare a public.agent_actions%rowtype; cap integer; used integer;
begin
  update public.agent_actions set status = 'failed', error_code = 'interrupted', finished_at = now() where user_id = p_user and status = 'running' and started_at < now() - interval '5 minutes';
  select * into a from public.agent_actions where id = p_id and user_id = p_user and status = 'approved' for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  cap := case a.connector when 'email' then 10 else 30 end;
  select count(*) into used from public.agent_actions where user_id = p_user and connector = a.connector and status in ('running','sent') and started_at > now() - interval '24 hours';
  if used >= cap then return jsonb_build_object('ok', false, 'code', 'daily_cap'); end if;
  update public.agent_actions set status = 'running', started_at = now() where id = a.id;
  return jsonb_build_object('ok', true, 'connector', a.connector, 'params', a.params);
end $$;

create function public.action_finish(p_id uuid, p_ok boolean, p_code text)
 returns void language plpgsql security definer set search_path to ''
as $$
begin
  update public.agent_actions set status = case when p_ok then 'sent' else 'failed' end, error_code = case when p_ok then null else left(coalesce(p_code, 'failed'), 40) end, finished_at = now() where id = p_id and status = 'running';
end $$;

revoke execute on function public.agent__action_valid(text, jsonb) from public, anon, authenticated;
revoke execute on function public.agent__action_insert(uuid, uuid, uuid, text, text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.action_propose(uuid, uuid, uuid, text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.action_claim(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.action_finish(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.action_propose(uuid, uuid, uuid, text, text, text, jsonb) to service_role;
grant execute on function public.action_claim(uuid, uuid) to service_role;
grant execute on function public.action_finish(uuid, boolean, text) to service_role;
revoke execute on function public.action_create(text, text, jsonb) from public, anon;
revoke execute on function public.action_decide(uuid, boolean) from public, anon;
revoke execute on function public.action_cancel(uuid) from public, anon;
grant execute on function public.action_create(text, text, jsonb) to authenticated;
grant execute on function public.action_decide(uuid, boolean) to authenticated;
grant execute on function public.action_cancel(uuid) to authenticated;
