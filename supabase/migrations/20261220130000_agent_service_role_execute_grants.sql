grant execute on function public.agent_claim(integer, integer) to service_role;
grant execute on function public.agent_complete(uuid, text, text) to service_role;
grant execute on function public.agent_plan_apply(uuid, jsonb, text) to service_role;
grant execute on function public.agent_fail(uuid, text) to service_role;
