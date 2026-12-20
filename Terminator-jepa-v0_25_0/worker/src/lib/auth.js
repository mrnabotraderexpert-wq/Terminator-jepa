import { HttpError } from './http.js';

const JWT_RE = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

export async function authenticate(request, env) {
  const m = JWT_RE.exec(request.headers.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'unauthenticated', 'Veuillez vous connecter.');
  let r;
  try {
    r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${m[1]}` } });
  } catch { throw new HttpError(502, 'auth_unreachable', 'Service temporairement indisponible.'); }
  if (r.status === 401 || r.status === 403) throw new HttpError(401, 'unauthenticated', 'Veuillez vous reconnecter.');
  if (!r.ok) throw new HttpError(502, 'auth_unavailable', 'Service temporairement indisponible.');
  const u = await r.json().catch(() => null);
  if (!u || typeof u.id !== 'string') throw new HttpError(401, 'unauthenticated', 'Veuillez vous reconnecter.');
  return { id: u.id, token: m[1] };
}
