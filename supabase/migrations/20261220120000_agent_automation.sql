create extension if not exists pg_net;
create extension if not exists pg_cron;

create table public.automation_config (
  id integer primary key default 1 check (id = 1),
  enabled boolean not null default true,
  tick_url text not null default 'https://echpzhveriistjhmwmba.supabase.co/functions/v1/agent-tick',
  tick_secret text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  user_daily_tasks integer not null default 30 check (user_daily_tasks between 1 and 500),
  global_daily_tasks integer not null default 300 check (global_daily_tasks between 1 and 5000),
  max_schedules integer not null default 10 check (max_schedules between 0 and 50),
  max_steps integer not null default 4 check (max_steps between 1 and 6),
  max_waiting integer not null default 10 check (max_waiting between 1 and 100),
  updated_at timestamptz not null default now()
);
insert into public.automation_config (id) values (1);
alter table public.automation_config enable row level security;
revoke all on public.automation_config from anon, authenticated;

create table public.agent_missions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  goal text not null check (char_length(goal) between 3 and 2000),
  status text not null default 'planning' check (status in ('planning','running','waiting_validation','done','failed','cancelled')),
  result text,
  error_code text,
  origin text not null default 'manual' check (origin in ('manual','schedule')),
  schedule_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index agent_missions_user_idx on public.agent_missions (user_id, created_at desc);

create table public.agent_schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  agent_slug text references public.agents(slug),
  prompt text not null check (char_length(prompt) between 3 and 2000),
  every_minutes integer not null check (every_minutes between 60 and 10080),
  enabled boolean not null default true,
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  last_status text,
  failures integer not null default 0,
  run_count integer not null default 0,
  created_at timestamptz not null default now()
);
create index agent_schedules_due_idx on public.agent_schedules (next_run_at) where enabled;
create index agent_schedules_user_idx on public.agent_schedules (user_id);

alter table public.agent_missions add constraint agent_missions_schedule_fkey foreign key (schedule_id) references public.agent_schedules(id) on delete set null;

do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.tasks'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%status%';
  if c is not null then execute format('alter table public.tasks drop constraint %I', c); end if;
end $$;
alter table public.tasks add constraint tasks_status_check check (status in ('pending','running','done','failed','cancelled','waiting_validation'));
alter table public.tasks
  add column agent_slug text references public.agents(slug),
  add column mission_id uuid references public.agent_missions(id) on delete cascade,
  add column position integer not null default 0,
  add column step_kind text not null default 'work' check (step_kind in ('plan','work','final')),
  add column origin text not null default 'manual' check (origin in ('manual','schedule')),
  add column schedule_id uuid references public.agent_schedules(id) on delete set null,
  add column attempts integer not null default 0,
  add column max_attempts integer not null default 2,
  add column next_run_at timestamptz not null default now(),
  add column lease_expires_at timestamptz,
  add column started_at timestamptz,
  add column finished_at timestamptz,
  add column run_id uuid;
alter table public.tasks add constraint tasks_agent_required check (kind <> 'agent' or agent_slug is not null);
create index tasks_agent_queue_idx on public.tasks (next_run_at) where kind = 'agent' and status = 'pending';
create index tasks_mission_idx on public.tasks (mission_id, position);
create index tasks_user_created_idx on public.tasks (user_id, created_at desc);

alter table public.agent_runs drop constraint agent_runs_task_id_fkey;
alter table public.agent_runs add constraint agent_runs_task_id_fkey foreign key (task_id) references public.tasks(id) on delete set null;

