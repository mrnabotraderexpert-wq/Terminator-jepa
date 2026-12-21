import { SUPABASE_URL, SUPABASE_KEY, WORKER_URL } from './config.js';
import { trackBrain } from './viz/brain.js';

const WORK = { 'gemini-chat': 'reflexion', 'agent-run': 'collaboration', 'hf-image': 'generation', marketing: 'planification', 'gen-paid': 'generation' };

const KEY = 'terminator.session';
const store = {
  get() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } },
  set(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {  } },
  clear() { try { localStorage.removeItem(KEY); } catch {  } },
};

async function authCall(path, body) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.msg || d.error_description || d.message || `HTTP ${r.status}`);
  return d;
}
function keep(d) {
  const s = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600), email: d.user?.email, uid: d.user?.id };
  store.set(s); return s;
}
export const session = () => store.get();
export const signIn = async (email, password) => keep(await authCall('token?grant_type=password', { email, password }));
export async function signUp(email, password) {
  const d = await authCall('signup', { email, password });
  if (!d.access_token) throw new Error('Compte créé. Confirme ton e-mail (lien reçu), puis connecte-toi.');
  return keep(d);
}
export const signOut = () => store.clear();

async function accessToken() {
  let s = store.get();
  if (!s) throw new Error('Non connecté.');
  if (s.expires_at - 60 < Date.now() / 1000) {
    try { s = keep(await authCall('token?grant_type=refresh_token', { refresh_token: s.refresh_token })); }
    catch { store.clear(); throw new Error('Session expirée : reconnecte-toi.'); }
  }
  return s.access_token;
}

export const callFunction = (name, body) => trackBrain(WORK[name] || 'execution', () => masked(() => route(name, body)));

const TECH = /gemini|google|hugging|cloudflare|workers?\b|supabase|postgres|deno|edge|flux|whisper|neuron|@cf|stack|token|jeton|jwt|http \d|provider|fournisseur|mod[eè]le|quota|api\b|relation|violates|secret|cl[ée]\b|endpoint|undefined|\[object/i;
export const publicMessage = (e) => {
  if (e instanceof TypeError) return e;
  if (e && e.status === 429) return new Error('Limite d’utilisation atteinte. Veuillez réessayer plus tard.');
  const m = String(e?.message ?? '');
  return new Error(!m || TECH.test(m) ? 'Une erreur est survenue. Veuillez réessayer.' : m);
};
async function masked(fn) { try { return await fn(); } catch (e) { throw publicMessage(e); } }
function route(name, body) {
  if (name === 'hf-image' && body && body.action !== 'health') {
    if (body.kind === 'image' || body.kind === undefined) return callWorker('image', { prompt: body.prompt });
    if (body.kind === 'tts') return callWorker('tts', { text: body.prompt });
    return Promise.reject(new Error('Cette fonctionnalité est momentanément indisponible.'));
  }
  return callFunctionRaw(name, body);
}
async function callWorker(path, body) {
  const t = await accessToken();
  const r = await fetch(`${WORKER_URL}/api/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { status: r.status });
  return d;
}
async function callFunctionRaw(name, body) {
  const t = await accessToken();
  const r = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error ? `${d.error}${d.detail ? ' — ' + d.detail : ''}` : `HTTP ${r.status}`), { status: r.status });
  return d;
}
export const worker = (path, body) => trackBrain(path === 'stt' ? 'ecoute' : 'reflexion', () => masked(() => callWorker(path, body)));
export const adminStatus = () => masked(async () => {
  const t = await accessToken();
  const r = await fetch(`${WORKER_URL}/api/admin/status`, { headers: { Authorization: `Bearer ${t}` } });
  if (!r.ok) throw Object.assign(new Error('Accès réservé'), { status: r.status });
  return r.json();
});
export const isSupabaseUrl = (u) => typeof u === 'string' && u.startsWith(`${SUPABASE_URL}/`);

export const rest = (method, path, body) => trackBrain(method === 'GET' ? 'recherche' : 'execution', () => masked(() => restRaw(method, path, body)));
async function restRaw(method, path, body) {
  const t = await accessToken();
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method, headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(d?.message || `HTTP ${r.status}`), { status: r.status });
  return d;
}
const RPC_MSG = {
  daily_quota: 'Limite quotidienne atteinte pour ce type de création. Réessaie demain.',
  too_many_active: 'Tu as déjà des demandes en cours. Attends qu’elles se terminent ou annule-en une.',
  bad_prompt: 'La description doit contenir entre 3 et 1000 caractères.',
  bad_params: 'Options de création invalides.',
  bad_image: 'L’image de départ est introuvable. Choisis-la de nouveau.',
  bad_kind: 'Ce type de création n’est pas pris en charge.',
  price_not_set: 'Le Studio Image n’est pas encore ouvert : le prix n’est pas configuré.',
  model_off: 'Ce service est momentanément indisponible. Réessaie plus tard.',
  margin_too_low: 'Ce service est momentanément indisponible. Réessaie plus tard.',
  margin_below_min: 'La marge visée ne peut pas être inférieure à la marge minimale.',
  bad_name: 'Nom affiché invalide (1 à 40 caractères).',
  bad_price: 'Tarif invalide.',
  bad_source: 'Le lien de la source doit commencer par https://.',
  unknown_model: 'Modèle inconnu.',
  paid_off: 'La génération est momentanément indisponible. Réessaie plus tard.',
  long_music_off: 'Les morceaux de plus de 30 secondes ne sont pas disponibles pour le moment. Choisis 30 secondes ou moins.',
  insufficient_credits: 'Crédits insuffisants pour la génération rapide. Recharge dans l’écran Crédits.',
  forbidden: 'Accès réservé à l’administrateur.',
  merchant_required: 'Renseigne un numéro Orange ou Moov avant d’activer les crédits.',
  user_not_found: 'Aucun compte avec cet e-mail.',
  bad_amount: 'Montant invalide.',
  not_authenticated: 'Session expirée : reconnecte-toi.',
};
export function rpcError(e) {
  if (e instanceof TypeError) return e;
  const code = String(e?.message ?? '').trim();
  return RPC_MSG[code] ? Object.assign(new Error(RPC_MSG[code]), { code }) : publicMessage(e);
}
export const rpc = (name, args = {}) => trackBrain('generation', async () => { try { return await restRaw('POST', `rpc/${name}`, args); } catch (e) { throw rpcError(e); } });
export async function uploadFile(bucket, path, file) {
  const t = await accessToken();
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`, {
    method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${t}`, 'Content-Type': file.type || 'application/octet-stream' }, body: file,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.message || `Envoi refusé (HTTP ${r.status})`);
}
export async function removeFiles(bucket, paths) {
  if (!paths.length) return;
  const t = await accessToken();
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}`, {
    method: 'DELETE', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: paths }),
  });
  if (!r.ok) throw new Error(`Suppression des fichiers refusée (HTTP ${r.status})`);
}
export async function signedUrl(bucket, path) {
  const t = await accessToken();
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${bucket}/${path}`, {
    method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 3600 }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.signedURL) throw new Error(d.message || `Lien refusé (HTTP ${r.status})`);
  return `${SUPABASE_URL}/storage/v1${d.signedURL}`;
}
