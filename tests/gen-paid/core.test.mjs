import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler, buildInput, pickMediaUrl, extFor, isFalQueueUrl, safeEqual, MODELS } from '../../supabase/functions/gen-paid/core.ts';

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
    storage: { from: () => ({ upload: async (p, b, o) => { w.uploads.push({ p, n: b.byteLength, o }); return { error: w.uploadError ?? null }; } }) },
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
