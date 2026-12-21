import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler, buildInput, cleanLyrics, pickMediaUrl, extFor, isFalQueueUrl, safeEqual, MODELS, modelFor, refImagePath, VIDEO_FROM_IMAGE, IMAGE_FROM_IMAGE } from '../../supabase/functions/gen-paid/core.ts';

const JOB = '23463732-240f-4402-bb4e-1a10acaa861e';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const SECRET = 'sekret123';
const REF = { request_id: 'r1', status_url: 'https://queue.fal.run/fal-ai/wan/requests/r1/status', response_url: 'https://queue.fal.run/fal-ai/wan/requests/r1', cancel_url: 'https://queue.fal.run/fal-ai/wan/requests/r1/cancel' };

function world({ job = {}, reserve = { ok: true, kind: 'video', prompt: 'un chameau', params: {}, worker_id: 'W' }, fal = {}, key = 'FALKEY' } = {}) {
  const w = { rpcs: [], uploads: [], fetches: [], job: { id: JOB, user_id: USER, kind: 'video', status: 'running', backend: 'paid', worker_id: 'W', provider_ref: REF, attempts: 1, prompt: 'x', params: {}, ...job } };
  const table = (name) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: name === 'gen_jobs' ? w.job : { webhook_secret: SECRET } }) }) }) });
  w.admin = {
    from: table,
    rpc: async (n, a) => { w.rpcs.push([n, a]); if (n === 'gen_paid_reserve') return { data: reserve }; if (n === 'gen_complete') return { data: {}, error: w.completeError ?? null }; return { data: null, error: null }; },
    storage: { from: () => ({ createSignedUrl: async (p) => w.signError ? { data: null, error: { message: 'x' } } : { data: { signedUrl: `https://p.supabase.co/storage/v1/object/sign/creations/${p}?token=T` }, error: null }, upload: async (p, b, o) => { w.uploads.push({ p, n: b.byteLength, o }); return { error: w.uploadError ?? null }; } }) },
    auth: { getUser: async (t) => ({ data: { user: t === 'UT' ? { id: USER } : t === 'OT' ? { id: OTHER } : null } }) },
  };
  const f = { status: { status: 'COMPLETED' }, result: { video: { url: 'https://v3.fal.media/f.mp4' } }, submitStatus: 200, media: new Uint8Array([1, 2, 3]), mediaType: 'video/mp4', ...fal };
  w.fetch = async (url, init = {}) => {
    w.fetches.push({ url: String(url), init });
    const u = String(url);
    if (u.startsWith('https://queue.fal.run/fal-ai/') && init.method === 'POST') return new Response(JSON.stringify(f.submitStatus === 200 ? { request_id: 'r1', status_url: REF.status_url, response_url: REF.response_url, cancel_url: REF.cancel_url } : { detail: 'x' }), { status: f.submitStatus });
    if (u.endsWith('/status')) return new Response(JSON.stringify(f.status), { status: 200 });
    if (u === REF.response_url) return new Response(JSON.stringify(f.result), { status: f.resultStatus ?? 200 });
    if (u === REF.cancel_url) return new Response('{}', { status: 200 });
    if (u.startsWith('https://v3.fal.media/')) return new Response(f.media, { status: 200, headers: { 'content-type': f.mediaType } });
    return new Response('{}', { status: 404 });
  };
  w.handle = makeHandler({ admin: w.admin, env: (k) => ({ FAL_KEY: key, SUPABASE_URL: 'https://p.supabase.co' })[k], fetch: w.fetch });
  w.call = (body, token = 'UT') => w.handle(new Request('https://p.supabase.co/functions/v1/gen-paid', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
  w.hook = (secret = SECRET, job = JOB) => w.handle(new Request(`https://p.supabase.co/functions/v1/gen-paid?hook=${secret}&job=${job}`, { method: 'POST', body: '{"status":"OK","payload":{"video":{"url":"https://evil.example/x.mp4"}}}' }));
  return w;
}
const names = (w) => w.rpcs.map((r) => r[0]);

test('entrées des modèles : bornées, sans rien copier de dangereux depuis le client', () => {
  const v = buildInput('video', 'p', { aspect_ratio: '9:16', num_frames: 9999, resolution: '4k' });
  assert.equal(v.aspect_ratio, '9:16'); assert.equal(v.num_frames, 121); assert.equal(v.resolution, '720p'); assert.equal(v.enable_safety_checker, true);
  assert.equal(buildInput('video', 'p', { aspect_ratio: 'x' }).aspect_ratio, '16:9');
  assert.equal(buildInput('music', 'lofi', { seconds: 30 }).duration, 30);
  assert.equal(buildInput('music', 'lofi', { seconds: 225 }).duration, 225);
  assert.equal(buildInput('music', 'lofi', { seconds: 100000 }).duration, 225);
  assert.equal(buildInput('music', 'lofi', { seconds: -4 }).duration, 5);
  assert.equal(buildInput('video', 'a', {}).num_frames, 121);
  assert.equal(buildInput('video', 'a', { seconds: 3 }).num_frames, 73);
  assert.equal(buildInput('video', 'a', { seconds: 99 }).num_frames, 145);
  assert.equal(buildInput('video', 'a', { seconds: 0 }).num_frames, 49);
  assert.equal(buildInput('music', 'lofi', {}).duration, 20);
  assert.equal(buildInput('music', 'lofi', {}).lyrics, '[inst]');
});

test('utilitaires : adresse du média, extension, adresses fal, comparaison de secret', () => {
  assert.equal(pickMediaUrl('video', { video: { url: 'https://a/b.mp4' } }), 'https://a/b.mp4');
  assert.equal(pickMediaUrl('video', { video: { url: 'http://a/b.mp4' } }), null);
  assert.equal(pickMediaUrl('music', { video: { url: 'https://a/b.mp4' } }), null);
  assert.equal(extFor('video', 'https://a/x.webm', null), 'webm'); assert.equal(extFor('video', 'https://a/x', 'video/mp4'), 'mp4');
  assert.equal(extFor('music', 'https://a/x.wav', null), 'wav'); assert.equal(extFor('music', 'https://a/x', 'audio/mpeg'), 'mp3');
  assert.equal(isFalQueueUrl('https://queue.fal.run/a/requests/1'), true);
  for (const u of ['http://queue.fal.run/a', 'https://queue.fal.run.evil.com/a', 'https://evil.com/queue.fal.run', 'pas une url']) assert.equal(isFalQueueUrl(u), false);
  assert.equal(safeEqual('abc', 'abc'), true); assert.equal(safeEqual('abc', 'abd'), false); assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(MODELS.video, 'fal-ai/wan/v2.2-5b/text-to-video');
});

test('submit : réservation, envoi à fal avec clé et webhook, référence enregistrée', async () => {
  const w = world({ job: { status: 'queued', provider_ref: null } });
  const r = await (await w.call({ action: 'submit', job_id: JOB })).json();
  assert.deepEqual(r, { ok: true });
  const post = w.fetches.find((f) => f.init.method === 'POST');
  assert.match(post.url, /^https:\/\/queue\.fal\.run\/fal-ai\/wan\/v2\.2-5b\/text-to-video\?fal_webhook=/);
  assert.equal(post.init.headers.Authorization, 'Key FALKEY');
  assert.equal(decodeURIComponent(post.url.split('fal_webhook=')[1]), `https://p.supabase.co/functions/v1/gen-paid?hook=${SECRET}&job=${JOB}`);
  assert.deepEqual(names(w), ['gen_paid_reserve', 'gen_paid_attach']);
  assert.equal(w.rpcs[0][1].p_user, USER);
  assert.equal(w.rpcs[1][1].p_ref.request_id, 'r1');
});

test('submit : refus de la base (plafond, désactivé) → aucun appel à fal, aucun coût', async () => {
  for (const reason of ['disabled', 'user_cap', 'budget_cap', 'not_available']) {
    const w = world({ reserve: { ok: false, reason } });
    assert.deepEqual(await (await w.call({ action: 'submit', job_id: JOB })).json(), { ok: false, reason });
    assert.equal(w.fetches.length, 0); assert.deepEqual(names(w), ['gen_paid_reserve']);
  }
});

test('submit : fal en panne, clé absente ou réponse invalide → coût annulé (release), jamais de demande bloquée', async () => {
  for (const opt of [{ fal: { submitStatus: 500 } }, { key: '' }]) {
    const w = world(opt);
    assert.deepEqual(await (await w.call({ action: 'submit', job_id: JOB })).json(), { ok: false, reason: 'submit_failed' });
    assert.deepEqual(names(w), ['gen_paid_reserve', 'gen_paid_release']);
  }
});

test('webhook : secret faux ou job invalide refusés ; le contenu reçu n’est JAMAIS utilisé (résultat relu chez fal)', async () => {
  let w = world(); assert.equal((await w.hook('mauvais')).status, 401); assert.equal(w.fetches.length, 0);
  w = world(); assert.equal((await w.hook(SECRET, 'pas-un-uuid')).status, 401);
  w = world();
  const r = await w.hook(); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { state: 'done' });
  assert.ok(!w.fetches.some((f) => f.url.includes('evil.example')), 'URL du corps du webhook ignorée');
  assert.equal(w.uploads[0].p, `${USER}/${JOB}.mp4`); assert.equal(w.uploads[0].o.upsert, true);
  const done = w.rpcs.find((x) => x[0] === 'gen_complete');
  assert.deepEqual(done[1], { p_worker: 'W', p_job: JOB, p_ext: 'mp4', p_provider: 'fal', p_model: MODELS.video });
  const media = w.fetches.find((f) => f.url.startsWith('https://v3.fal.media/'));
  assert.equal(media.init.headers, undefined, 'la clé fal n’est jamais envoyée au serveur de médias');
});

