// Passerelle vers les Edge Functions Supabase EXISTANTES (gemini-chat, agent-run, marketing).
// Elles ne sont ni remplacées ni modifiées : le Worker valide l'entrée, limite les abus, puis transmet
// le jeton de l'utilisateur tel quel (la fonction re-vérifie l'utilisateur ; la RLS reste appliquée).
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
  if (!assertFree(env, r.service)) throw new HttpError(403, 'service_blocked', 'Service bloqué par le mode strictement gratuit.');
  const body = r.build(await readJson(request, r.max)); // champs recopiés un par un : rien d'autre n'est transmis
  let up;
  try {
    up = await fetch(`${env.SUPABASE_URL}/functions/v1/${r.fn}`, {
      method: 'POST', signal: AbortSignal.timeout(40_000),
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new HttpError(504, e?.name === 'TimeoutError' ? 'upstream_timeout' : 'upstream_unreachable', 'Le service ne répond pas.');
  }
  const d = await up.json().catch(() => null);
  if (!d || typeof d !== 'object') throw new HttpError(502, 'upstream_bad_response', 'Réponse du service invalide.');
  if (!up.ok) {
    const status = [400, 401, 404, 409, 429, 501].includes(up.status) ? up.status : 502;
    return json({ error: String(d.error || 'Erreur du service').slice(0, 300), code: 'upstream_error', ...(d.detail ? { detail: String(d.detail).slice(0, 300) } : {}) }, status);
  }
  return json(d);
}
