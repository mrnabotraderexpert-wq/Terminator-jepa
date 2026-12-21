import { HttpError, readJson, json } from '../lib/http.js';
import { assertFree } from '../lib/services.js';
import { assertQuota, record } from '../lib/limits.js';
import { claimImage, releaseImage } from '../lib/bonus.js';
import { b64ToBytes, sniff, storeAndSign } from '../lib/storage.js';

const PROVIDER = 'workers-ai';

function needAI(env, service) {
  if (!env.AI) throw new HttpError(503, 'service_unavailable', 'Cette fonctionnalité est momentanément indisponible.');
  if (!assertFree(env, service)) throw new HttpError(403, 'service_blocked', 'Cette fonctionnalité est momentanément indisponible.');
}

async function runAI(env, model, input) {
  try {
    return await Promise.race([
      env.AI.run(model, input),
      new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), 45_000)),
    ]);
  } catch (e) {
    const msg = String(e?.message || '');
    if (e?.name === 'TimeoutError') throw new HttpError(504, 'timeout', 'Veuillez réessayer dans quelques instants.');
    if (/neuron|quota|limit|exceed|10000|capacity/i.test(msg)) throw new HttpError(429, 'free_quota_exhausted', 'Cette fonctionnalité est momentanément indisponible.');
    throw new HttpError(503, 'service_unavailable_ai', 'Service temporairement indisponible.');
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
  const admin = String(env.ADMIN_USER_IDS || '').split(',').map((x) => x.trim()).includes(user.id);
  const claim = admin ? null : await claimImage(env, user.id);
  let file;
  try {
    const out = await runAI(env, model, { prompt, steps });
    file = await storeAndSign(env, user, b64ToBytes(out?.image), ['image/jpeg', 'image/png', 'image/webp']);
  } catch (e) {
    if (claim) await releaseImage(env, claim); // un échec ne consomme pas le bonus
    throw e;
  }
  const recorded = await record(env, [
    ['api_usage', { user_id: user.id, provider: PROVIDER, model, ok: true }],
    ['generations', { id: file.id, user_id: user.id, kind: 'image', prompt, model, status: 'done', storage_path: file.path }],
  ]);
  return json({ generation_id: file.id, kind: 'image', path: file.path, mime: file.mime, url: file.url, model, usage_recorded: recorded });
}

export async function visionCore(env, user, question, image) {
  needAI(env, 'workers-ai-vision');
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(typeof image === 'string' ? image : '');
  if (!m) throw new HttpError(400, 'invalid_input', 'image doit être une data URL base64 png, jpeg ou webp.');
  const bytes = b64ToBytes(m[2]);
  if (bytes.length > 3_000_000) throw new HttpError(413, 'payload_too_large', 'Image trop volumineuse (3 Mo max).');
  const real = sniff(bytes);
  if (!real || real.mime !== m[1]) throw new HttpError(400, 'invalid_input', 'Le contenu ne correspond pas au type d’image annoncé.');
  await assertQuota(env, user, PROVIDER);
  const model = env.AI_VISION_MODEL;
  const out = await runAI(env, model, { messages: [{ role: 'user', content: [{ type: 'text', text: question }, { type: 'image_url', image_url: { url: image } }] }], max_tokens: 512 });
  const answer = String(out?.response ?? out?.description ?? '').trim();
  if (!answer) throw new HttpError(502, 'unprocessable_result', 'Votre demande n’a pas pu être traitée.');
  const recorded = await record(env, [['api_usage', { user_id: user.id, provider: PROVIDER, model, ok: true }]]);
  return { answer, model, recorded };
}

export async function vision(request, env, user) {
  needAI(env, 'workers-ai-vision');
  const b = await readJson(request, 4_500_000);
  const question = b.question === undefined ? 'Décris cette image en français.' : text(b.question, 500, 'question');
  const { answer, model, recorded } = await visionCore(env, user, question, b.image);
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

const LANGS = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar', 'zh', 'ja', 'ru', 'sw', 'ha', 'wo', 'ff', 'bm'];

export async function translate(request, env, user) {
  needAI(env, 'workers-ai-translate');
  const b = await readJson(request, 6_000);
  const t = text(b.text, 2000, 'text');
  const target = b.target;
  if (!LANGS.includes(target)) throw new HttpError(400, 'invalid_input', `Langue cible non prise en charge (${LANGS.join(', ')}).`);
  const source = b.source === undefined ? 'fr' : b.source;
  if (!LANGS.includes(source)) throw new HttpError(400, 'invalid_input', 'Langue source non prise en charge.');
  await assertQuota(env, user, PROVIDER);
  const model = env.AI_TRANSLATE_MODEL;
  const out = await runAI(env, model, { text: t, source_lang: source, target_lang: target });
  const translated = String(out?.translated_text ?? '').trim();
  if (!translated) throw new HttpError(502, 'unprocessable_result', 'Votre demande n’a pas pu être traitée.');
  const recorded = await record(env, [['api_usage', { user_id: user.id, provider: PROVIDER, model, ok: true }]]);
  return json({ translation: translated, source, target, usage_recorded: recorded });
}

export async function stt(request, env, user) {
  needAI(env, 'workers-ai-stt');
  const b = await readJson(request, 4_000_000);
  const m = /^data:(audio\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(typeof b.audio === 'string' ? b.audio : '');
  if (!m) throw new HttpError(400, 'invalid_input', 'audio doit être une data URL base64 (mp3, wav, ogg, webm, m4a, flac).');
  const bytes = b64ToBytes(m[2]);
  if (bytes.length > 2_500_000) throw new HttpError(413, 'payload_too_large', 'Fichier audio trop volumineux (2,5 Mo max).');
  const real = sniff(bytes);
  if (!real || !real.mime.startsWith('audio/')) throw new HttpError(400, 'invalid_input', 'Le contenu n’est pas un fichier audio pris en charge.');
  await assertQuota(env, user, PROVIDER);
  const model = env.AI_STT_MODEL;
  const out = await runAI(env, model, { audio: Array.from(bytes) });
  const transcript = String(out?.text ?? '').trim();
  if (!transcript) throw new HttpError(422, 'no_speech', 'Aucune parole détectée dans cet enregistrement.');
  const recorded = await record(env, [['api_usage', { user_id: user.id, provider: PROVIDER, model, ok: true }]]);
  return json({ text: transcript, usage_recorded: recorded });
}