test('webhook rejoué ou déjà conclu : sans effet ; job gratuit ignoré', async () => {
  let w = world({ job: { status: 'done' } }); assert.deepEqual(await (await w.hook()).json(), { state: 'done' }); assert.equal(w.uploads.length, 0);
  w = world({ job: { backend: 'free' } }); assert.deepEqual(await (await w.hook()).json(), { state: 'not_paid' }); assert.equal(w.fetches.length, 0);
  w = world(); w.completeError = { message: 'job_not_running' };
  assert.equal((await w.hook()).status, 200);
});

test('conclusion : en cours, échec fal, média absent ou énorme, panne passagère', async () => {
  let w = world({ fal: { status: { status: 'IN_PROGRESS' } } }); assert.deepEqual(await (await w.hook()).json(), { state: 'running' }); assert.equal(w.uploads.length, 0);
  w = world({ fal: { status: { status: 'COMPLETED', error: 'boom' } } }); assert.deepEqual(await (await w.hook()).json(), { state: 'failed' }); assert.ok(names(w).includes('gen_paid_fail'));
  w = world({ fal: { result: { video: {} } } }); assert.deepEqual(await (await w.hook()).json(), { state: 'failed' });
  w = world({ fal: { resultStatus: 503 } }); assert.deepEqual(await (await w.hook()).json(), { state: 'pending' }); assert.ok(!names(w).includes('gen_paid_fail'));
  w = world(); w.uploadError = { message: 'x' }; assert.equal((await w.hook()).status, 500); assert.ok(!names(w).includes('gen_complete'));
  w = world({ fal: { media: new Uint8Array(0) } }); assert.deepEqual(await (await w.hook()).json(), { state: 'failed' });
});

