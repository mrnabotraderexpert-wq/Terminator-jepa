// ARCHIVÉ À L'IDENTIQUE (version 2 déployée). DÉCONSEILLÉ : Hugging Face Inference Providers n'offre plus de crédit gratuit
// (HTTP 402 sans achat de crédits ; avec crédits achetés, les appels sont FACTURÉS). L'interface n'envoie plus rien ici
// pour image/voix (Worker Cloudflare) ni pour musique/vidéo. Conservée pour ne rien supprimer ; voir docs/AUDIT.md.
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

const TOKEN_NAMES = ["HF_TOKEN", "HUGGINGFACE_API_KEY", "HUGGING_FACE_API_KEY", "HUGGINGFACE_TOKEN", "HF_API_KEY"];
const hfToken = () => { for (const n of TOKEN_NAMES) { const v = Deno.env.get(n); if (v) return v; } return null; };
const MODEL_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

// kind demandé -> secret du modèle, type de génération enregistré, famille MIME attendue
const KINDS: Record<string, { env: string; gen: string; mime: string }> = {
  image: { env: "HF_IMAGE_MODEL", gen: "image", mime: "image/" },
  tts: { env: "HF_TTS_MODEL", gen: "voice", mime: "audio/" },
  music: { env: "HF_MUSIC_MODEL", gen: "music", mime: "audio/" },
  video: { env: "HF_VIDEO_MODEL", gen: "video", mime: "video/" },
};
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "audio/flac": "flac", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "video/mp4": "mp4", "video/webm": "webm" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST uniquement" }, 405);
  const c = await who(req);
  if (!c) return json({ error: "Non authentifié" }, 401);
  const { sb, admin, userId } = c;
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "JSON invalide" }, 400); }

  const token = hfToken();
  if (body.action === "health") {
    const models: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(KINDS)) models[k] = !!Deno.env.get(v.env);
    return json({ hf_token_present: !!token, service_role: !!Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), models_configured: models });
  }
  const kind = String(body.kind ?? "image");
  const spec = KINDS[kind];
  if (!spec) return json({ error: `kind inconnu : ${kind}` }, 400);
  if (body.voice_profile_id) return json({ error: "Synthèse avec une voix clonée non disponible : aucun modèle gratuit de clonage n'a été testé (le profil et le consentement sont enregistrés, pas la synthèse)." }, 501);
  if (!token) return json({ error: "Aucun secret Hugging Face trouvé (HF_TOKEN ou équivalent)" }, 500);

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > 1000) return json({ error: "Texte vide ou trop long (1000 max)" }, 400);
  const model = body.model ?? Deno.env.get(spec.env);
  if (!model || !MODEL_RE.test(model)) return json({ error: `Modèle non configuré : ajoutez le secret ${spec.env} (format org/nom)` }, 400);
  if (await overQuota(admin, userId, "huggingface")) return json({ error: "Quota quotidien atteint (protection anti-dépassement)" }, 429);

  const { data: gen, error: ge } = await admin.from("generations").insert({ user_id: userId, kind: spec.gen, prompt, model, status: "pending" }).select("id").single();
  if (ge) return json({ error: ge.message }, 500);
  const fail = async (error: string, status: number, extra: Record<string, unknown> = {}) => {
    await admin.from("generations").update({ status: "failed", error }).eq("id", gen.id);
    await admin.from("api_usage").insert({ user_id: userId, provider: "huggingface", model, ok: false });
    return json({ error, generation_id: gen.id, ...extra }, status);
  };

  let r: Response;
  try {
    r = await fetch(`https://router.huggingface.co/hf-inference/models/${model}`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "*/*" }, body: JSON.stringify({ inputs: prompt }),
    });
  } catch (e) { return await fail(`Réseau : ${(e as Error).message}`, 502); }
  if (!r.ok) return await fail(`Hugging Face a refusé (HTTP ${r.status})`, 502, { detail: (await r.text()).slice(0, 300) });
  const type = (r.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!type.startsWith(spec.mime)) return await fail(`Réponse inattendue (${type || "inconnu"})`, 502);

  const bytes = new Uint8Array(await r.arrayBuffer());
  const path = `${userId}/${gen.id}.${EXT[type] ?? "bin"}`;
  const { error: se } = await sb.storage.from("creations").upload(path, bytes, { contentType: type });
  if (se) return await fail(`Stockage : ${se.message}`, 500);
  await admin.from("generations").update({ status: "done", storage_path: path }).eq("id", gen.id);
  await admin.from("api_usage").insert({ user_id: userId, provider: "huggingface", model, ok: true });
  const { data: signed } = await sb.storage.from("creations").createSignedUrl(path, 3600);
  return json({ generation_id: gen.id, kind, path, mime: type, url: signed?.signedUrl ?? null });
});
