
export const MODELS = {
  video: "fal-ai/wan/v2.2-5b/text-to-video",
  music: "fal-ai/ace-step",
  image: "fal-ai/flux/schnell",
} as const;
export type Kind = keyof typeof MODELS;
export const VIDEO_FROM_IMAGE = "fal-ai/wan/v2.2-5b/image-to-video";
export const IMAGE_FROM_IMAGE = "fal-ai/flux-kontext/dev";
const REF_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/ref\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i;
/** Chemin d'image de départ valide ET situé dans le dossier de l'utilisateur ; sinon null. */
export function refImagePath(userId: string, params: Record<string, unknown> = {}): string | null {
  const p = params.image_path;
  return typeof p === "string" && REF_PATH.test(p) && p.startsWith(`${userId}/ref/`) ? p : null;
}
export const modelFor = (kind: Kind, params: Record<string, unknown> = {}): string =>
  typeof params.image_path === "string" ? (kind === "video" ? VIDEO_FROM_IMAGE : kind === "image" ? IMAGE_FROM_IMAGE : MODELS[kind]) : MODELS[kind];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const MAX_BYTES = 50 * 1024 * 1024;
export const MAX_MUSIC_SECONDS = 225;
export const MIN_VIDEO_SECONDS = 2;
export const MAX_VIDEO_SECONDS = 6;

export const MAX_LYRICS = 1000;
/** Paroles acceptées par le modèle musique ; « [inst] » = instrumental (comportement par défaut). */
export function cleanLyrics(params: Record<string, unknown> = {}): string {
  if (params.instrumental === true || typeof params.lyrics !== "string") return "[inst]";
  const t = params.lyrics.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, MAX_LYRICS);
  return t.length > 0 ? t : "[inst]";
}

/** Formats d'image : tous ≤ 1 mégapixel (facturé 1 mégapixel par fal.ai). */
export const IMAGE_SIZES: Record<string, string> = { "1:1": "square_hd", "16:9": "landscape_16_9", "9:16": "portrait_16_9" };

export function buildInput(kind: Kind, prompt: string, params: Record<string, unknown> = {}, imageUrl?: string) {
  if (kind === "image") {
    if (imageUrl) {
      const ratio = IMAGE_SIZES[String(params.aspect_ratio)] ? String(params.aspect_ratio) : "1:1";
      return { prompt, image_url: imageUrl, resolution_mode: ratio, num_inference_steps: 28, guidance_scale: 2.5, num_images: 1, output_format: "jpeg", enable_safety_checker: true };
    }
    const size = IMAGE_SIZES[String(params.aspect_ratio)] ?? IMAGE_SIZES["1:1"];
    return { prompt, image_size: size, num_inference_steps: 4, num_images: 1, output_format: "jpeg", enable_safety_checker: true };
  }
  if (kind === "video") {
    const ratios = imageUrl ? ["auto", "16:9", "9:16", "1:1"] : ["16:9", "9:16", "1:1"];
    const ar = ratios.includes(String(params.aspect_ratio)) ? String(params.aspect_ratio) : imageUrl ? "auto" : "16:9";
    const vs = Number(params.seconds);
    const secs = Number.isFinite(vs) ? Math.min(MAX_VIDEO_SECONDS, Math.max(MIN_VIDEO_SECONDS, Math.round(vs))) : 5;
    return {
      ...(imageUrl ? { image_url: imageUrl } : {}),
      prompt, aspect_ratio: ar, resolution: "720p", num_frames: secs * 24 + 1, frames_per_second: 24, num_inference_steps: 30,
      enable_safety_checker: true, enable_output_safety_checker: true,
    };
  }
  const s = Number(params.seconds);
  const duration = Number.isFinite(s) ? Math.min(MAX_MUSIC_SECONDS, Math.max(5, Math.round(s))) : 20;
  return { tags: prompt, lyrics: cleanLyrics(params), duration, number_of_steps: 27, enable_safety_checker: true };
}

export function pickMediaUrl(kind: Kind, res: any): string | null {
  const u = kind === "video" ? res?.video?.url : kind === "image" ? res?.images?.[0]?.url : res?.audio?.url;
  return typeof u === "string" && /^https:\/\//i.test(u) ? u : null;
}