test('musique : fichier audio rangé avec la bonne extension', async () => {
  const w = world({ job: { kind: 'music' }, fal: { result: { audio: { url: 'https://v3.fal.media/a.wav' } }, mediaType: 'audio/wav' } });
  assert.deepEqual(await (await w.hook()).json(), { state: 'done' });
  assert.equal(w.uploads[0].p, `${USER}/${JOB}.wav`);
  assert.equal(w.rpcs.find((x) => x[0] === 'gen_complete')[1].p_model, MODELS.music);
});

test('actions utilisateur : jeton, propriétaire, action inconnue ; check relit chez fal ; cancel côté fal', async () => {
  let w = world(); assert.equal((await w.call({ action: 'check', job_id: JOB }, 'faux')).status, 401);
  assert.equal((await w.handle(new Request('https://x/', { method: 'POST', body: '{}' }))).status, 401);
  assert.equal((await w.call({ action: 'check', job_id: JOB }, 'OT')).status, 404);
  assert.equal((await w.call({ action: 'check', job_id: 'nope' })).status, 400);
  assert.equal((await w.call({ action: 'zzz', job_id: JOB })).status, 400);
  assert.equal((await w.handle(new Request('https://x/', { method: 'GET' }))).status, 405);
  w = world(); assert.deepEqual(await (await w.call({ action: 'check', job_id: JOB })).json(), { state: 'done' });
  w = world({ job: { status: 'cancelled' } }); await w.call({ action: 'cancel', job_id: JOB });
  assert.ok(w.fetches.some((f) => f.url === REF.cancel_url && f.init.method === 'PUT'));
  w = world({ job: { status: 'running' } }); await w.call({ action: 'cancel', job_id: JOB });
  assert.ok(!w.fetches.some((f) => f.init.method === 'PUT'), 'pas d’annulation chez fal si la base n’a pas annulé');
});

