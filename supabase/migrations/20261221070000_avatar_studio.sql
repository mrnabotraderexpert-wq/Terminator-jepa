-- Studio Avatar (Kling AI Avatar v2 Standard via fal.ai). À appliquer APRÈS la migration Voix.
alter table public.gen_jobs drop constraint if exists gen_jobs_kind_check;
alter table public.gen_jobs add constraint gen_jobs_kind_check check (kind in ('video','music','image','voice','avatar'));
alter table public.gen_limits drop constraint if exists gen_limits_kind_check;
alter table public.gen_limits add constraint gen_limits_kind_check check (kind in ('video','music','image','voice','avatar'));
alter table public.gen_paid_log drop constraint if exists gen_paid_log_kind_check;
alter table public.gen_paid_log add constraint gen_paid_log_kind_check check (kind in ('video','music','image','voice','avatar'));
do $$ declare r record; begin
  for r in select conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.generations'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%kind%' and pg_get_constraintdef(oid) not ilike '%''avatar''%' loop
    execute format('alter table public.generations drop constraint %I', r.conname);
    execute format('alter table public.generations add constraint %I %s', r.conname, replace(r.def, '''music''', '''music'', ''avatar'''));
  end loop; end $$;
insert into public.gen_limits (kind, daily_per_user, max_active) values ('avatar', 5, 1) on conflict (kind) do nothing;
alter table public.gen_paid_config add column if not exists user_daily_avatar integer not null default 5 check (user_daily_avatar between 0 and 100);
insert into public.ai_models (id, provider_id, studio, label, billing_unit, active, is_default, input_kind, public_name) values
  ('fal-ai/kling-video/ai-avatar/v2/standard', 'fal', 'avatar', 'Kling AI Avatar v2 Standard', 'per_second', true, true, 'text', 'T-Jepa Avatar') on conflict do nothing;
insert into public.ai_model_pricing (model_id, unit_price_usd, source_url, note, checked_at)
select 'fal-ai/kling-video/ai-avatar/v2/standard', 0.0562, 'https://fal.ai/models/fal-ai/kling-video/ai-avatar/v2/standard', 'Tarif par seconde relevé sur la fiche fal.ai', '2026-12-21'
where not exists (select 1 from public.ai_model_pricing where model_id = 'fal-ai/kling-video/ai-avatar/v2/standard');
-- Ajout ciblé aux fonctions en ligne, sans les réécrire.
create function pg_temp.patch(sig text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(('public.' || sig)::regprocedure);
begin
  if position(a in d) = 0 then raise exception 'repère absent dans % : %', sig, a; end if;
  execute replace(d, a, b);
end $f$;
select pg_temp.patch('gen_complete(uuid,uuid,text,text,text)', $a$(v_job.kind = 'video') <>$a$, $b$(v_job.kind in ('video','avatar')) <>$b$);
select pg_temp.patch('credit_cost(text,jsonb)', $a$when p_kind = 'music' then v_secs$a$, $b$when p_kind in ('music','avatar') then v_secs$b$);
select pg_temp.patch('credit_cost(text,jsonb)', $a$if p_kind = 'voice' then raise$a$, $b$if p_kind in ('voice','avatar') then raise$b$);
select pg_temp.patch('gen_enqueue(text,text,jsonb)', $a$('video','music','image','voice')$a$, $b$('video','music','image','voice','avatar')$b$);
select pg_temp.patch('gen_enqueue(text,text,jsonb)', $a$if p_kind in ('image', 'voice') or$a$, $b$if p_kind in ('image', 'voice', 'avatar') or$b$);
select pg_temp.patch('gen_enqueue(text,text,jsonb)', $a$if p_kind not in ('video','image') or$a$, $b$if p_kind not in ('video','image','avatar') or$b$);
select pg_temp.patch('gen_enqueue(text,text,jsonb)', $a$v_units := case when p_kind = 'music'$a$, $b$v_units := case when p_kind = 'avatar' then v_secs when p_kind = 'music'$b$);
select pg_temp.patch('gen_enqueue(text,text,jsonb)', $a$if v_params ? 'image_path' then$a$, $b$if p_kind = 'avatar' then
    if not (v_params ? 'image_path' and v_params ? 'audio_path') or (v_params ->> 'audio_path') !~ ('^' || v_uid::text || '/ref/[0-9a-f-]{36}\.wav$') then raise exception 'bad_params' using errcode = 'P0001'; end if;
    select ceil(((metadata ->> 'size')::numeric - 44) / 32000) into v_secs from storage.objects where bucket_id = 'creations' and name = v_params ->> 'audio_path';
    if v_secs is null or v_secs < 1 or v_secs > 30 then raise exception 'bad_audio' using errcode = 'P0001'; end if;
    v_params := v_params || jsonb_build_object('seconds', v_secs);
  end if;
  if v_params ? 'image_path' then$b$);
select pg_temp.patch('gen_paid_reserve(uuid,uuid)', $a$  else
    v_est := case v_job.kind$a$, $b$  elsif v_job.kind = 'avatar' then
    select unit_price_usd into v_price from public.ai_model_pricing where model_id = public.ai_pick_model('avatar', '{}'::jsonb) order by checked_at desc, id desc limit 1;
    v_est := ceil((v_job.params ->> 'seconds')::numeric * coalesce(v_price, 0.12) * 100)::int;
  else
    v_est := case v_job.kind$b$);
select pg_temp.patch('gen_paid_reserve(uuid,uuid)', $a$when 'voice' then v_cfg.user_daily_voice$a$, $b$when 'voice' then v_cfg.user_daily_voice when 'avatar' then v_cfg.user_daily_avatar$b$);
select pg_temp.patch('ai_studio_info(text,numeric,boolean,integer)', $a$('video', 'music', 'image', 'voice')$a$, $b$('video', 'music', 'image', 'voice', 'avatar')$b$);
