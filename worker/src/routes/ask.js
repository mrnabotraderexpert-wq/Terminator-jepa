import { HttpError, readJson, json } from '../lib/http.js';
import { assertFree } from '../lib/services.js';
import { b64ToBytes, sniff } from '../lib/storage.js';
import { visionCore } from './ai.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMG = { 'image/png': 'image/png', 'image/jpeg': 'image/jpeg', 'image/webp': 'image/webp' };
const LIMITS = { image: 3_000_000, pdf: 5_000_000 };
const DEFAULT_Q = { image: 'Décris cette image en français.', pdf: 'Résume ce document en français, avec les points importants.' };
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export async function ask(request, env, user) {
  const b = await readJson(request, 7_500_000);
  const task = b.task;
  if (task !== 'image' && task !== 'pdf') throw new HttpError(400, 'invalid_input', 'task doit être image ou pdf.');
  const question = b.question === undefined || b.question === '' ? DEFAULT_Q[task] : b.question;
  if (typeof question !== 'string' || !question.trim() || question.length > 1500) throw new HttpError(400, 'invalid_input', 'question vide ou trop longue (1500 max).');
  if (typeof b.data !== 'string' || b.data.length > Math.ceil(LIMITS[task] * 4 / 3) + 8 || !B64.test(b.data)) throw new HttpError(400, 'invalid_input', 'fichier invalide ou trop volumineux.');
  const bytes = b64ToBytes(b.data);
  if (bytes.length > LIMITS[task]) throw new HttpError(413, 'payload_too_large', 'Fichier trop volumineux.');
  let mime;
  if (task === 'pdf') {
    if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') throw new HttpError(400, 'invalid_input', 'Le contenu n’est pas un PDF.');
    mime = 'application/pdf';
  } else {
    const real = sniff(bytes);
    if (!real || !IMG[real.mime] || IMG[b.mime] !== real.mime) throw new HttpError(400, 'invalid_input', 'Le contenu ne correspond pas au type d’image annoncé.');
    mime = real.mime;
  }
  if (b.conversation_id !== undefined && (typeof b.conversation_id !== 'string' || !UUID.test(b.conversation_id))) throw new HttpError(400, 'invalid_input', 'conversation_id invalide.');
  const body = { kind: task, mime, data: b.data, question: question.trim(), ...(b.conversation_id ? { conversation_id: b.conversation_id } : {}) };

  let failure = null;
  if (assertFree(env, 'gemini')) {
    try {
      const up = await fetch(`${env.SUPABASE_URL}/functions/v1/gemini-multimodal`, {
        method: 'POST', signal: AbortSignal.timeout(55_000),
        headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await up.json().catch(() => null);
      if (up.ok && d && typeof d.reply === 'string' && d.reply) return json({ reply: d.reply, conversation_id: d.conversation_id });
      failure = up.status === 401 ? 401 : up.status === 400 ? 400 : up.status === 429 ? 429 : 502;
      if (failure === 401) throw new HttpError(401, 'unauthenticated', 'Veuillez vous reconnecter.');
      if (failure === 400) throw new HttpError(400, 'invalid_input', 'Votre demande n’a pas pu être traitée.');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      failure = 504;
    }
  } else failure = 403;

  if (task === 'image' && env.AI) {
    const { answer } = await visionCore(env, user, question.trim(), `data:${mime};base64,${b.data}`);
    return json({ reply: answer, conversation_id: b.conversation_id });
  }
  if (failure === 429) throw new HttpError(429, 'quota_exceeded', 'Limite quotidienne atteinte. Veuillez réessayer plus tard.');
  throw new HttpError(failure === 504 ? 504 : 502, 'upstream_error', 'Une erreur est survenue. Veuillez réessayer.');
}