alter table public.agent_missions enable row level security;
alter table public.agent_schedules enable row level security;
create policy "missions: lecture propre" on public.agent_missions for select to authenticated using (user_id = (select auth.uid()));
create policy "schedules: lecture propre" on public.agent_schedules for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.agent_missions from anon, authenticated;
revoke all on public.agent_schedules from anon, authenticated;
grant select on public.agent_missions to authenticated;
grant select on public.agent_schedules to authenticated;
revoke all on public.tasks from anon;
revoke insert, update, delete, truncate, references, trigger on public.tasks from authenticated;
revoke all on public.agent_runs from anon;
revoke insert, update, delete, truncate, references, trigger on public.agent_runs from authenticated;
revoke all on public.agents from anon;
revoke insert, update, delete, truncate, references, trigger on public.agents from authenticated;

create function public.agent__uid()
 returns uuid language plpgsql stable set search_path to ''
as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'not_authenticated'; end if;
  return u;
end $$;

create function public.agent__quota_ok(p_user uuid)
 returns void language plpgsql security definer set search_path to ''
as $$
declare cfg public.automation_config%rowtype; used integer; glob integer; waiting integer;
begin
  select * into cfg from public.automation_config where id = 1;
  if not found or not cfg.enabled then raise exception 'automation_off'; end if;
  select count(*) into used from public.tasks where user_id = p_user and kind = 'agent' and created_at > now() - interval '24 hours';
  if used >= cfg.user_daily_tasks then raise exception 'daily_quota'; end if;
  select count(*) into glob from public.tasks where kind = 'agent' and created_at > now() - interval '24 hours';
  if glob >= cfg.global_daily_tasks then raise exception 'busy'; end if;
  select (select count(*) from public.tasks where user_id = p_user and kind = 'agent' and mission_id is null and status = 'waiting_validation')
       + (select count(*) from public.agent_missions where user_id = p_user and status = 'waiting_validation') into waiting;
  if waiting >= cfg.max_waiting then raise exception 'too_many_waiting'; end if;
end $$;

create function public.agent__text_agent(p_slug text)
 returns boolean language sql stable security definer set search_path to ''
as $$ select exists (select 1 from public.agents where slug = p_slug and 'gemini' = any(allowed_tools)); $$;

create function public.agent__insert_mission(p_user uuid, p_goal text, p_origin text, p_schedule uuid)
 returns uuid language plpgsql security definer set search_path to ''
as $$
declare m uuid;
begin
  insert into public.agent_missions (user_id, goal, origin, schedule_id) values (p_user, p_goal, p_origin, p_schedule) returning id into m;
  insert into public.tasks (user_id, kind, agent_slug, mission_id, position, step_kind, origin, schedule_id, payload)
  values (p_user, 'agent', 'principal', m, 0, 'plan', p_origin, p_schedule, jsonb_build_object('prompt', p_goal));
  return m;
end $$;

create function public.agent__fire_schedule(p_id uuid)
 returns text language plpgsql security definer set search_path to ''
as $$
declare s public.agent_schedules%rowtype; code text;
begin
  select * into s from public.agent_schedules where id = p_id;
  if not found then return 'gone'; end if;
  if exists (select 1 from public.tasks where schedule_id = s.id and status in ('pending','running','waiting_validation'))
     or exists (select 1 from public.agent_missions where schedule_id = s.id and status in ('planning','running','waiting_validation')) then
    return 'skipped_busy';
  end if;
  begin
    perform public.agent__quota_ok(s.user_id);
  exception when others then
    code := sqlerrm;
    return case when code = 'too_many_waiting' then 'skipped_waiting' else 'skipped_cap' end;
  end;
  if s.agent_slug is null then
    perform public.agent__insert_mission(s.user_id, s.prompt, 'schedule', s.id);
  else
    insert into public.tasks (user_id, kind, agent_slug, origin, schedule_id, payload)
    values (s.user_id, 'agent', s.agent_slug, 'schedule', s.id, jsonb_build_object('prompt', s.prompt));
  end if;
  return 'created';
end $$;

create function public.agent_schedule_fire()
 returns integer language plpgsql security definer set search_path to ''
