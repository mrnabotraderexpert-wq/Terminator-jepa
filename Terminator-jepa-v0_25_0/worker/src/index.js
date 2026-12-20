import { HttpError, json, corsHeaders, allowedOrigin } from './lib/http.js';
import { authenticate } from './lib/auth.js';
import { rateLimit } from './lib/limits.js';
import { availability, strictFree } from './lib/services.js';
import { log } from './lib/log.js';
import { proxy, proxyRoutes } from './routes/proxy.js';
import { image, vision, tts, translate, stt } from './routes/ai.js';
import { ask } from './routes/ask.js';

const AUTHED = {
  'POST /api/image': image,
  'POST /api/vision': vision,
  'POST /api/tts': tts,
  'POST /api/translate': translate,
  'POST /api/stt': stt,
  'POST /api/ask': ask,
  ...Object.fromEntries(proxyRoutes.map((n) => [`POST /api/${n}`, (req, env, user) => proxy(n, req, env, user)])),
};

export async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const key = `${request.method} ${path}`;

  if (request.method === 'OPTIONS') {
    if (!allowedOrigin(request, env)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }
  if (request.headers.get('Origin') && !allowedOrigin(request, env)) throw new HttpError(403, 'origin_forbidden', 'Origine non autorisée.');

  if (key === 'GET /api/health') return json({ ok: true });

  const handler = AUTHED[key] || (key === 'GET /api/status' ? statusRoute : key === 'GET /api/admin/status' ? adminStatusRoute : null);
  if (!handler) {
    const known = Object.keys(AUTHED).some((k) => k.endsWith(` ${path}`)) || path === '/api/status' || path === '/api/admin/status';
    throw known ? new HttpError(405, 'method_not_allowed', 'Méthode non autorisée.') : new HttpError(404, 'not_found', 'Route inconnue.');
  }
  const user = await authenticate(request, env);
  await rateLimit(env, `u:${user.id}`);
  return handler(request, env, user);
}

export const isAdmin = (env, user) => String(env.ADMIN_USER_IDS || '').split(',').map((x) => x.trim()).filter(Boolean).includes(user.id);

async function statusRoute(request, env) {
  const by = Object.fromEntries(availability(env).map((s) => [s.id, s.available]));
  return json({ features: { chat: by.gemini, image: by['workers-ai-image'], vision: by['workers-ai-vision'], voice: by['workers-ai-tts'], transcription: by['workers-ai-stt'], translation: by['workers-ai-translate'], video: false, music: false } });
}

async function adminStatusRoute(request, env, user) {
  if (!isAdmin(env, user)) throw new HttpError(404, 'not_found', 'Route inconnue.');
  return json({ strict_free: strictFree(env), services: availability(env), limits: { daily_per_user: Number(env.DAILY_LIMIT_PER_USER) || 50, per_minute: Number(env.RATE_LIMIT_PER_MINUTE) || 30 }, bindings: { ai: !!env.AI, assets: !!env.ASSETS }, secrets_present: { service_role: !!env.SUPABASE_SERVICE_ROLE_KEY } });
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/api/') && path !== '/api') return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
    const id = crypto.randomUUID().slice(0, 8);
    const t0 = Date.now();
    let res;
    let code = 'ok';
    try {
      res = await handleApi(request, env);
    } catch (e) {
      if (e instanceof HttpError) {
        code = e.code;
        res = json({ error: e.message, code: e.code, request_id: id, ...e.extra }, e.status, e.extra.retry_after ? { 'Retry-After': String(e.extra.retry_after) } : {});
      } else {
        code = 'internal_error';
        res = json({ error: 'Erreur interne.', code, request_id: id }, 500);
      }
    }
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries(corsHeaders(request, env))) h.set(k, v);
    log(res.status >= 500 ? 'error' : 'info', { id, route: path, method: request.method, status: res.status, ms: Date.now() - t0, code });
    return new Response(res.body, { status: res.status, headers: h });
  },
};