test('musique : paroles transmises, instrumental par défaut, entrées nettoyées', () => {
  assert.equal(buildInput('music', 'pop', {}).lyrics, '[inst]');
  assert.equal(buildInput('music', 'pop', { instrumental: true, lyrics: 'ignorées' }).lyrics, '[inst]');
  assert.equal(buildInput('music', 'pop', { lyrics: '[Verse]\nBonjour le monde' }).lyrics, '[Verse]\nBonjour le monde');
  assert.equal(cleanLyrics({ lyrics: '   ' }), '[inst]');
  assert.equal(cleanLyrics({ lyrics: 12345 }), '[inst]');
  assert.equal(cleanLyrics({ lyrics: 'a\u0000b\u0007c' }), 'abc');
  assert.equal(cleanLyrics({ lyrics: 'x'.repeat(5000) }).length, 1000);
});

const IMG = `${USER}/ref/33333333-3333-4333-8333-333333333333.jpg`;

test('image de départ : modèle choisi, chemin vérifié, entrée image vers vidéo', () => {
  assert.equal(VIDEO_FROM_IMAGE, 'fal-ai/wan/v2.2-5b/image-to-video');
  assert.equal(modelFor('video', {}), MODELS.video);
  assert.equal(modelFor('video', { image_path: IMG }), VIDEO_FROM_IMAGE);
  assert.equal(modelFor('music', { image_path: IMG }), MODELS.music);
  assert.equal(refImagePath(USER, { image_path: IMG }), IMG);
  for (const bad of [`${OTHER}/ref/33333333-3333-4333-8333-333333333333.jpg`, `${USER}/ref/../x.jpg`, `${USER}/ref/33333333-3333-4333-8333-333333333333.gif`, `${USER}/autre/33333333-3333-4333-8333-333333333333.jpg`, 42, null]) assert.equal(refImagePath(USER, { image_path: bad }), null);
  const v = buildInput('video', 'p', { aspect_ratio: 'auto', seconds: 4 }, 'https://x/i.jpg');
  assert.equal(v.image_url, 'https://x/i.jpg'); assert.equal(v.aspect_ratio, 'auto'); assert.equal(v.num_frames, 97);
  assert.equal(buildInput('video', 'p', {}, 'https://x/i.jpg').aspect_ratio, 'auto');
  assert.equal(buildInput('video', 'p', { aspect_ratio: 'auto' }).aspect_ratio, '16:9');
  assert.ok(!('image_url' in buildInput('video', 'p', {})));
});

test('submit avec image : lien signé transmis à fal, modèle image vers vidéo', async () => {
  const w = world({ job: { status: 'queued', provider_ref: null, params: { image_path: IMG } }, reserve: { ok: true, kind: 'video', prompt: 'un chameau', params: { seconds: 4, aspect_ratio: '9:16', image_path: IMG }, worker_id: 'W' } });
  assert.deepEqual(await (await w.call({ action: 'submit', job_id: JOB })).json(), { ok: true });
  const post = w.fetches.find((f) => f.init.method === 'POST');
  assert.match(post.url, /^https:\/\/queue\.fal\.run\/fal-ai\/wan\/v2\.2-5b\/image-to-video\?fal_webhook=/);
  const body = JSON.parse(post.init.body);
  assert.equal(body.image_url, `https://p.supabase.co/storage/v1/object/sign/creations/${IMG}?token=T`); assert.equal(body.aspect_ratio, '9:16'); assert.equal(body.num_frames, 97);
  assert.equal(w.rpcs.find((r) => r[0] === 'gen_paid_attach')[1].p_ref.model, VIDEO_FROM_IMAGE);
});

