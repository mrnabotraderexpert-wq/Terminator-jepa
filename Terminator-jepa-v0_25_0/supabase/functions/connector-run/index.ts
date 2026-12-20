import { createClient } from "npm:@supabase/supabase-js@2";
import { buildRequest, classify, configured, isUuid } from "./core.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "not_found" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: u, error: ue } = await sb.auth.getUser();
  if (ue || !u.user) return json({ error: "not_authenticated" }, 401);
  let b: { id?: unknown };
  try { b = await req.json(); } catch { return json({ error: "not_found" }, 400); }
  if (!isUuid(b.id)) return json({ error: "not_found" }, 400);

  const { data: row } = await sb.from("agent_actions").select("connector,status").eq("id", b.id).maybeSingle();
  if (!row || row.status !== "approved") return json({ error: "not_found" }, 404);
  const env = Deno.env.toObject();
  if (!configured(row.connector, env)) return json({ error: "not_configured" }, 503);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: claim, error: ce } = await admin.rpc("action_claim", { p_id: b.id, p_user: u.user.id });
  if (ce) { console.error("claim_error"); return json({ error: "transient" }, 500); }
  if (!claim?.ok) return json({ error: claim?.code ?? "not_found" }, claim?.code === "daily_cap" ? 429 : 409);

  const built = buildRequest(claim.connector, claim.params, env);
  let ok = false; let code = "rejected";
  if (!built) code = "not_configured";
  else {
    try {
      const r = await fetch(built.url, { ...built.init, redirect: "manual", signal: AbortSignal.timeout(15000) });
      ok = r.ok;
      if (!ok) { code = classify(r.status); console.error("connector_status", claim.connector, r.status); }
      await r.body?.cancel();
    } catch { code = "transient"; console.error("connector_unreachable", claim.connector); }
  }
  await admin.rpc("action_finish", { p_id: b.id, p_ok: ok, p_code: ok ? null : code });
  return ok ? json({ ok: true }) : json({ ok: false, error: code }, 502);
});
