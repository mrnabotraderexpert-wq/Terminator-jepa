// Point d'entrée du Worker TERMINATOR JEPA.
// - /api/*  : API (ce fichier). - tout le reste : site statique existant (binding ASSETS), inchangé.
import { HttpError, json, corsHeaders, allowedOrigin } from './lib/http.js';
import { authenticate } from './lib/auth.js';
import { rateLimit } from './lib/limits.js';
import { availability, strictFree } from './lib/services.js';
import { log } from './lib/log.js';
import { proxy, proxyRoutes } from './routes/proxy.js';
import { image, vision, tts } from './routes/ai.js';

const AUTHED = {
  'POST /api/image': image,
  'POST /api/vision': vision,
  'POST /api/tts': tts,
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
  // Origine navigateur non autorisée : refusée pour toute route (protège contre l'usage depuis un site tiers).
  if (request.headers.get('Origin') && !allowedOrigin(request, env)) throw new HttpError(403, 'origin_forbidden', 'Origine non autorisée.');

  if (key === 'GET /api/health') {
    // Public et minimal : aucune valeur de secret, seulement des booléens de présence.
    return json({ ok: true, strict_free: strictFree(env), bindings: { ai: !!env.AI, assets: !!env.ASSETS }, secrets_present: { service_role: !!env.SUPABASE_SERVICE_ROLE_KEY } });
  }
  const handler = AUTHED[key] || (key === 'GET /api/status' ? statusRoute : null);
  if (!handler) {
    const known = Object.keys(AUTHED).some((k) => k.endsWith(` ${path}`)) || path === '/api/status';
    throw known ? new HttpError(405, 'method_not_allowed', 'Méthode non autorisée.') : new HttpError(404, 'not_found', 'Route inconnue.');
  }
  const user = await authenticate(request, env);
  await rateLimit(env, `u:${user.id}`);
  return handler(request, env, user);
}

async function statusRoute(request, env) {
  return json({ strict_free: strictFree(env), services: availability(env), limits: { daily_per_user: Number(env.DAILY_LIMIT_PER_USER) || 50, per_minute: Number(env.RATE_LIMIT_PER_MINUTE) || 30 } });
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
        code = 'internal_error'; // détails jamais renvoyés ni journalisés (ils pourraient contenir des données)
        res = json({ error: 'Erreur interne.', code, request_id: id }, 500);
      }
    }
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries(corsHeaders(request, env))) h.set(k, v);
    log(res.status >= 500 ? 'error' : 'info', { id, route: path, method: request.method, status: res.status, ms: Date.now() - t0, code });
    return new Response(res.body, { status: res.status, headers: h });
  },
};
