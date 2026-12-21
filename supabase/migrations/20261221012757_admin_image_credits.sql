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
               'image_credits', image_credits, 'order_hours', order_hours) from public.credit_config where id = 1),
    'packs', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'label', label, 'credits', credits, 'price_fcfa', price_fcfa, 'active', active, 'sort', sort) order by sort, price_fcfa) from public.credit_packs), '[]'::jsonb),
    'to_check', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'email', u.email, 'credits', o.credits, 'amount_fcfa', o.amount_fcfa, 'at', o.created_at) order by o.created_at)
                            from public.credit_orders o join auth.users u on u.id = o.user_id where o.status = 'to_check'), '[]'::jsonb),
    'sales_7d_fcfa', coalesce((select sum(amount_fcfa) from public.credit_orders where status = 'paid' and settled_at > now() - interval '7 days'), 0));
end $function$;
