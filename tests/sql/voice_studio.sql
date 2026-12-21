\set ON_ERROR_STOP off
insert into public.ai_models (id, provider_id, studio, label, billing_unit, active, is_default, input_kind, public_name) values ('fal-ai/flux/schnell','fal','image','FLUX','per_image',true,true,'text','T-Jepa Image') on conflict do nothing;
insert into public.ai_model_pricing (model_id, unit_price_usd, source_url) values ('fal-ai/flux/schnell',0.003,'https://fal.ai/x');
update public.ai_pricing_config set usd_to_fcfa=600, fcfa_per_credit=1, margin_pct=50, min_margin_pct=20 where id=1;
update public.credit_config set image_credits=5;
insert into auth.users (id,email) values ('11111111-1111-1111-1111-111111111111','a@x'),('22222222-2222-2222-2222-222222222222','b@x');
insert into public.credit_wallets (user_id,balance) values ('11111111-1111-1111-1111-111111111111',1000),('22222222-2222-2222-2222-222222222222',50);
select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
\echo T1 info voice 1000 chars (attendu 90) / 1200 chars (180) / sans texte (90)
select public.ai_studio_info('voice',null,false,1000), public.ai_studio_info('voice',null,false,1200), public.ai_studio_info('voice');
\echo T2 enqueue voice 400 car -> 90 credits, solde 910
select public.gen_enqueue('voice', repeat('a',400), '{"voice_id":"Calm_Woman","speed":1.2,"emotion":"happy","language":"French"}'::jsonb);
\echo T3 chars client ignore: texte 1500, params chars=1 -> 180 credits, solde 730
select public.gen_enqueue('voice', repeat('b',1500), '{"chars":1}'::jsonb) ->> 'credits_charged';
select params->>'chars' as chars_stockes, prompt is not null from public.gen_jobs where char_length(prompt)=1500;
\echo T4 rejets (tous attendus en erreur)
select public.gen_enqueue('voice','bonjour','{"voice_id":"Hacker"}');
select public.gen_enqueue('voice','bonjour','{"speed":3}');
select public.gen_enqueue('voice','bonjour','{"emotion":"furieux"}');
select public.gen_enqueue('voice','bonjour','{"language":"Bambara"}');
select public.gen_enqueue('voice','bonjour','{"seconds":5}');
select public.gen_enqueue('voice','bonjour','{"image_path":"x"}');
select public.gen_enqueue('voice',repeat('c',5001),'{}');
select public.gen_enqueue('voice','   ','{}');
\echo T5 5000 caracteres accepte (5 tranches = 450 credits), solde 280
select public.gen_enqueue('voice', repeat('d',5000), '{}') ->> 'balance';
\echo T6 solde insuffisant (user 2 a 50 credits)
select set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222',false);
select public.gen_enqueue('voice','bonjour','{}');
select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
\echo T7 reserve : estimation cents + idempotence
select (public.gen_paid_reserve(id, user_id)) , (select est_cents from public.gen_paid_log l where l.job_id=j.id) from public.gen_jobs j where char_length(prompt)=400;
select public.gen_paid_reserve(id, user_id) as deuxieme_appel from public.gen_jobs j where char_length(prompt)=400;
select est_cents, kind from public.gen_paid_log order by id;
\echo T8 regression image
select public.gen_enqueue('image','un chat','{"aspect_ratio":"1:1"}') ->> 'credits_charged';
select public.ai_studio_info('image');
select public.gen_enqueue('image','un chat','{"seconds":3}');
\echo T9 couts enregistres
select j.kind, c.units, c.est_cost_usd, c.credits_charged, c.revenue_fcfa, c.margin_fcfa from public.generation_costs c join public.gen_jobs j on j.id=c.job_id order by j.created_at;
\echo T10 historique ledger / solde
select delta, reason, note from public.credit_ledger order by id;
select balance from public.credit_wallets where user_id='11111111-1111-1111-1111-111111111111';
\echo T11 generations accepte voice
insert into public.generations (id,user_id,kind,prompt,model,status,storage_path) values (gen_random_uuid(),'11111111-1111-1111-1111-111111111111','voice',repeat('z',4000),'m','done','p');
\echo T12 prix non configure
update public.ai_pricing_config set margin_pct=null where id=1;
select public.ai_studio_info('voice',null,false,100);