as $$
declare s record; r text; n integer := 0;
begin
  for s in select id, every_minutes from public.agent_schedules where enabled and next_run_at <= now() order by next_run_at limit 50 for update skip locked loop
    r := public.agent__fire_schedule(s.id);
    update public.agent_schedules
       set next_run_at = now() + make_interval(mins => s.every_minutes),
           last_status = r,
           last_run_at = case when r = 'created' then now() else last_run_at end,
           run_count = run_count + case when r = 'created' then 1 else 0 end
     where id = s.id;
    if r = 'created' then n := n + 1; end if;
  end loop;
  return n;
end $$;

create function public.agent_claim(p_limit integer default 3, p_lease integer default 240)
 returns setof public.tasks language plpgsql security definer set search_path to ''
as $$
declare r public.tasks; rid uuid;
begin
  for r in
    with c as (
      select t.id from public.tasks t
      where t.kind = 'agent' and t.status = 'pending' and t.next_run_at <= now()
        and (t.mission_id is null or (
          exists (select 1 from public.agent_missions m where m.id = t.mission_id and m.status in ('planning','running'))
          and not exists (select 1 from public.tasks p where p.mission_id = t.mission_id and p.position < t.position and p.status <> 'done')))
      order by t.next_run_at, t.created_at
      limit greatest(1, least(p_limit, 5))
      for update skip locked)
    update public.tasks t
       set status = 'running', attempts = t.attempts + 1, started_at = coalesce(t.started_at, now()),
           lease_expires_at = now() + make_interval(secs => greatest(60, least(p_lease, 600))), updated_at = now()
      from c where t.id = c.id
    returning t.*
  loop
    insert into public.agent_runs (user_id, agent_slug, task_id, status, progress) values (r.user_id, r.agent_slug, r.id, 'running', 10) returning id into rid;
    update public.tasks set run_id = rid where id = r.id returning * into r;
    return next r;
  end loop;
  return;
end $$;

create function public.agent_complete(p_task uuid, p_text text, p_model text)
 returns text language plpgsql security definer set search_path to ''
as $$
declare t public.tasks%rowtype; need boolean; ns text; txt text := left(coalesce(p_text, ''), 8000);
begin
  select * into t from public.tasks where id = p_task and status = 'running' and step_kind <> 'plan' for update;
  if not found then return 'gone'; end if;
  select coalesce(requires_human_validation, true) into need from public.agents where slug = t.agent_slug;
  ns := case when t.mission_id is null or t.step_kind = 'final' then case when need then 'waiting_validation' else 'done' end else 'done' end;
  update public.tasks
     set status = case when t.mission_id is null then ns else 'done' end,
         result = jsonb_build_object('text', txt, 'model', left(coalesce(p_model, ''), 120)), error = null,
         finished_at = now(), lease_expires_at = null, updated_at = now()
   where id = t.id;
  update public.agent_runs set status = ns, progress = 100, summary = txt, updated_at = now() where id = t.run_id;
  if t.step_kind = 'final' then
    update public.agent_missions
       set status = case when need then 'waiting_validation' else 'done' end, result = txt,
           finished_at = case when need then null else now() end, updated_at = now()
     where id = t.mission_id;
  end if;
  insert into public.api_usage (user_id, provider, model, ok) values (t.user_id, 'gemini', left(coalesce(p_model, ''), 120), true);
  if t.schedule_id is not null then update public.agent_schedules set failures = 0 where id = t.schedule_id; end if;
  return 'ok';
end $$;

create function public.agent_plan_apply(p_task uuid, p_steps jsonb, p_model text)
 returns text language plpgsql security definer set search_path to ''