test('submit avec image : image d’un autre compte ou illisible refusée, tâche libérée', async () => {
  for (const [path, signError] of [[`${OTHER}/ref/33333333-3333-4333-8333-333333333333.jpg`, false], [IMG, true]]) {
    const w = world({ job: { status: 'queued', provider_ref: null }, reserve: { ok: true, kind: 'video', prompt: 'x', params: { seconds: 4, image_path: path }, worker_id: 'W' } });
    w.signError = signError;
    assert.deepEqual(await (await w.call({ action: 'submit', job_id: JOB })).json(), { ok: false, reason: 'submit_failed' });
    assert.ok(!w.fetches.some((f) => f.init.method === 'POST'));
    assert.deepEqual(names(w), ['gen_paid_reserve', 'gen_paid_release']);
  }
});

test('fin de génération avec image : le modèle enregistré est image vers vidéo', async () => {
  const w = world({ job: { params: { image_path: IMG } } });
  assert.deepEqual(await (await w.call({ action: 'check', job_id: JOB })).json(), { state: 'done' });
  assert.equal(w.rpcs.find((r) => r[0] === 'gen_complete')[1].p_model, VIDEO_FROM_IMAGE);
});

test('image : entrée bornée (1 image, formats ≤ 1 mégapixel), URL et extension de sortie', () => {
  assert.equal(MODELS.image, 'fal-ai/flux/schnell');
  const i = buildInput('image', 'un lion', { aspect_ratio: '9:16', num_images: 50, image_size: 'landscape_16_9' });
  assert.deepEqual(i, { prompt: 'un lion', image_size: 'portrait_16_9', num_inference_steps: 4, num_images: 1, output_format: 'jpeg', enable_safety_checker: true });
  assert.equal(buildInput('image', 'x', { aspect_ratio: 'bidon' }).image_size, 'square_hd');
  assert.equal(buildInput('image', 'x', {}).image_size, 'square_hd');
  assert.equal(pickMediaUrl('image', { images: [{ url: 'https://v3.fal.media/a.jpg' }] }), 'https://v3.fal.media/a.jpg');
  assert.equal(pickMediaUrl('image', { images: [{ url: 'http://v3.fal.media/a.jpg' }] }), null);
  assert.equal(pickMediaUrl('image', { video: { url: 'https://a/b.mp4' } }), null);
  assert.equal(extFor('image', 'https://a/x.png', null), 'png'); assert.equal(extFor('image', 'https://a/x', 'image/webp'), 'webp'); assert.equal(extFor('image', 'https://a/x', null), 'jpg');
});

test('image : fin de génération enregistre le fichier image et le modèle FLUX', async () => {
  const w = world({ job: { kind: 'image', params: { aspect_ratio: '1:1' } }, fal: { result: { images: [{ url: 'https://v3.fal.media/f.png' }] }, mediaType: 'image/png' } });
  assert.deepEqual(await (await w.call({ action: 'check', job_id: JOB })).json(), { state: 'done' });
  const c = w.rpcs.find((r) => r[0] === 'gen_complete')[1];
  assert.equal(c.p_ext, 'png'); assert.equal(c.p_model, MODELS.image);
  assert.equal(w.uploads[0].o.contentType, 'image/png');
});

test('image de référence : modèle Kontext, entrée bornée, format fixé à 1 mégapixel', () => {
  assert.equal(IMAGE_FROM_IMAGE, 'fal-ai/flux-kontext/dev');
  assert.equal(modelFor('image', {}), MODELS.image);
  assert.equal(modelFor('image', { image_path: IMG }), IMAGE_FROM_IMAGE);
  assert.equal(modelFor('music', { image_path: IMG }), MODELS.music);
  const u = 'https://p.supabase.co/storage/v1/object/sign/creations/x.jpg?token=T';
  assert.deepEqual(buildInput('image', 'en aquarelle', { aspect_ratio: '16:9', num_images: 9, image_url: 'https://evil/x' }, u),
    { prompt: 'en aquarelle', image_url: u, resolution_mode: '16:9', num_inference_steps: 28, guidance_scale: 2.5, num_images: 1, output_format: 'jpeg', enable_safety_checker: true });
  assert.equal(buildInput('image', 'x', { aspect_ratio: 'auto' }, u).resolution_mode, '1:1');
  assert.equal(buildInput('image', 'x', { aspect_ratio: 'match_input' }, u).resolution_mode, '1:1');
});

