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

const PLATFORMS = ["facebook", "instagram", "tiktok", "youtube", "autre"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST uniquement" }, 405);
  const c = await who(req);
  if (!c) return json({ error: "Non authentifié" }, 401);
  const { sb, admin, userId } = c;
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "JSON invalide" }, 400); }

  if (body.action === "draft") {
    const topic = typeof body.topic === "string" ? body.topic.trim() : "";
    const platform = PLATFORMS.includes(body.platform) ? body.platform : "autre";
    if (!topic || topic.length > 1500) return json({ error: "Sujet vide ou trop long (1500 max)" }, 400);
    if (await overQuota(admin, userId, "gemini")) return json({ error: "Quota quotidien atteint" }, 429);
    const system = `Tu es l'agent marketing de TERMINATOR JEPA. Rédige UN SEUL post en français pour ${platform}. ` +
      "N'affirme que ce que contient le sujet fourni : aucun chiffre, avis, témoignage ou fonctionnalité inventé. Pas de spam, pas de promesses fausses. Réponds uniquement par le texte du post.";
    try {
      const out = await gemini(system, [{ role: "user", parts: [{ text: topic }] }]);
      await admin.from("api_usage").insert({ user_id: userId, provider: "gemini", model: out.model, ok: true });
      const { data, error } = await admin.from("social_posts").insert({ user_id: userId, platform, content: out.text.slice(0, 5000), status: "draft" }).select("id,platform,content,status").single();
      if (error) return json({ error: error.message }, 500);
      return json({ post: data });
    } catch (e) {
      await admin.from("api_usage").insert({ user_id: userId, provider: "gemini", ok: false });
      return json({ error: (e as Error).message }, 502);
    }
  }

  if (body.action === "approve" || body.action === "reject") {
    const { data: post } = await sb.from("social_posts").select("id,status").eq("id", String(body.post_id ?? "")).maybeSingle();
    if (!post) return json({ error: "Publication introuvable" }, 404);
    if (!["draft", "pending_approval"].includes(post.status)) return json({ error: `Statut actuel non validable : ${post.status}` }, 409);
    const patch = body.action === "approve" ? { status: "approved", approved_at: new Date().toISOString() } : { status: "rejected" };
    const { error } = await admin.from("social_posts").update(patch).eq("id", post.id).eq("user_id", userId);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, status: patch.status });
  }

  if (body.action === "publish") {
    return json({ error: "Publication impossible : aucune intégration officielle (Facebook, Instagram, TikTok, YouTube) n'est configurée. Copiez le texte validé et publiez-le vous-même." }, 501);
  }

  if (body.action === "report") {
    const { data } = await sb.from("social_posts").select("status,platform");
    const by: Record<string, number> = {};
    for (const p of data ?? []) by[p.status] = (by[p.status] ?? 0) + 1;
    return json({ total: data?.length ?? 0, par_statut: by, vues_clics_inscriptions: "non disponibles : aucune intégration réseau social ni suivi de lien configuré" });
  }
  return json({ error: "action inconnue (draft, approve, reject, publish, report)" }, 400);
});
