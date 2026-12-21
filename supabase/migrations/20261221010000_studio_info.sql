-- Phase 2 : le formulaire affiche le nom commercial du modèle et le prix EXACT qui sera débité
-- (même fonction credit_cost que gen_enqueue). Aucun nom de fournisseur ni tarif en dollars n'est exposé.
create or replace function public.ai_studio_info(p_kind text, p_seconds numeric default null)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_model public.ai_models; v_cost int;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if p_kind not in ('video', 'music') then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  select * into v_model from public.ai_models where studio = p_kind and is_default and active limit 1;
  if v_model.id is null then return jsonb_build_object('available', false); end if;
  v_cost := public.credit_cost(p_kind, case when p_seconds is null then '{}'::jsonb else jsonb_build_object('seconds', p_seconds) end);
  return jsonb_build_object('available', true, 'name', coalesce(v_model.public_name, 'Modèle IA'), 'credits', v_cost);
end $function$;
revoke all on function public.ai_studio_info(text, numeric) from public, anon;
grant execute on function public.ai_studio_info(text, numeric) to authenticated;
