import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

async function who(req: Request) {
  const url = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) return null;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  return { sb, admin, userId: data.user.id };
}
async function overQuota(admin: any, userId: string, provider: string) {
  const since = new Date(Date.now() - 864e5).toISOString();
  const { count } = await admin.from("api_usage").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("provider", provider).gte("created_at", since);
  return (count ?? 0) >= Number(Deno.env.get("DAILY_LIMIT_PER_USER") ?? 100);
}
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
async function gemini(system: string, contents: unknown[]) {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("GEMINI_API_KEY absente des secrets");
  const model = Deno.env.get("GEMINI_MODEL") ?? DEFAULT_MODEL;
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents }),
  });
  const g = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Gemini HTTP ${r.status} : ${g?.error?.message ?? "refus"}`);
  const text = g?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
  if (!text) throw new Error("Réponse Gemini vide");
  return { text, model };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST uniquement" }, 405);
  const c = await who(req);
  if (!c) return json({ error: "Non authentifié" }, 401);
  const { sb, admin, userId } = c;
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "JSON invalide" }, 400); }

  const slug = String(body.agent ?? "");
  const task = typeof body.task === "string" ? body.task.trim() : "";
  if (!task || task.length > 4000) return json({ error: "Tâche vide ou trop longue (4000 max)" }, 400);
  const { data: ag } = await sb.from("agents").select("slug,name,role").eq("slug", slug).maybeSingle();
  if (!ag) return json({ error: "Agent inconnu" }, 404);
  if (await overQuota(admin, userId, "gemini")) return json({ error: "Quota quotidien atteint (protection anti-dépassement)" }, 429);

  const { data: run, error: re } = await admin.from("agent_runs").insert({ user_id: userId, agent_slug: ag.slug, status: "running", progress: 10 }).select("id").single();
  if (re) return json({ error: re.message }, 500);
  const { data: mem } = await sb.from("memories").select("content").order("created_at", { ascending: false }).limit(10);
  const system = `Tu es « ${ag.name} » dans l'équipe d'agents de TERMINATOR JEPA. Rôle : ${ag.role}. ` +
    "Tu produis uniquement du texte en français. Tu n'effectues aucune action externe (publication, dépense, suppression) : si la tâche en exige une, tu la proposes et tu demandes la validation de l'humain. Tu n'inventes jamais de résultats." +
    (mem?.length ? "\nMémoire de l'utilisateur :\n- " + mem.map((m: any) => m.content).join("\n- ") : "");
  try {
    const out = await gemini(system, [{ role: "user", parts: [{ text: task }] }]);
    await admin.from("api_usage").insert({ user_id: userId, provider: "gemini", model: out.model, ok: true });
    await admin.from("agent_runs").update({ status: "done", progress: 100, summary: out.text.slice(0, 8000), updated_at: new Date().toISOString() }).eq("id", run.id);
    return json({ run_id: run.id, agent: ag.name, reply: out.text });
  } catch (e) {
    await admin.from("api_usage").insert({ user_id: userId, provider: "gemini", ok: false });
    await admin.from("agent_runs").update({ status: "failed", progress: 100, summary: (e as Error).message, updated_at: new Date().toISOString() }).eq("id", run.id);
    return json({ error: (e as Error).message, run_id: run.id }, 502);
  }
});
