export const MAYA_DEFAULTS = {
  url: "https://zxmgwyrnfshrspplfxpf.supabase.co",
  key: "sb_publishable_5I-c13DK_gRqIep_YwEBtg_g76CXbXG",
  site: "https://maya-pay.com",
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const isPackId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9_-]{1,40}$/.test(v);
const SAFE_MAYA_ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const RECHECK_DAYS = 7;

export function normalizeNumber(raw: unknown): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00223")) d = d.slice(5);
  else if (d.startsWith("223") && d.length > 10) d = d.slice(3);
  return d;
}

export const payUrl = (site: string, id: string) => `${site}/#/pay?i=${encodeURIComponent(id)}`;

export interface Deps {
  admin: any;
  env: (k: string) => string | undefined;
  fetch: typeof fetch;
  now?: () => number;
}

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

class MayaError extends Error { code: string; constructor(code: string) { super(code); this.code = code; } }

export function makeHandler(d: Deps) {
  const { admin } = d;
  const now = () => (d.now ? d.now() : Date.now());
  const httpsOnly = (u: string | undefined, fallback: string) => (u && /^https:\/\/[^\s]+$/.test(u) ? u.replace(/\/+$/, "") : fallback);
  const maya = () => ({
    url: httpsOnly(d.env("MAYA_URL"), MAYA_DEFAULTS.url),
    key: d.env("MAYA_KEY") || MAYA_DEFAULTS.key,
    site: httpsOnly(d.env("MAYA_SITE"), MAYA_DEFAULTS.site),
  });

  async function mayaRpc(fn: string, args: Record<string, unknown>, timeoutMs = 15000): Promise<any> {
    const m = maya();
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await d.fetch(`${m.url}/rest/v1/rpc/${fn}`, {
        method: "POST", headers: { "Content-Type": "application/json", apikey: m.key }, body: JSON.stringify(args), signal: ctrl.signal,
      });
      if (!res.ok) {
        let code = `http_${res.status}`;
        try { const b = await res.json(); if (typeof b?.message === "string") code = b.message.slice(0, 60); } catch { /* corps non JSON */ }
        throw new MayaError(code);
      }
      return await res.json();
    } catch (e) {
      if (e instanceof MayaError) throw e;
      throw new MayaError("unreachable");
    } finally { clearTimeout(t); }
  }

  const publicReason = (code: string) => (code === "rate_limited" ? "payment_busy" : "payment_unavailable");

  async function buy(userId: string, packId: string) {
    const { data: s, error } = await admin.rpc("credit_order_start", { p_user: userId, p_pack: packId });
    if (error || !s) return { ok: false, reason: "unavailable" };
    if (!s.ok) return { ok: false, reason: String(s.reason ?? "unavailable") };
    const orange = normalizeNumber(s.orange), moov = normalizeNumber(s.moov);
    const bad = (x: string) => x.length < 8 || x.length > 10;
    if ((!orange && !moov) || (orange && bad(orange)) || (moov && bad(moov))) {
      await admin.rpc("credit_order_fail", { p_order: s.order_id, p_detail: "bad_merchant_number" });
      return { ok: false, reason: "not_configured" };
    }
    let link: any;
    try {
      link = await mayaRpc("mayapay_create_v3", {
        p_name: String(s.name).slice(0, 40), p_number_orange: orange || null, p_number_moov: moov || null,
        p_amount: s.amount_fcfa, p_description: String(s.description ?? "").slice(0, 120), p_hours: s.hours, p_photo: null,
      }, 30000);
    } catch (e) {
      const code = e instanceof MayaError ? e.code : "unreachable";
      await admin.rpc("credit_order_fail", { p_order: s.order_id, p_detail: `maya_${code}` });
      return { ok: false, reason: publicReason(code) };
    }
    if (!link || typeof link.id !== "string" || !SAFE_MAYA_ID.test(link.id) || typeof link.key !== "string") {
      await admin.rpc("credit_order_fail", { p_order: s.order_id, p_detail: "maya_invalid_response" });
      return { ok: false, reason: "payment_unavailable" };
    }
    const { data: attached } = await admin.rpc("credit_order_attach", { p_order: s.order_id, p_maya_id: link.id, p_maya_key: link.key });
    if (attached !== true) return { ok: false, reason: "unavailable" };
    return { ok: true, order_id: s.order_id, credits: s.credits, amount_fcfa: s.amount_fcfa, pay_url: payUrl(maya().site, link.id) };
  }

  async function check(userId: string, orderId: string) {
    const { data: o } = await admin.from("credit_orders")
      .select("id,user_id,status,maya_id,credits,created_at,expires_at").eq("id", orderId).maybeSingle();
    if (!o || o.user_id !== userId) return null;
    if (o.status === "paid") return { ok: true, state: "paid", credits: o.credits };
    if (!["pending", "to_check", "expired"].includes(o.status) || !o.maya_id) return { ok: true, state: o.status === "creating" ? "pending" : o.status };
    const ageMs = now() - Date.parse(o.created_at);
    if (o.status === "expired" && ageMs > RECHECK_DAYS * 86400000) return { ok: true, state: "expired" };

    let r: any;
    try { r = await mayaRpc("mayapay_sms_result", { p_id: o.maya_id }); }
    catch { return { ok: true, state: o.status === "to_check" ? "to_check" : "pending", note: "unreachable" }; }

    if (r && r.status === "confirmed") {
      const { data: s } = await admin.rpc("credit_order_settle", { p_order: o.id, p_state: "paid" });
      if (s?.ok && s.state === "paid") return { ok: true, state: "paid", credits: s.credits, balance: s.balance };
      return { ok: true, state: "pending", note: "settle_retry" };
    }
    if (r && r.status === "check") {
      await admin.rpc("credit_order_settle", { p_order: o.id, p_state: "to_check" });
      return { ok: true, state: "to_check" };
    }
    if (o.status === "pending" && Date.parse(o.expires_at) < now()) {
      await admin.rpc("credit_order_expire", { p_order: o.id });
      return { ok: true, state: "expired" };
    }
    if (o.status === "expired") return { ok: true, state: "expired" };
    if (o.status === "to_check") return { ok: true, state: "to_check" };
    return { ok: true, state: "pending", note: r && r.status === "rejected" ? "rejected" : undefined };
  }

  return async function handle(req: Request): Promise<Response> {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (req.method !== "POST") return json({ error: "POST uniquement" }, 405);
    const m = /^Bearer (.+)$/.exec(req.headers.get("Authorization") ?? "");
    if (!m) return json({ error: "unauthorized" }, 401);
    const { data: u } = await admin.auth.getUser(m[1]);
    const userId = u?.user?.id;
    if (!userId) return json({ error: "unauthorized" }, 401);
    let body: any; try { body = await req.json(); } catch { return json({ error: "invalid_json" }, 400); }

    switch (body?.action) {
      case "buy": {
        if (!isPackId(body.pack_id)) return json({ error: "invalid_pack" }, 400);
        try { return json(await buy(userId, body.pack_id)); } catch { return json({ ok: false, reason: "unavailable" }); }
      }
      case "check": {
        if (!isUuid(body.order_id)) return json({ error: "invalid_order" }, 400);
        try {
          const r = await check(userId, body.order_id);
          return r ? json(r) : json({ error: "not_found" }, 404);
        } catch { return json({ ok: true, state: "pending", note: "retry" }); }
      }
      default: return json({ error: "unknown_action" }, 400);
    }
  };
}