export function extFor(kind: Kind, url: string, contentType: string | null): "mp4" | "webm" | "mp3" | "wav" | "ogg" | "png" | "jpg" | "webp" {
  const ct = (contentType ?? "").toLowerCase();
  const path = (() => { try { return new URL(url).pathname.toLowerCase(); } catch { return ""; } })();
  if (kind === "image") return ct.includes("png") || path.endsWith(".png") ? "png" : ct.includes("webp") || path.endsWith(".webp") ? "webp" : "jpg";
  if (kind === "video") return ct.includes("webm") || path.endsWith(".webm") ? "webm" : "mp4";
  if (ct.includes("mpeg") || ct.includes("mp3") || path.endsWith(".mp3")) return "mp3";
  if (ct.includes("ogg") || path.endsWith(".ogg")) return "ogg";
  return "wav";
}
export const MIME: Record<string, string> = { mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

export const isFalQueueUrl = (u: unknown) => {
  try { const x = new URL(String(u)); return x.protocol === "https:" && x.hostname === "queue.fal.run"; } catch { return false; }
};

export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export interface Deps {
  admin: any;
  env: (k: string) => string | undefined;
  fetch: typeof fetch;
}

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

export function makeHandler(d: Deps) {
  const { admin } = d;
  const falKey = () => d.env("FAL_KEY");

  const falJson = async (url: string, init: RequestInit = {}) => {
    if (!isFalQueueUrl(url)) throw new Error("fal_url_refused");
    const key = falKey();
    if (!key) throw new Error("fal_not_configured");
    return d.fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Key ${key}` } });
  };

  async function loadJob(id: string) {
    const { data } = await admin.from("gen_jobs")
      .select("id,user_id,kind,status,backend,worker_id,provider_ref,attempts,prompt,params").eq("id", id).maybeSingle();
    return data ?? null;
  }

  async function finalize(job: any): Promise<{ state: string }> {
    if (!job || job.backend !== "paid") return { state: "not_paid" };
    if (job.status !== "running") return { state: job.status };
    const ref = job.provider_ref;
    if (!ref?.status_url || !ref?.response_url) return { state: "pending" };
    const kind = job.kind as Kind;
    const st = await falJson(ref.status_url);
    if (!st.ok) return { state: "pending" };
    const s = await st.json().catch(() => ({}));
    if (s?.error) { await admin.rpc("gen_paid_fail", { p_job: job.id, p_detail: "La génération a échoué. Veuillez réessayer." }); return { state: "failed" }; }
    if (s?.status !== "COMPLETED") return { state: s?.status === "IN_PROGRESS" ? "running" : "pending" };
    const rr = await falJson(ref.response_url);
    if (rr.status >= 500) return { state: "pending" };
    const res = rr.ok ? await rr.json().catch(() => null) : null;
    const url = pickMediaUrl(kind, res);
    if (!url) { await admin.rpc("gen_paid_fail", { p_job: job.id, p_detail: "La génération a échoué. Veuillez réessayer." }); return { state: "failed" }; }
    const media = await d.fetch(url);
    const len = Number(media.headers.get("content-length") ?? 0);
    if (!media.ok || len > MAX_BYTES) { await admin.rpc("gen_paid_fail", { p_job: job.id, p_detail: "Le fichier généré n’a pas pu être récupéré. Veuillez réessayer." }); return { state: "failed" }; }
    const bytes = new Uint8Array(await media.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) { await admin.rpc("gen_paid_fail", { p_job: job.id, p_detail: "Le fichier généré n’a pas pu être récupéré. Veuillez réessayer." }); return { state: "failed" }; }
    const ext = extFor(kind, url, media.headers.get("content-type"));
    const path = `${job.user_id}/${job.id}.${ext}`;
    const up = await admin.storage.from("creations").upload(path, bytes, { contentType: MIME[ext], upsert: true });
    if (up.error) throw new Error("upload_failed");
    const { error } = await admin.rpc("gen_complete", { p_worker: job.worker_id, p_job: job.id, p_ext: ext, p_provider: "fal", p_model: modelFor(kind, job.params ?? {}) });
    if (error && !/job_not_running/.test(error.message ?? "")) throw new Error("complete_failed");
    return { state: "done" };
  }

  async function submit(userId: string, jobId: string) {
    const { data: r } = await admin.rpc("gen_paid_reserve", { p_job: jobId, p_user: userId });
    if (!r?.ok) return { ok: false, reason: r?.reason ?? "not_available" };
    try {
      const kind = r.kind as Kind;
      const params = (r.params ?? {}) as Record<string, unknown>;
      let imageUrl: string | undefined;
      if (typeof params.image_path === "string") {
        const path = refImagePath(userId, params);
        if (!path) throw new Error("bad_image");
        const sg = await admin.storage.from("creations").createSignedUrl(path, 3600);
        if (sg?.error || !sg?.data?.signedUrl || !/^https:\/\//i.test(sg.data.signedUrl)) throw new Error("image_unreadable");
        imageUrl = sg.data.signedUrl;
      }
      const model = modelFor(kind, params);
      const cfg = (await admin.from("gen_paid_config").select("webhook_secret").eq("id", 1).maybeSingle()).data;
      const base = d.env("SUPABASE_URL");
      if (!cfg?.webhook_secret || !base) throw new Error("not_configured");
      const hook = `${base}/functions/v1/gen-paid?hook=${cfg.webhook_secret}&job=${jobId}`;
      const resp = await falJson(`https://queue.fal.run/${model}?fal_webhook=${encodeURIComponent(hook)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildInput(kind, String(r.prompt), params, imageUrl)),
      });
      if (!resp.ok) throw new Error(`fal_${resp.status}`);
      const q = await resp.json();
      if (!q?.request_id || !isFalQueueUrl(q.status_url) || !isFalQueueUrl(q.response_url)) throw new Error("fal_bad_response");
      await admin.rpc("gen_paid_attach", { p_job: jobId, p_ref: { request_id: q.request_id, status_url: q.status_url, response_url: q.response_url, cancel_url: q.cancel_url ?? null, model } });
      return { ok: true };
    } catch {
      await admin.rpc("gen_paid_release", { p_job: jobId });
      return { ok: false, reason: "submit_failed" };
    }
  }

  return async function handle(req: Request): Promise<Response> {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (req.method !== "POST") return json({ error: "POST uniquement" }, 405);
    const url = new URL(req.url);

    if (url.searchParams.has("hook")) {
      const jobId = url.searchParams.get("job");
      const secret = (await admin.from("gen_paid_config").select("webhook_secret").eq("id", 1).maybeSingle()).data?.webhook_secret;
      if (!secret || !safeEqual(String(url.searchParams.get("hook")), String(secret)) || !isUuid(jobId)) return json({ error: "unauthorized" }, 401);
      try { return json(await finalize(await loadJob(jobId))); }
      catch { return json({ error: "retry" }, 500); }
    }

    const m = /^Bearer (.+)$/.exec(req.headers.get("Authorization") ?? "");
    if (!m) return json({ error: "unauthorized" }, 401);
    const { data: u } = await admin.auth.getUser(m[1]);
    const userId = u?.user?.id;
    if (!userId) return json({ error: "unauthorized" }, 401);
    let body: any; try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }
    if (!isUuid(body?.job_id)) return json({ error: "invalid_job" }, 400);
    const job = await loadJob(body.job_id);
    if (!job || job.user_id !== userId) return json({ error: "not_found" }, 404);

    switch (body.action) {
      case "submit": return json(await submit(userId, job.id));
      case "check": {
        try { return json(await finalize(job)); } catch { return json({ state: "pending" }); }
      }
      case "cancel": {
        if (job.backend === "paid" && job.status === "cancelled" && job.provider_ref?.cancel_url) {
          try { await falJson(job.provider_ref.cancel_url, { method: "PUT" }); } catch {  }
        }
        return json({ ok: true });
      }
      default: return json({ error: "unknown_action" }, 400);
    }
  };
}
