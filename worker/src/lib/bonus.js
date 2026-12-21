// 4 images offertes par 24 h : éligibilité et décompte en base, avec la clé service (jamais côté client).
import { HttpError } from './http.js';

async function call(env, fn, args) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new HttpError(503, 'bonus_unavailable', 'Les images offertes sont momentanément indisponibles.');
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  if (!r.ok) throw new HttpError(503, 'bonus_unavailable', 'Les images offertes sont momentanément indisponibles.');
  return r.status === 204 ? null : r.json();
}

export async function claimImage(env, userId) {
  const d = await call(env, 'bonus_claim_image', { p_user: userId });
  if (d?.ok) return d.id;
  throw new HttpError(429, d?.reason || 'bonus_unavailable', d?.reason === 'bonus_used'
    ? 'Tes images offertes sont utilisées. Reviens dans 24 heures.' : 'Bonus suspendus : un achat de crédits les réactive.');
}

export const releaseImage = (env, id) => call(env, 'bonus_release_image', { p_id: id }).catch(() => { });
