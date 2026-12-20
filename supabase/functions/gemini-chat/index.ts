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
const DEFAULT_MODEL = "gemini-3.5-flash-lite"; // recommandé par Google (l'ancien gemini-2.5-flash est retiré) ; modifiable via le secret GEMINI_MODEL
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

const SYSTEM = "Tu es TERMINATOR JEPA, une IA francophone utile, honnête et concise. Tu n'inventes jamais de résultats.";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST uniquement" }, 405);
  const c = await who(req);
  if (!c) return json({ error: "Non authentifié" }, 401);
  const { sb, admin, userId } = c;
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "JSON invalide" }, 400); }

  if (body.action === "health") {
    const has = (n: string) => !!Deno.env.get(n);
    return json({ GEMINI_API_KEY: has("GEMINI_API_KEY"), SERVICE_ROLE: has("SUPABASE_SERVICE_ROLE_KEY"), model: Deno.env.get("GEMINI_MODEL") ?? DEFAULT_MODEL });
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 8000) return json({ error: "Message vide ou trop long (8000 max)" }, 400);
  if (await overQuota(admin, userId, "gemini")) return json({ error: "Quota quotidien atteint (protection anti-dépassement)" }, 429);

  let convId: string | undefined = body.conversation_id;
  if (!convId) {
    const { data, error } = await sb.from("conversations").insert({ user_id: userId, title: message.slice(0, 60) }).select("id").single();
    if (error) return json({ error: error.message }, 500);
    convId = data.id;
  }
  const { data: hist, error: he } = await sb.from("messages").select("role,content").eq("conversation_id", convId).order("created_at", { ascending: false }).limit(20);
  if (he) return json({ error: he.message }, 500);
  const { data: mem } = await sb.from("memories").select("content").order("created_at", { ascending: false }).limit(15);
  const system = SYSTEM + (mem?.length ? "\nMémoire enregistrée par l'utilisateur :\n- " + mem.map((m: any) => m.content).join("\n- ") : "");
  const contents = [...(hist ?? []).reverse().filter((m: any) => m.role !== "system").map((m: any) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })), { role: "user", parts: [{ text: message }] }];

  let out;
  try { out = await gemini(system, contents); }
  catch (e) {
    await admin.from("api_usage").insert({ user_id: userId, provider: "gemini", ok: false });
    return json({ error: (e as Error).message }, 502);
  }
  await admin.from("api_usage").insert({ user_id: userId, provider: "gemini", model: out.model, ok: true });
  await sb.from("messages").insert([
    { conversation_id: convId, user_id: userId, role: "user", content: message },
    { conversation_id: convId, user_id: userId, role: "assistant", content: out.text, model: out.model },
  ]);
  await sb.from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", convId);
  return json({ conversation_id: convId, reply: out.text, model: out.model });
});
