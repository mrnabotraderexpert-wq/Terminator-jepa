// Routes IA exécutées sur Workers AI (quota gratuit Cloudflare). Aucun fournisseur payant n'est appelé.
import { HttpError, readJson, json } from '../lib/http.js';
import { assertFree } from '../lib/services.js';
import { assertQuota, record } from '../lib/limits.js';
import { b64ToBytes, sniff, storeAndSign } from '../lib/storage.js';

const PROVIDER = 'workers-ai';

function needAI(env, service) {
  if (!env.AI) throw new HttpError(503, 'service_unavailable', 'Workers AI non configuré sur ce déploiement.');
  if (!assertFree(env, service)) throw new HttpError(403, 'service_blocked', 'Service bloqué par le mode strictement gratuit.');
}

async function runAI(env, model, input) {
  try {
    return await Promise.race([
      env.AI.run(model, input),
      new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), 45_000)),
    ]);
  } catch (e) {
    const msg = String(e?.message || '');
    if (e?.name === 'TimeoutError') throw new HttpError(504, 'provider_timeout', 'Le modèle a mis trop de temps à répondre.');
    if (/neuron|quota|limit|exceed|10000|capacity/i.test(msg)) throw new HttpError(429, 'free_quota_exhausted', 'Quota gratuit Workers AI épuisé pour aujourd’hui (remise à zéro à 00:00 UTC). Aucune facturation.');
    throw new HttpError(503, 'provider_unavailable', 'Le modèle est indisponible pour le moment.');
  }
}

const text = (v, max, name) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new HttpError(400, 'invalid_input', `${name} vide ou trop long (${max} max).`);
  return v.trim();
};

export async function image(request, env, user) {
  needAI(env, 'workers-ai-image');
  const b = await readJson(request, 4_000);
  const prompt = text(b.prompt, 1000, 'prompt');
  const steps = b.steps === undefined ? 4 : Number(b.steps);
  if (!Number.isInteger(steps) || steps < 1 || steps > 8) throw new HttpError(400, 'invalid_input', 'steps doit être un entier de 1 à 8.');
  await assertQuota(env, user, PROVIDER);
  const model = env.AI_IMAGE_MODEL;
  const out = await runAI(env, model, { prompt, steps });
  const bytes = b64ToBytes(out?.image);
  const file = await storeAndSign(env, user, bytes, ['image/jpeg', 'image/png', 'image/webp']);
  const recorded = await record(env, [
    ['api_usage', { user_id: user.id, provider: PROVIDER, model, ok: true }],
    ['generations', { id: file.id, user_id: user.id, kind: 'image', prompt, model, status: 'done', storage_path: file.path }],
  ]);
  return json({ generation_id: file.id, kind: 'image', path: file.path, mime: file.mime, url: file.url, model, usage_recorded: recorded });
}

export async function vision(request, env, user) {
  needAI(env, 'workers-ai-vision');
  const b = await readJson(request, 4_500_000);
  const question = b.question === undefined ? 'Décris cette image en français.' : text(b.question, 500, 'question');
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(typeof b.image === 'string' ? b.image : '');
  if (!m) throw new HttpError(400, 'invalid_input', 'image doit être une data URL base64 png, jpeg ou webp.');
  const bytes = b64ToBytes(m[2]);
  if (bytes.length > 3_000_000) throw new HttpError(413, 'payload_too_large', 'Image trop volumineuse (3 Mo max).');
  const real = sniff(bytes);
  if (!real || real.mime !== m[1]) throw new HttpError(400, 'invalid_input', 'Le contenu ne correspond pas au type d’image annoncé.');
  await assertQuota(env, user, PROVIDER);
  const model = env.AI_VISION_MODEL;
  // Format d'entrée « messages + image_url » : NON testé en réel (voir docs/CLOUDFLARE.md).
  const out = await runAI(env, model, { messages: [{ role: 'user', content: [{ type: 'text', text: question }, { type: 'image_url', image_url: { url: b.image } }] }], max_tokens: 512 });
  const answer = String(out?.response ?? out?.description ?? '').trim();
  if (!answer) throw new HttpError(502, 'provider_bad_output', 'Réponse vide du modèle.');
  const recorded = await record(env, [['api_usage', { user_id: user.id, provider: PROVIDER, model, ok: true }]]);
  return json({ answer, model, usage_recorded: recorded });
}

export async function tts(request, env, user) {
  needAI(env, 'workers-ai-tts');
  const b = await readJson(request, 3_000);
  const prompt = text(b.text, 500, 'text');
  const lang = b.lang === undefined ? 'fr' : b.lang;
  if (!['en', 'fr', 'es', 'zh', 'jp', 'kr'].includes(lang)) throw new HttpError(400, 'invalid_input', 'lang invalide (en, fr, es, zh, jp, kr).');
  await assertQuota(env, user, PROVIDER);
  const model = env.AI_TTS_MODEL;
  const out = await runAI(env, model, { prompt, lang });
  const bytes = b64ToBytes(out?.audio);
  const file = await storeAndSign(env, user, bytes, ['audio/mpeg', 'audio/wav']);
  const recorded = await record(env, [
    ['api_usage', { user_id: user.id, provider: PROVIDER, model, ok: true }],
    ['generations', { id: file.id, user_id: user.id, kind: 'voice', prompt, model, status: 'done', storage_path: file.path }],
  ]);
  return json({ generation_id: file.id, kind: 'voice', path: file.path, mime: file.mime, url: file.url, model, usage_recorded: recorded });
}
