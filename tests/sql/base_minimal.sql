create extension if not exists pgcrypto;
create table public.gen_jobs (id uuid primary key default gen_random_uuid(), user_id uuid not null, kind text not null check (kind in ('video','music','image')),
 prompt text not null check (char_length(prompt) between 3 and 1000), params jsonb not null default '{}', status text not null default 'queued', status_detail text, backend text,
 worker_id uuid, provider_ref jsonb, attempts int not null default 0, provider text, model text, started_at timestamptz, finished_at timestamptz, updated_at timestamptz default now(),
 lease_expires_at timestamptz, progress int default 0, error_code text, result_path text, result_mime text, credits_charged int default 0, created_at timestamptz not null default now());
create table public.gen_limits (kind text primary key check (kind in ('video','music','image')), daily_per_user int not null, max_active int not null);
create table public.gen_paid_config (id int primary key default 1, enabled boolean default true, mode text, daily_budget_cents int default 1000, video_cents int default 20, music_cents int default 5,
 image_cents int not null default 1, user_daily_video int default 5, user_daily_music int default 5, user_daily_image int not null default 50, worker_id uuid default gen_random_uuid(), webhook_secret text);
insert into public.gen_paid_config (id) values (1);
create table public.gen_paid_log (id bigint generated always as identity primary key, job_id uuid, user_id uuid, kind text check (kind in ('video','music','image')), est_cents int, created_at timestamptz default now());
create table public.generations (id uuid primary key, user_id uuid, kind text check (kind in ('image','video','music','tts')), prompt text check (char_length(prompt) <= 1000), model text, status text, storage_path text);
create table public.credit_config (id int primary key default 1, enabled boolean default false, video_credits int default 10, music_credits_per_30s int default 5, order_hours int default 24);
insert into public.credit_config (id, enabled) values (1, true);
create table public.credit_wallets (user_id uuid primary key, balance int not null default 0, updated_at timestamptz default now());
create table public.credit_ledger (id bigint generated always as identity primary key, user_id uuid, delta int, reason text, job_id uuid, order_id uuid, note text);
create unique index on public.credit_ledger (job_id) where reason = 'generation';
create unique index on public.credit_ledger (job_id) where reason = 'refund';
create function public.gen_reap() returns void language sql as $$ select $$;
