import { SUPABASE_URL, SUPABASE_KEY, WORKER_URL } from './config.js';
import { trackBrain } from './viz/brain.js';

const WORK = { 'gemini-chat': 'reflexion', 'agent-run': 'collaboration', 'hf-image': 'generation', marketing: 'planification' };

const KEY = 'terminator.session';
const store = {
  get() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } },
  set(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* stockage indisponible */ } },
  clear() { try { localStorage.removeItem(KEY); } catch { /* rien */ } },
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

/** Appelle une Edge Function. Les erreurs du serveur sont renvoyées telles quelles (aucune réponse inventée). */
export const callFunction = (name, body) => trackBrain(WORK[name] || 'execution', () => route(name, body));
// Image et voix : Worker Cloudflare (Workers AI, quota gratuit). Hugging Face n'offre plus de crédit gratuit : musique et vidéo
// n'y sont donc plus envoyées (aucune dépense automatique). Les autres fonctions restent sur Supabase, inchangées.
function route(name, body) {
  if (name === 'hf-image' && body && body.action !== 'health') {
    if (body.kind === 'image' || body.kind === undefined) return callWorker('image', { prompt: body.prompt });
    if (body.kind === 'tts') return callWorker('tts', { text: body.prompt });
    return Promise.reject(new Error('Indisponible en mode gratuit : aucun moteur de ' + (body.kind === 'video' ? 'vidéo' : 'musique') + ' gratuit n’est connecté.'));
  }
  return callFunctionRaw(name, body);
}
async function callWorker(path, body) {
  const t = await accessToken();
  const r = await fetch(`${WORKER_URL}/api/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}
async function callFunctionRaw(name, body) {
  const t = await accessToken();
  const r = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error ? `${d.error}${d.detail ? ' — ' + d.detail : ''}` : `HTTP ${r.status}`);
  return d;
}
export const isSupabaseUrl = (u) => typeof u === 'string' && u.startsWith(`${SUPABASE_URL}/`);

/** Accès base de données via PostgREST : la sécurité est assurée par la RLS (l'utilisateur ne voit que ses lignes). */
export const rest = (method, path, body) => trackBrain(method === 'GET' ? 'recherche' : 'execution', () => restRaw(method, path, body));
async function restRaw(method, path, body) {
  const t = await accessToken();
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method, headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.message || `HTTP ${r.status}`);
  return d;
}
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