as $$
declare t public.tasks%rowtype; cfg public.automation_config%rowtype; m public.agent_missions%rowtype; el jsonb; v_slug text; v_txt text; i integer := 0;
begin
  select * into t from public.tasks where id = p_task and status = 'running' and step_kind = 'plan' for update;
  if not found then return 'gone'; end if;
  select * into cfg from public.automation_config where id = 1;
  select * into m from public.agent_missions where id = t.mission_id for update;
  if m.id is null or m.status <> 'planning' then return 'gone'; end if;
  if p_steps is null or jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) not between 1 and cfg.max_steps then return 'bad_plan'; end if;
  for el in select value from jsonb_array_elements(p_steps) loop
    if jsonb_typeof(el) <> 'object' or jsonb_typeof(el -> 'agent') <> 'string' or jsonb_typeof(el -> 'task') <> 'string' then return 'bad_plan'; end if;
    v_slug := el ->> 'agent'; v_txt := btrim(el ->> 'task');
    if char_length(v_txt) not between 3 and 1500 or not public.agent__text_agent(v_slug) then return 'bad_plan'; end if;
  end loop;
  for el in select value from jsonb_array_elements(p_steps) loop
    i := i + 1;
    insert into public.tasks (user_id, kind, agent_slug, mission_id, position, step_kind, origin, schedule_id, payload)
    values (t.user_id, 'agent', el ->> 'agent', t.mission_id, i, 'work', t.origin, t.schedule_id,
            jsonb_build_object('prompt', btrim(el ->> 'task'), 'goal', m.goal));
  end loop;
  insert into public.tasks (user_id, kind, agent_slug, mission_id, position, step_kind, origin, schedule_id, payload)
  values (t.user_id, 'agent', 'principal', t.mission_id, i + 1, 'final', t.origin, t.schedule_id,
          jsonb_build_object('prompt', 'Rédige la réponse finale à l’objectif, en t’appuyant sur les résultats des étapes précédentes.', 'goal', m.goal));
  update public.agent_missions set status = 'running', updated_at = now() where id = m.id;
  update public.tasks set status = 'done', result = jsonb_build_object('steps', p_steps, 'model', left(coalesce(p_model, ''), 120)), error = null, finished_at = now(), lease_expires_at = null, updated_at = now() where id = t.id;
  update public.agent_runs set status = 'done', progress = 100, summary = 'Plan établi : ' || jsonb_array_length(p_steps) || ' étape(s).', updated_at = now() where id = t.run_id;
  insert into public.api_usage (user_id, provider, model, ok) values (t.user_id, 'gemini', left(coalesce(p_model, ''), 120), true);
  return 'ok';
end $$;

create function public.agent_fail(p_task uuid, p_code text)
 returns text language plpgsql security definer set search_path to ''
as $$
declare t public.tasks%rowtype; code text; retry boolean; sched public.agent_schedules%rowtype;
begin
  select * into t from public.tasks where id = p_task and status = 'running' for update;
  if not found then return 'gone'; end if;
  code := case when p_code in ('transient','provider_quota','lease_expired','empty','bad_plan','model_error') then p_code else 'model_error' end;
  retry := t.attempts < t.max_attempts and code in ('transient','provider_quota','lease_expired','empty','bad_plan');
  update public.agent_runs set status = 'failed', progress = 100, summary = 'Échec (' || code || ')', updated_at = now() where id = t.run_id;
  if code <> 'lease_expired' then
    insert into public.api_usage (user_id, provider, ok) values (t.user_id, 'gemini', false);
  end if;
  if retry then
    update public.tasks
       set status = 'pending', error = code, lease_expires_at = null, updated_at = now(),
           next_run_at = now() + case when code = 'provider_quota' then interval '15 minutes' else make_interval(mins => t.attempts * 2) end
     where id = t.id;
    return 'retry';
  end if;
  update public.tasks set status = 'failed', error = code, finished_at = now(), lease_expires_at = null, updated_at = now() where id = t.id;
  if t.mission_id is not null then
    update public.agent_missions set status = 'failed', error_code = code, finished_at = now(), updated_at = now() where id = t.mission_id;
    update public.tasks set status = 'cancelled', finished_at = now(), updated_at = now() where mission_id = t.mission_id and status = 'pending';
  end if;
  if t.schedule_id is not null then
    select * into sched from public.agent_schedules where id = t.schedule_id for update;
    if found then
      update public.agent_schedules set failures = sched.failures + 1, enabled = case when sched.failures + 1 >= 3 then false else sched.enabled end, last_status = 'failed' where id = sched.id;
    end if;
  end if;
  return 'failed';
