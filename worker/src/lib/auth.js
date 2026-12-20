// Authentification : le jeton Supabase de l'utilisateur est vérifié auprès de Supabase Auth.
// Le Worker n'invente aucune identité et ne contourne jamais la RLS : les lectures/écritures
// « au nom de l'utilisateur » utilisent son propre jeton.
import { HttpError } from './http.js';

const JWT_RE = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

export async function authenticate(request, env) {
  const m = JWT_RE.exec(request.headers.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'unauthenticated', 'Connexion requise.');
  let r;
  try {
    r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${m[1]}` } });
  } catch { throw new HttpError(502, 'auth_unreachable', 'Service d’authentification injoignable.'); }
  if (r.status === 401 || r.status === 403) throw new HttpError(401, 'unauthenticated', 'Session invalide ou expirée.');
  if (!r.ok) throw new HttpError(502, 'auth_unavailable', 'Service d’authentification indisponible.');
  const u = await r.json().catch(() => null);
  if (!u || typeof u.id !== 'string') throw new HttpError(401, 'unauthenticated', 'Session invalide.');
  return { id: u.id, token: m[1] };
}
