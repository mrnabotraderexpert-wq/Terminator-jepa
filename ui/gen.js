

import { rpc, signedUrl, callFunction, uploadFile, removeFiles, session } from './api.js';

const KEY = 'terminator.genjobs';
const TERMINAL = new Set(['done', 'failed', 'cancelled', 'expired']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const KINDS = ['video', 'music', 'image', 'voice', 'avatar'];
// Voix, émotions et langues documentées par le fournisseur pour le modèle vocal (fiche du modèle, 21/12/2026).
export const VOICES = [['Wise_Woman', 'Sage (femme)'], ['Calm_Woman', 'Calme (femme)'], ['Inspirational_girl', 'Inspirante (jeune femme)'], ['Lively_Girl', 'Vive (jeune femme)'], ['Lovely_Girl', 'Douce (jeune femme)'], ['Sweet_Girl_2', 'Suave (jeune femme)'], ['Exuberant_Girl', 'Exubérante (jeune femme)'], ['Abbess', 'Abbesse (femme)'], ['Friendly_Person', 'Amicale'], ['Deep_Voice_Man', 'Grave (homme)'], ['Casual_Guy', 'Décontracté (homme)'], ['Patient_Man', 'Patient (homme)'], ['Determined_Man', 'Déterminé (homme)'], ['Elegant_Man', 'Élégant (homme)'], ['Young_Knight', 'Jeune chevalier (homme)'], ['Decent_Boy', 'Garçon'], ['Imposing_Manner', 'Imposant']];
export const VOICE_EMOTIONS = [['', 'Naturelle'], ['happy', 'Joyeuse'], ['sad', 'Triste'], ['angry', 'En colère'], ['fearful', 'Craintive'], ['surprised', 'Surprise'], ['disgusted', 'Dégoûtée'], ['neutral', 'Neutre']];
export const VOICE_LANGUAGES = [['auto', 'Détection automatique'], ['French', 'Français'], ['English', 'Anglais'], ['Spanish', 'Espagnol'], ['Portuguese', 'Portugais'], ['German', 'Allemand'], ['Italian', 'Italien'], ['Arabic', 'Arabe'], ['Turkish', 'Turc'], ['Dutch', 'Néerlandais'], ['Russian', 'Russe'], ['Japanese', 'Japonais'], ['Korean', 'Coréen'], ['Hindi', 'Hindi'], ['Indonesian', 'Indonésien'], ['Vietnamese', 'Vietnamien'], ['Chinese', 'Chinois']];
export const MAX_VOICE_CHARS = 5000;
export const IMAGE_FORMATS = ['1:1', '16:9', '9:16'];
export const IMAGE_STYLES = { libre: '', photo: 'photographie réaliste, haute qualité, éclairage naturel', illustration: 'illustration numérique détaillée', affiche: 'affiche publicitaire professionnelle, composition graphique forte', logo: 'logo vectoriel simple, fond uni, formes nettes' };
export function stylePrompt(prompt, style) {
  const p = String(prompt ?? '').trim(); const s = IMAGE_STYLES[style];
  return s ? `${p}, ${s}`.slice(0, 1000) : p;
}

const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : []; } catch { return []; } };
const save = (l) => { try { localStorage.setItem(KEY, JSON.stringify(l.slice(-20))); } catch {  } };
export const tracked = (kind) => load().filter((j) => !kind || j.kind === kind);
export const track = (job) => { const l = load().filter((j) => j.id !== job.id); l.push({ id: job.id, kind: job.kind, prompt: String(job.prompt || '').slice(0, 200), paid: !!job.paid }); save(l); };
export const untrack = (id) => save(load().filter((j) => j.id !== id));