end $$;

create function public.agent_reap()
 returns integer language plpgsql security definer set search_path to ''
as $$
declare r record; n integer := 0;
begin
  for r in select id from public.tasks where kind = 'agent' and status = 'running' and lease_expires_at < now() loop
    perform public.agent_fail(r.id, 'lease_expired');
    n := n + 1;
  end loop;
  return n;
end $$;

create function public.agent_cron()
 returns void language plpgsql security definer set search_path to ''
as $$
declare cfg public.automation_config%rowtype; n integer;
begin
  select * into cfg from public.automation_config where id = 1;
  if not found or not cfg.enabled then return; end if;
  perform public.agent_reap();
  perform public.agent_schedule_fire();
  select count(*) into n from public.tasks t
   where t.kind = 'agent' and t.status = 'pending' and t.next_run_at <= now()
     and (t.mission_id is null or (
       exists (select 1 from public.agent_missions m where m.id = t.mission_id and m.status in ('planning','running'))
       and not exists (select 1 from public.tasks p where p.mission_id = t.mission_id and p.position < t.position and p.status <> 'done')));
  if n > 0 then
    perform net.http_post(url := cfg.tick_url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-tick-secret', cfg.tick_secret),
      body := '{}'::jsonb, timeout_milliseconds := 5000);
  end if;
end $$;

create function public.agent_task_create(p_agent text, p_prompt text)
 returns uuid language plpgsql security definer set search_path to ''
as $$
declare u uuid := public.agent__uid(); txt text := btrim(coalesce(p_prompt, '')); new_id uuid;
begin
  if not public.agent__text_agent(p_agent) then raise exception 'bad_agent'; end if;
  if char_length(txt) not between 3 and 4000 then raise exception 'bad_prompt'; end if;
  perform public.agent__quota_ok(u);
  insert into public.tasks (user_id, kind, agent_slug, origin, payload) values (u, 'agent', p_agent, 'manual', jsonb_build_object('prompt', txt)) returning tasks.id into new_id;
  return new_id;
end $$;

create function public.agent_mission_create(p_goal text)
 returns uuid language plpgsql security definer set search_path to ''
as $$
declare u uuid := public.agent__uid(); txt text := btrim(coalesce(p_goal, ''));
begin
  if char_length(txt) not between 3 and 2000 then raise exception 'bad_prompt'; end if;
  perform public.agent__quota_ok(u);
  return public.agent__insert_mission(u, txt, 'manual', null);
end $$;

create function public.agent_task_decide(p_task uuid, p_approve boolean)
 returns void language plpgsql security definer set search_path to ''
as $$
declare u uuid := public.agent__uid(); r uuid;
begin
  update public.tasks set status = case when p_approve then 'done' else 'cancelled' end, finished_at = now(), updated_at = now()
   where id = p_task and user_id = u and status = 'waiting_validation' and mission_id is null returning run_id into r;
  if not found then raise exception 'not_found'; end if;
  update public.agent_runs
     set status = case when p_approve then 'done' else 'failed' end,
         summary = case when p_approve then summary else '[Rejeté] ' || coalesce(summary, '') end, updated_at = now()
   where id = r;
end $$;

create function public.agent_mission_decide(p_mission uuid, p_approve boolean)
 returns void language plpgsql security definer set search_path to ''
as $$
declare u uuid := public.agent__uid();
begin
  update public.agent_missions set status = case when p_approve then 'done' else 'cancelled' end, finished_at = now(), updated_at = now()
   where id = p_mission and user_id = u and status = 'waiting_validation';
  if not found then raise exception 'not_found'; end if;
  update public.agent_runs
     set status = case when p_approve then 'done' else 'failed' end, updated_at = now()
   where status = 'waiting_validation' and task_id in (select id from public.tasks where mission_id = p_mission);
