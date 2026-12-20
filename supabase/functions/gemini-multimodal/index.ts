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
const MODEL = () => Deno.env.get("GEMINI_MODEL") ?? "gemini-3.5-flash-lite";
const LIMIT: Record<string, number> = { image: 4_200_000, pdf: 7_000_000 };
const MIMES: Record<string, string[]> = { image: ["image/png", "image/jpeg", "image/webp"], pdf: ["application/pdf"] };
const SYSTEM = "Tu es TERMINATOR JEPA, une IA francophone utile, honnête et concise. Réponds uniquement d'après le fichier fourni ; si une information n'y figure pas, dis-le. Tu n'inventes jamais de contenu.";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST uniquement" }, 405);
  const c = await who(req);
  if (!c) return json({ error: "Non authentifié" }, 401);
  const { sb, admin, userId } = c;
  let b: any;
  try { b = await req.json(); } catch { return json({ error: "JSON invalide" }, 400); }

  const kind = b.kind;
  if (kind !== "image" && kind !== "pdf") return json({ error: "kind invalide" }, 400);
  if (!MIMES[kind].includes(b.mime)) return json({ error: "type de fichier invalide" }, 400);
  if (typeof b.data !== "string" || !b.data || b.data.length > LIMIT[kind] || !/^[A-Za-z0-9+/]+={0,2}$/.test(b.data)) return json({ error: "fichier invalide ou trop volumineux" }, 400);
  const question = typeof b.question === "string" ? b.question.trim() : "";
  if (!question || question.length > 1500) return json({ error: "question vide ou trop longue" }, 400);
  if (await overQuota(admin, userId, "gemini")) return json({ error: "Quota quotidien atteint" }, 429);

  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) return json({ error: "indisponible" }, 503);
  const model = MODEL();
  let text = "";
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, signal: AbortSignal.timeout(50_000),
      body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: question }, { inlineData: { mimeType: b.mime, data: b.data } }] }] }),
    });
    const g = await r.json().catch(() => ({}));
    if (!r.ok) { await admin.from("api_usage").insert({ user_id: userId, provider: "gemini", model, ok: false }); return json({ error: "upstream" }, r.status === 429 ? 429 : 502); }
    text = g?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
  } catch { await admin.from("api_usage").insert({ user_id: userId, provider: "gemini", model, ok: false }); return json({ error: "upstream" }, 502); }
  if (!text) { await admin.from("api_usage").insert({ user_id: userId, provider: "gemini", model, ok: false }); return json({ error: "réponse vide" }, 502); }
  await admin.from("api_usage").insert({ user_id: userId, provider: "gemini", model, ok: true });

  let convId: string | undefined = typeof b.conversation_id === "string" ? b.conversation_id : undefined;
  if (!convId) {
    const { data } = await sb.from("conversations").insert({ user_id: userId, title: `${kind === "pdf" ? "PDF" : "Image"} : ${question}`.slice(0, 60) }).select("id").single();
    convId = data?.id;
  }
  if (convId) {
    await sb.from("messages").insert([
      { conversation_id: convId, user_id: userId, role: "user", content: `[${kind === "pdf" ? "PDF" : "Image"} jointe] ${question}` },
      { conversation_id: convId, user_id: userId, role: "assistant", content: text, model },
    ]);
    await sb.from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", convId);
  }
  return json({ conversation_id: convId, reply: text });
});