export async function enqueueGen(kind, prompt, params = {}) {
  if (!KINDS.includes(kind)) throw new Error('Ce type de création n’est pas pris en charge.');
  const d = await rpc('gen_enqueue', { p_kind: kind, p_prompt: String(prompt ?? ''), p_params: params });
  track({ id: d.id, kind, prompt, paid: d.paid });
  if (d.paid) await paidCall('submit', d.id);
  return d;
}
export async function paidCall(action, id) {
  try { return await callFunction('gen-paid', { action, job_id: id }); } catch { return null; }
}
export async function pollGen(id) {
  if (!UUID.test(String(id))) throw new Error('Demande invalide.');
  return rpc('gen_poll', { p_job: id });
}
export async function cancelGen(id) {
  if (!UUID.test(String(id))) throw new Error('Demande invalide.');
  const r = await rpc('gen_cancel', { p_job: id });
  if (tracked().some((j) => j.id === id && j.paid)) await paidCall('cancel', id);
  untrack(id);
  return r;
}
export async function studioInfo(kind, seconds, withImage = false, chars = null) {
  if (!KINDS.includes(kind)) return null;
  if (kind === 'voice') {
    const c = Math.round(Number(chars));
    return rpc('ai_studio_info', { p_kind: 'voice', p_seconds: null, p_with_image: false, p_chars: Number.isFinite(c) && c > 0 ? Math.min(MAX_VOICE_CHARS, c) : null });
  }
  const n = kind === 'image' ? NaN : Number(seconds);
  return rpc('ai_studio_info', { p_kind: kind, p_seconds: Number.isFinite(n) && n > 0 ? n : null, p_with_image: (kind === 'video' || kind === 'image') && !!withImage });
}
export const REF_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const MAX_REF_BYTES = 10 * 1024 * 1024;
export function checkRefFile(f) {
  if (!f) return 'Aucune image choisie.';
  if (!REF_TYPES[f.type]) return 'Format non pris en charge (JPEG, PNG ou WebP).';
  if (!(f.size > 0)) return 'Image vide.';
  if (f.size > MAX_REF_BYTES) return 'Image trop lourde (10 Mo maximum).';
  return null;
}
export async function uploadRef(file, { uid = session()?.uid, upload = uploadFile, newId = () => crypto.randomUUID() } = {}) {
  const bad = checkRefFile(file); if (bad) throw new Error(bad);
  if (!uid) throw new Error('Session expirée : reconnecte-toi.');
  const path = `${uid}/ref/${newId()}.${REF_TYPES[file.type]}`;
  await upload('creations', path, file);
  return path;
}
export const removeRef = async (path, remove = removeFiles) => { try { if (typeof path === 'string' && /\/ref\//.test(path)) await remove('creations', [path]); } catch { /* suppression facultative */ } };
export function buildParams(kind, { seconds, lyrics = '', instrumental = true, format = '16:9', imagePath = '', voiceId = '', speed = 1, emotion = '', language = 'auto' } = {}) {
  if (kind === 'voice') {
    const params = {};
    if (VOICES.some(([v]) => v === voiceId)) params.voice_id = voiceId;
    const sp = Math.round(Number(speed) * 10) / 10; if (Number.isFinite(sp) && sp >= 0.5 && sp <= 2 && sp !== 1) params.speed = sp;
    if (VOICE_EMOTIONS.some(([v]) => v && v === emotion)) params.emotion = emotion;
    if (VOICE_LANGUAGES.some(([v]) => v === language) && language !== 'auto') params.language = language;
    return params;
  }
  const params = { seconds };
  if (kind === 'image') return { aspect_ratio: IMAGE_FORMATS.includes(format) ? format : '1:1', ...(typeof imagePath === 'string' && imagePath.length > 0 ? { image_path: imagePath } : {}) };
  if (kind === 'music') {
    const t = String(lyrics ?? '').trim();
    if (!instrumental && t) params.lyrics = t.slice(0, 1000); else params.instrumental = true;
  } else if (kind === 'video') {
    const withImage = typeof imagePath === 'string' && imagePath.length > 0;
    if (['16:9', '9:16', '1:1'].includes(format) || (withImage && format === 'auto')) params.aspect_ratio = format;
    if (withImage) params.image_path = imagePath;
  }
  return params;
}
export const queueInfo = async () => rpc('gen_queue_info', {});

export function describe(job) {
  if (!job) return { text: 'Demande introuvable.', pct: 0, final: true };
  const pct = Math.max(0, Math.min(100, Number(job.progress) || 0));
  switch (job.status) {
    case 'queued': {
      if (job.backend === 'paid') return { text: 'Préparation de ta création… Tu peux fermer l’application : le résultat sera dans Fichiers.', pct: 0, final: false };
      return { text: `En file d’attente${job.position ? ` (n° ${job.position})` : ''}. Tu peux fermer l’application : le résultat sera dans Fichiers.`, pct: 0, final: false };
    }
    case 'running':
      if (job.backend === 'paid') return { text: 'Génération rapide en cours… compte quelques minutes.', pct: null, final: false };
      return { text: `Génération en cours… ${pct} %`, pct, final: false };
    case 'done': return { text: 'Terminée.', pct: 100, final: true };
    case 'cancelled': return { text: 'Demande annulée.', pct, final: true };
    case 'expired': return { text: job.detail || 'Cette demande a expiré. Tu peux la relancer.', pct, final: true };
    case 'failed': return { text: job.detail || 'La génération a échoué. Réessaie.', pct, final: true };
    case 'offline': return { text: 'Connexion perdue : nouvelle tentative…', pct: 0, final: false };
    default: return { text: 'Statut inconnu.', pct, final: false };
  }
}
export function availability(info, kind) {
  if (!info) return 'Disponibilité inconnue.';
  if (!info.paid_active) return 'Le service de génération est momentanément indisponible.';
  return 'Génération disponible avec crédits : le coût est vérifié avant le lancement.';
}

const defaultSleep = (ms, signal) => new Promise((res) => {
  const t = setTimeout(res, ms);
  if (signal) signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true });
});
export async function watchGen(id, { onUpdate = () => {}, signal, sleep = defaultSleep, now = Date.now, paid = paidCall } = {}) {
  const t0 = now(); let offlineDelay = 3000; let lastSubmit = -Infinity; let lastCheck = -Infinity;
  for (;;) {
    if (signal?.aborted) return { aborted: true };
    let job; let offline = false;
    try { job = await pollGen(id); offlineDelay = 3000; }
    catch (e) { if (e instanceof TypeError) offline = true; else throw e; }
    if (offline) { onUpdate({ status: 'offline' }); offlineDelay = Math.min(offlineDelay * 2, 30000); await sleep(offlineDelay, signal); continue; }
    if (!job) { untrack(id); throw new Error('Demande introuvable.'); }
    if (TERMINAL.has(job.status)) {
      untrack(id);
      if (job.status === 'done' && job.result_path) {
        try { job = { ...job, url: await signedUrl('creations', job.result_path) }; }
        catch (e) { if (e instanceof TypeError) { onUpdate({ ...job, resultUnreachable: true }); return job; } throw e; }
      }
      onUpdate(job); return job;
    }
    onUpdate(job);
    if (job.backend === 'paid') {
      if (job.status === 'queued' && !(job.attempts > 0) && now() - lastSubmit >= 20000) { lastSubmit = now(); await paid('submit', id); }
      else if (job.status === 'running' && now() - lastCheck >= 10000) { lastCheck = now(); await paid('check', id); }
    }
    const waited = now() - t0;
    await sleep(waited < 120000 ? 3000 : waited < 600000 ? 8000 : 15000, signal);
  }
}