end $$;

create function public.agent_cancel(p_kind text, p_id uuid)
 returns void language plpgsql security definer set search_path to ''
as $$
declare u uuid := public.agent__uid();
begin
  if p_kind = 'task' then
    update public.tasks set status = 'cancelled', finished_at = now(), lease_expires_at = null, updated_at = now()
     where id = p_id and user_id = u and mission_id is null and status in ('pending','running','waiting_validation');
    if not found then raise exception 'not_found'; end if;
    update public.agent_runs set status = 'failed', progress = 100, summary = coalesce(summary, 'Annulé'), updated_at = now()
     where task_id = p_id and status in ('running','waiting_validation');
  elsif p_kind = 'mission' then
    update public.agent_missions set status = 'cancelled', finished_at = now(), updated_at = now()
     where id = p_id and user_id = u and status in ('planning','running','waiting_validation');
    if not found then raise exception 'not_found'; end if;
    update public.tasks set status = 'cancelled', finished_at = now(), lease_expires_at = null, updated_at = now()
     where mission_id = p_id and status in ('pending','running','waiting_validation');
    update public.agent_runs set status = 'failed', progress = 100, summary = coalesce(summary, 'Annulé'), updated_at = now()
     where task_id in (select id from public.tasks where mission_id = p_id) and status in ('running','waiting_validation');
  else
    raise exception 'bad_kind';
  end if;
end $$;

create function public.agent_schedule_save(p_name text, p_agent text, p_prompt text, p_every integer, p_first_in integer)
 returns uuid language plpgsql security definer set search_path to ''
as $$
declare u uuid := public.agent__uid(); cfg public.automation_config%rowtype; n integer; new_id uuid;
  nm text := btrim(coalesce(p_name, '')); pr text := btrim(coalesce(p_prompt, ''));
begin
  select * into cfg from public.automation_config where id = 1;
  if not found or not cfg.enabled then raise exception 'automation_off'; end if;
  if char_length(nm) not between 1 and 60 then raise exception 'bad_name'; end if;
  if p_agent is not null and not public.agent__text_agent(p_agent) then raise exception 'bad_agent'; end if;
  if char_length(pr) not between 3 and 2000 then raise exception 'bad_prompt'; end if;
  if p_every is null or p_every not between 60 and 10080 then raise exception 'bad_every'; end if;
  if p_first_in is null or p_first_in not between 0 and 10080 then raise exception 'bad_first'; end if;
  select count(*) into n from public.agent_schedules where user_id = u;
  if n >= cfg.max_schedules then raise exception 'too_many_schedules'; end if;
  insert into public.agent_schedules (user_id, name, agent_slug, prompt, every_minutes, next_run_at)
  values (u, nm, p_agent, pr, p_every, now() + make_interval(mins => p_first_in)) returning agent_schedules.id into new_id;
  return new_id;
end $$;

create function public.agent_schedule_set(p_id uuid, p_enabled boolean)
 returns void language plpgsql security definer set search_path to ''
as $$
declare u uuid := public.agent__uid();
begin
  update public.agent_schedules
     set enabled = p_enabled,
         failures = case when p_enabled then 0 else failures end,
         next_run_at = case when p_enabled then greatest(next_run_at, now()) else next_run_at end
   where id = p_id and user_id = u;
  if not found then raise exception 'not_found'; end if;
end $$;

create function public.agent_schedule_delete(p_id uuid)
 returns void language plpgsql security definer set search_path to ''
as $$
declare u uuid := public.agent__uid();
begin
  delete from public.agent_schedules where id = p_id and user_id = u;
  if not found then raise exception 'not_found'; end if;
end $$;

create function public.agent_schedule_run_now(p_id uuid)
 returns text language plpgsql security definer set search_path to ''
