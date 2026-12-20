import { HttpError, readJson, json } from '../lib/http.js';
import { assertFree } from '../lib/services.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v, max, name) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new HttpError(400, 'invalid_input', `${name} vide ou trop long (${max} max).`);
  return v.trim();
};

const ROUTES = {
  chat: { fn: 'gemini-chat', service: 'gemini', max: 16_000, build(b) {
    if (b.action === 'health') return { action: 'health' };
    const out = { message: str(b.message, 8000, 'message') };
    if (b.conversation_id !== undefined) { if (typeof b.conversation_id !== 'string' || !UUID.test(b.conversation_id)) throw new HttpError(400, 'invalid_input', 'conversation_id invalide.'); out.conversation_id = b.conversation_id; }
    return out;
  } },
  'agent-run': { fn: 'agent-run', service: 'gemini', max: 10_000, build(b) {
    const agent = str(b.agent, 64, 'agent');
    if (!/^[a-z0-9_-]+$/i.test(agent)) throw new HttpError(400, 'invalid_input', 'agent invalide.');
    return { agent, task: str(b.task, 4000, 'task') };
  } },
  marketing: { fn: 'marketing', service: 'gemini', max: 8_000, build(b) {
    const a = b.action;
    if (a === 'draft') return { action: a, topic: str(b.topic, 1500, 'topic'), platform: ['facebook', 'instagram', 'tiktok', 'youtube', 'autre'].includes(b.platform) ? b.platform : 'autre' };
    if (a === 'approve' || a === 'reject') { if (typeof b.post_id !== 'string' || !UUID.test(b.post_id)) throw new HttpError(400, 'invalid_input', 'post_id invalide.'); return { action: a, post_id: b.post_id }; }
    if (a === 'report' || a === 'publish') return { action: a };
    throw new HttpError(400, 'invalid_input', 'action inconnue (draft, approve, reject, publish, report).');
  } },
};

export const proxyRoutes = Object.keys(ROUTES);

export async function proxy(name, request, env, user) {
  const r = ROUTES[name];
  if (!assertFree(env, r.service)) throw new HttpError(403, 'service_blocked', 'Cette fonctionnalité est momentanément indisponible.');
  const body = r.build(await readJson(request, r.max));
  let up;
  try {
    up = await fetch(`${env.SUPABASE_URL}/functions/v1/${r.fn}`, {
      method: 'POST', signal: AbortSignal.timeout(40_000),
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new HttpError(504, e?.name === 'TimeoutError' ? 'upstream_timeout' : 'upstream_unreachable', 'Veuillez réessayer dans quelques instants.');
  }
  const d = await up.json().catch(() => null);
  if (!d || typeof d !== 'object') throw new HttpError(502, 'upstream_bad_response', 'Votre demande n’a pas pu être traitée.');
  if (!up.ok) {
    if (up.status === 429) throw new HttpError(429, 'quota_exceeded', 'Limite quotidienne atteinte. Veuillez réessayer plus tard.');
    if (up.status === 401) throw new HttpError(401, 'unauthenticated', 'Veuillez vous reconnecter.');
    if (up.status === 404) throw new HttpError(404, 'not_found', 'Élément introuvable.');
    if (up.status === 409) throw new HttpError(409, 'conflict', 'Cette action n’est plus possible dans l’état actuel.');
    if (up.status === 501) throw new HttpError(501, 'not_available', 'Cette fonctionnalité est momentanément indisponible.');
    if (up.status === 400) throw new HttpError(400, 'invalid_input', 'Votre demande n’a pas pu être traitée.');
    throw new HttpError(502, 'upstream_error', 'Une erreur est survenue. Veuillez réessayer.');
  }
  return json(d);
}
