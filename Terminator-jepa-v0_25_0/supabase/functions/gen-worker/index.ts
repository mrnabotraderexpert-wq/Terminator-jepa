import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXTS = ["mp4", "webm", "mp3", "wav", "ogg"];
const CODES = ["provider_quota", "transient", "unsupported", "invalid_prompt", "model_error"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST uniquement" }, 405);
  const m = /^Bearer (tjw_[0-9a-f]{64})$/.exec(req.headers.get("Authorization") ?? "");
  if (!m) return json({ error: "unauthorized" }, 401);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (!body || typeof body !== "object") return json({ error: "invalid_json" }, 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const provider = typeof body.provider === "string" ? body.provider.slice(0, 40) : null;
  const { data: w } = await admin.rpc("gen_worker_auth", { p_token: m[1], p_provider: provider });
  if (!w) return json({ error: "unauthorized" }, 401);
  const worker: string = w.id;
  const jobId = typeof body.job_id === "string" && UUID.test(body.job_id) ? body.job_id : null;

  switch (body.action) {
    case "ping":
      return json({ ok: true, kinds: w.kinds });

    case "claim": {
      const wanted = Array.isArray(body.kinds) ? body.kinds.filter((k: unknown) => typeof k === "string" && w.kinds.includes(k)) : w.kinds;
      if (!wanted.length) return json({ job: null });
      const { data, error } = await admin.rpc("gen_claim", { p_worker: worker, p_kinds: wanted, p_lease_seconds: 300 });
      if (error) return json({ error: "claim_failed" }, 500);
      return json({ job: data ?? null });
    }

    case "heartbeat": {
      if (!jobId) return json({ error: "job_id requis" }, 400);
      const p = Number.isFinite(body.progress) ? Math.round(body.progress) : null;
      const { data, error } = await admin.rpc("gen_heartbeat", { p_worker: worker, p_job: jobId, p_progress: p, p_lease_seconds: 300 });
      if (error) return json({ error: "heartbeat_failed" }, 500);
      return json(data);
    }

    case "upload_url": {
      if (!jobId || !EXTS.includes(body.ext)) return json({ error: "job_id et ext valides requis" }, 400);
      const { data: job } = await admin.from("gen_jobs").select("user_id,kind,status,worker_id").eq("id", jobId).maybeSingle();
      if (!job || job.worker_id !== worker || job.status !== "running") return json({ error: "job_not_running" }, 409);
      if ((job.kind === "video") !== ["mp4", "webm"].includes(body.ext)) return json({ error: "bad_extension_for_kind" }, 400);
      const path = `${job.user_id}/${jobId}.${body.ext}`;
      const { data, error } = await admin.storage.from("creations").createSignedUploadUrl(path, { upsert: true });
      if (error || !data) return json({ error: "upload_url_failed" }, 500);
      return json({ url: data.signedUrl, path });
    }

    case "complete": {
      if (!jobId || !EXTS.includes(body.ext)) return json({ error: "job_id et ext valides requis" }, 400);
      const model = typeof body.model === "string" ? body.model.slice(0, 120) : "inconnu";
      const { data, error } = await admin.rpc("gen_complete", { p_worker: worker, p_job: jobId, p_ext: body.ext, p_provider: provider ?? "inconnu", p_model: model });
      if (error) return json({ error: error.message === "upload_missing" ? "upload_missing" : "complete_refused" }, 409);
      return json({ ok: true, ...data });
    }

    case "fail": {
      if (!jobId) return json({ error: "job_id requis" }, 400);
      const code = CODES.includes(body.code) ? body.code : "model_error";
      const retry = Number.isFinite(body.retry_after) ? Math.max(0, Math.round(body.retry_after)) : 0;
      const { data, error } = await admin.rpc("gen_fail", { p_worker: worker, p_job: jobId, p_code: code, p_retry_after: retry });
      if (error) return json({ error: "fail_failed" }, 500);
      return json(data);
    }

    default:
      return json({ error: "action inconnue" }, 400);
  }
});