as $$
declare u uuid := public.agent__uid(); r text;
begin
  if not exists (select 1 from public.agent_schedules where id = p_id and user_id = u) then raise exception 'not_found'; end if;
  r := public.agent__fire_schedule(p_id);
  update public.agent_schedules
     set last_status = r, last_run_at = case when r = 'created' then now() else last_run_at end,
         run_count = run_count + case when r = 'created' then 1 else 0 end
   where id = p_id;
  if r <> 'created' then raise exception '%', r; end if;
  return r;
end $$;

create function public.agent_automation_info()
 returns jsonb language plpgsql stable security definer set search_path to ''
as $$
declare u uuid := public.agent__uid(); cfg public.automation_config%rowtype;
begin
  select * into cfg from public.automation_config where id = 1;
  return jsonb_build_object(
    'enabled', coalesce(cfg.enabled, false),
    'daily_cap', cfg.user_daily_tasks,
    'used_24h', (select count(*) from public.tasks where user_id = u and kind = 'agent' and created_at > now() - interval '24 hours'),
    'waiting', (select count(*) from public.tasks where user_id = u and kind = 'agent' and mission_id is null and status = 'waiting_validation')
             + (select count(*) from public.agent_missions where user_id = u and status = 'waiting_validation'),
    'max_schedules', cfg.max_schedules,
    'schedules', (select count(*) from public.agent_schedules where user_id = u),
    'max_steps', cfg.max_steps);
end $$;

revoke all on function public.agent__uid() from public, anon, authenticated;
revoke all on function public.agent__quota_ok(uuid) from public, anon, authenticated;
revoke all on function public.agent__text_agent(text) from public, anon, authenticated;
revoke all on function public.agent__insert_mission(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function public.agent__fire_schedule(uuid) from public, anon, authenticated;
revoke all on function public.agent_schedule_fire() from public, anon, authenticated;
revoke all on function public.agent_claim(integer, integer) from public, anon, authenticated;
revoke all on function public.agent_complete(uuid, text, text) from public, anon, authenticated;
revoke all on function public.agent_plan_apply(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.agent_fail(uuid, text) from public, anon, authenticated;
revoke all on function public.agent_reap() from public, anon, authenticated;
revoke all on function public.agent_cron() from public, anon, authenticated;
revoke all on function public.agent_task_create(text, text) from public, anon;
revoke all on function public.agent_mission_create(text) from public, anon;
revoke all on function public.agent_task_decide(uuid, boolean) from public, anon;
revoke all on function public.agent_mission_decide(uuid, boolean) from public, anon;
revoke all on function public.agent_cancel(text, uuid) from public, anon;
revoke all on function public.agent_schedule_save(text, text, text, integer, integer) from public, anon;
revoke all on function public.agent_schedule_set(uuid, boolean) from public, anon;
revoke all on function public.agent_schedule_delete(uuid) from public, anon;
revoke all on function public.agent_schedule_run_now(uuid) from public, anon;
revoke all on function public.agent_automation_info() from public, anon;
grant execute on function public.agent_task_create(text, text) to authenticated;
grant execute on function public.agent_mission_create(text) to authenticated;
grant execute on function public.agent_task_decide(uuid, boolean) to authenticated;
grant execute on function public.agent_mission_decide(uuid, boolean) to authenticated;
grant execute on function public.agent_cancel(text, uuid) to authenticated;
grant execute on function public.agent_schedule_save(text, text, text, integer, integer) to authenticated;
grant execute on function public.agent_schedule_set(uuid, boolean) to authenticated;
grant execute on function public.agent_schedule_delete(uuid) to authenticated;
grant execute on function public.agent_schedule_run_now(uuid) to authenticated;
grant execute on function public.agent_automation_info() to authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'terminator-agent-tick';
select cron.schedule('terminator-agent-tick', '* * * * *', 'select public.agent_cron()');
