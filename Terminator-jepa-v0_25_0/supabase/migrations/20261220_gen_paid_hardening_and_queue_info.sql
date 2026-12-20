revoke all on public.gen_paid_config from anon, authenticated;
revoke all on public.gen_paid_log from anon, authenticated;
revoke all on public.gen_workers from anon, authenticated;
revoke all on public.gen_limits from anon, authenticated;
revoke all on public.gen_jobs from anon;
revoke insert, update, delete, truncate, references, trigger on public.gen_jobs from authenticated;

create or replace function public.gen_queue_info()
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
    'workers_online', count(*) filter (where last_seen_at > now() - interval '3 minutes' and name <> 'fal-paid'),
    'video_online',   count(*) filter (where last_seen_at > now() - interval '3 minutes' and 'video' = any(kinds) and name <> 'fal-paid'),
    'music_online',   count(*) filter (where last_seen_at > now() - interval '3 minutes' and 'music' = any(kinds) and name <> 'fal-paid'),
    'queued',         (select count(*) from public.gen_jobs where status = 'queued'),
    'paid_active',    coalesce((select enabled from public.gen_paid_config where id = 1), false),
    'paid_mode',      (select case when enabled then mode end from public.gen_paid_config where id = 1))
  from public.gen_workers where revoked_at is null;
$function$;
revoke all on function public.gen_queue_info() from public, anon;
grant execute on function public.gen_queue_info() to authenticated;

revoke all on function public.enqueue_gen_job(text, text, jsonb) from public, anon, authenticated;
revoke all on function public.cancel_gen_job(uuid) from public, anon, authenticated;