test('image de référence : lien signé transmis à fal, modèle Kontext, fin enregistrée avec ce modèle', async () => {
  const w = world({ job: { status: 'queued', provider_ref: null }, reserve: { ok: true, kind: 'image', prompt: 'en aquarelle', params: { aspect_ratio: '1:1', image_path: IMG }, worker_id: 'W' } });
  assert.deepEqual(await (await w.call({ action: 'submit', job_id: JOB })).json(), { ok: true });
  const post = w.fetches.find((f) => f.init.method === 'POST');
  assert.ok(post.url.startsWith('https://queue.fal.run/fal-ai/flux-kontext/dev?'));
  const body = JSON.parse(post.init.body);
  assert.ok(body.image_url.includes('/sign/creations/') && body.resolution_mode === '1:1');
  const w2 = world({ job: { kind: 'image', params: { image_path: IMG } }, fal: { result: { images: [{ url: 'https://v3.fal.media/f.jpg' }] }, mediaType: 'image/jpeg' } });
  assert.deepEqual(await (await w2.call({ action: 'check', job_id: JOB })).json(), { state: 'done' });
  assert.equal(w2.rpcs.find((r) => r[0] === 'gen_complete')[1].p_model, IMAGE_FROM_IMAGE);
});

test('voix : entrée bornée, voix/émotion/langue hors liste ignorées, texte limité à 5 000 caractères', () => {
  const b = buildInput('voice', 'Bonjour à tous', { voice_id: 'Calm_Woman', speed: 1.3, emotion: 'happy', language: 'French' });
  assert.deepEqual(b, { text: 'Bonjour à tous', voice_setting: { voice_id: 'Calm_Woman', speed: 1.3, emotion: 'happy' }, language_boost: 'French', output_format: 'url', enable_safety_checker: true });
  const d = buildInput('voice', 'x', { voice_id: 'Hacker', speed: 99, emotion: 'furieux', language: 'Bambara' });
  assert.deepEqual(d.voice_setting, { voice_id: 'Wise_Woman', speed: 2 }); assert.equal(d.language_boost, 'auto');
  assert.equal(buildInput('voice', 'x', { speed: 0 }).voice_setting.speed, 0.5);
  assert.equal(buildInput('voice', 'x', {}).voice_setting.speed, 1);
  assert.equal(buildInput('voice', 'a'.repeat(6000), {}).text.length, 5000);
  assert.ok(!('emotion' in buildInput('voice', 'x', {}).voice_setting));
});

test('voix : modèle MiniMax Speech-02 HD, audio récupéré, fin enregistrée avec ce modèle', async () => {
  assert.equal(MODELS.voice, 'fal-ai/minimax/speech-02-hd'); assert.equal(modelFor('voice', {}), MODELS.voice);
  assert.equal(pickMediaUrl('voice', { audio: { url: 'https://v3.fal.media/s.mp3' }, duration_ms: 1200 }), 'https://v3.fal.media/s.mp3');
  assert.equal(pickMediaUrl('voice', { audio: { url: 'http://x/s.mp3' } }), null);
  assert.equal(extFor('voice', 'https://v3.fal.media/s.mp3', 'audio/mpeg'), 'mp3');
  const w = world({ job: { status: 'queued', provider_ref: null, kind: 'voice' }, reserve: { ok: true, kind: 'voice', prompt: 'Bonjour', params: { voice_id: 'Deep_Voice_Man', chars: 7 }, worker_id: 'W' } });
  assert.deepEqual(await (await w.call({ action: 'submit', job_id: JOB })).json(), { ok: true });
  const post = w.fetches.find((f) => f.init.method === 'POST');
  assert.ok(post.url.startsWith('https://queue.fal.run/fal-ai/minimax/speech-02-hd?fal_webhook='));
  const body = JSON.parse(post.init.body);
  assert.equal(body.text, 'Bonjour'); assert.equal(body.voice_setting.voice_id, 'Deep_Voice_Man'); assert.equal(body.output_format, 'url');
  const w2 = world({ job: { kind: 'voice' }, fal: { result: { audio: { url: 'https://v3.fal.media/s.mp3' }, duration_ms: 900 }, mediaType: 'audio/mpeg' } });
  assert.deepEqual(await (await w2.call({ action: 'check', job_id: JOB })).json(), { state: 'done' });
  const c = w2.rpcs.find((r) => r[0] === 'gen_complete')[1];
  assert.equal(c.p_ext, 'mp3'); assert.equal(c.p_model, MODELS.voice);
  assert.equal(w2.uploads[0].p, `${USER}/${JOB}.mp3`);
});
