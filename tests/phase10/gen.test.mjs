import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
const ID = '23463732-240f-4402-bb4e-1a10acaa861e';
const calls = []; let script = [];
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url, opts });
  if (url.includes('grant_type=password')) return new Response(JSON.stringify({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, user: { email: 'a@b.c', id: 'u1' } }), { status: 200 });
  if (url.includes('/storage/v1/object/sign/')) return new Response(JSON.stringify({ signedURL: '/object/sign/creations/u1/x.mp4?token=t' }), { status: 200 });
  const next = script.shift();
  if (!next) return new Response('{}', { status: 404 });
  if (next instanceof Error) throw next;
  return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
};
const api = await import('../../ui/api.js');
const gen = await import('../../ui/gen.js');
await api.signIn('a@b.c', 'motdepasse');
const lastRpc = () => calls.filter((c) => c.url.includes('/rest/v1/rpc/')).at(-1);

test('demande : appel RPC avec le jeton utilisateur, suivi mémorisé sur l’appareil', async () => {
  script = [{ body: { id: ID, position: 1, daily_left: 2 } }];
  const d = await gen.enqueueGen('video', 'un chameau au coucher du soleil', { seconds: 6 });
  assert.equal(d.id, ID);
  const c = lastRpc();
  assert.ok(c.url.endsWith('/rpc/gen_enqueue'));
  assert.equal(c.opts.headers.Authorization, 'Bearer AT');
  assert.deepEqual(JSON.parse(c.opts.body), { p_kind: 'video', p_prompt: 'un chameau au coucher du soleil', p_params: { seconds: 6 } });
  assert.equal(gen.tracked('video').length, 1);
  assert.equal(gen.tracked('music').length, 0);
});

test('erreurs de la file : messages publics en français, sans terme technique', async () => {
  for (const [code, re] of [['daily_quota', /quotidienne/], ['too_many_active', /en cours/], ['bad_prompt', /3 et 1000/]]) {
    script = [{ status: 400, body: { message: code } }];
    await assert.rejects(() => gen.enqueueGen('music', 'une mélodie douce'), (e) => re.test(e.message) && e.code === code && !/quota\b|rpc|postgres/i.test(e.message));
  }
  script = [{ status: 500, body: { message: 'relation "gen_jobs" violates something' } }];
  await assert.rejects(() => gen.enqueueGen('music', 'une mélodie douce'), /Une erreur est survenue/);
  await assert.rejects(() => gen.enqueueGen('hologramme', 'x'), /pas pris en charge/);
});

test('annulation : toujours une promesse rejetée, jamais une exception synchrone', async () => {
  let p; assert.doesNotThrow(() => { p = gen.cancelGen('pas-un-uuid'); });
  await assert.rejects(p, /invalide/);
  let q; assert.doesNotThrow(() => { q = gen.pollGen(undefined); });
  await assert.rejects(q, /invalide/);
  script = [{ body: { ok: true } }];
  mem.delete('terminator.genjobs'); gen.track({ id: ID, kind: 'video', prompt: 'x' });
  assert.deepEqual(await gen.cancelGen(ID), { ok: true });
  assert.equal(gen.tracked().length, 0);
});

test('suivi : file → en cours → terminé, lien signé récupéré, suivi retiré', async () => {
  mem.delete('terminator.genjobs'); gen.track({ id: ID, kind: 'video', prompt: 'x' });
  script = [{ body: { id: ID, status: 'queued', position: 2, progress: 0, attempts: 0 } }, { body: { id: ID, status: 'running', progress: 40 } },
    { body: { id: ID, status: 'done', progress: 100, result_path: 'u1/x.mp4', result_mime: 'video/mp4' } }];
  const seen = []; const waits = [];
  const job = await gen.watchGen(ID, { onUpdate: (j) => seen.push(j.status), sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual(seen, ['queued', 'running', 'done']);
  assert.equal(job.status, 'done'); assert.match(job.url, /\/storage\/v1\/object\/sign\/creations\/u1\/x\.mp4\?token=t$/);
  assert.equal(gen.tracked().length, 0); assert.equal(waits.length, 2);
});

test('suivi : coupure réseau tolérée (attente croissante), échec final signalé, annulation par signal', async () => {
  mem.delete('terminator.genjobs'); gen.track({ id: ID, kind: 'music', prompt: 'x' });
  script = [new TypeError('Failed to fetch'), new TypeError('Failed to fetch'), { body: { id: ID, status: 'failed', detail: 'La génération a échoué. Veuillez réessayer.' } }];
  const seen = []; const waits = [];
  const job = await gen.watchGen(ID, { onUpdate: (j) => seen.push(j.status), sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual(seen, ['offline', 'offline', 'failed']); assert.ok(waits[1] > waits[0]); assert.equal(job.status, 'failed'); assert.equal(job.url, undefined);
  const ac = new AbortController(); ac.abort(); script = [];
  assert.deepEqual(await gen.watchGen(ID, { signal: ac.signal }), { aborted: true });
  script = [{ body: null }]; await assert.rejects(() => gen.watchGen(ID, { sleep: async () => {} }), /introuvable/);
});

test('textes : file, progression, expiration, disponibilité des GPU', () => {
  assert.match(gen.describe({ status: 'queued', position: 3, attempts: 0 }).text, /n° 3/);
  assert.match(gen.describe({ status: 'queued', position: 1, attempts: 1 }).text, /file d’attente/);
  assert.equal(gen.describe({ status: 'running', progress: 55 }).pct, 55);
  assert.match(gen.describe({ status: 'expired' }).text, /expiré/);
  assert.equal(gen.describe({ status: 'done' }).final, true); assert.equal(gen.describe({ status: 'running' }).final, false);
  assert.match(gen.availability({ paid_active: true }, 'video'), /avec crédits/);
  assert.match(gen.availability({ paid_active: false }, 'music'), /indisponible/);
  const all = ['queued', 'running', 'done', 'failed', 'expired', 'cancelled', 'offline'].map((s) => gen.describe({ status: s, position: 1, attempts: 0 }).text).join(' ');
  assert.ok(!/kaggle|colab|gpu gratuit|gpu externe|jeton|token/i.test(all));
});

const lastFn = () => calls.filter((c) => c.url.includes('/functions/v1/gen-paid')).at(-1);

test('Génération payante : demande marquée paid → envoi immédiat à gen-paid avec le jeton utilisateur', async () => {
  mem.delete('terminator.genjobs'); calls.length = 0;
  script = [{ body: { id: ID, position: 1, daily_left: 2, paid: true } }, { body: { ok: true } }];
  const d = await gen.enqueueGen('video', 'un chameau', {});
  assert.equal(d.paid, true);
  const c = lastFn();
  assert.ok(c.url.endsWith('/functions/v1/gen-paid')); assert.equal(c.opts.headers.Authorization, 'Bearer AT');
  assert.deepEqual(JSON.parse(c.opts.body), { action: 'submit', job_id: ID });
  assert.equal(gen.tracked()[0].paid, true);
});

test('Génération payante : toute nouvelle demande est routée vers gen-paid ; panne temporaire conservée au suivi', async () => {
  mem.delete('terminator.genjobs'); calls.length = 0;
  script = [{ body: { id: ID, position: 1, daily_left: 2, paid: true } }, { status: 500, body: { error: 'boom' } }];
  const d = await gen.enqueueGen('video', 'un chameau', {});
  assert.equal(d.paid, true); assert.equal(gen.tracked()[0].paid, true);
  assert.ok(lastFn().url.endsWith('/functions/v1/gen-paid'));
});

test('Génération payante : le suivi vérifie le résultat toutes les 10 s et réenvoie une demande restée en file', async () => {
  mem.delete('terminator.genjobs'); gen.track({ id: ID, kind: 'video', prompt: 'x', paid: true });
  let t = 0; const acts = [];
  script = [
    { body: { id: ID, status: 'queued', backend: 'paid', attempts: 0, position: 1 } },
    { body: { id: ID, status: 'running', backend: 'paid', progress: 0 } },
    { body: { id: ID, status: 'running', backend: 'paid', progress: 0 } },
    { body: { id: ID, status: 'running', backend: 'paid', progress: 0 } },
    { body: { id: ID, status: 'running', backend: 'paid', progress: 0 } },
    { body: { id: ID, status: 'running', backend: 'paid', progress: 0 } },
    { body: { id: ID, status: 'done', backend: 'paid', progress: 100, result_path: 'u1/x.mp4', result_mime: 'video/mp4' } },
  ];
  const job = await gen.watchGen(ID, { now: () => t, sleep: async (ms) => { t += ms === 3000 ? 3000 : ms; }, paid: async (a) => { acts.push(a); } });
  assert.equal(job.status, 'done'); assert.deepEqual(acts, ['submit', 'check', 'check']);
});

test('Génération payante : annulation → aussi demandée au service payant ; textes sans coût ni fournisseur', async () => {
  mem.delete('terminator.genjobs'); gen.track({ id: ID, kind: 'video', prompt: 'x', paid: true }); calls.length = 0;
  script = [{ body: { ok: true } }, { body: { ok: true } }];
  await gen.cancelGen(ID);
  assert.deepEqual(JSON.parse(lastFn().opts.body), { action: 'cancel', job_id: ID });
  const run = gen.describe({ status: 'running', backend: 'paid', progress: 0 });
  assert.equal(run.pct, null); assert.match(run.text, /rapide/);
  assert.match(gen.describe({ status: 'queued', backend: 'paid', attempts: 0 }).text, /Préparation/);
  assert.match(gen.availability({ paid_active: true, paid_mode: 'always' }, 'video'), /avec crédits/);
  assert.match(gen.availability({ paid_active: false, paid_mode: null }, 'video'), /indisponible/);
  const all = [run.text, gen.availability({ paid_active: true, paid_mode: 'always' }, 'music')].join(' ');
  assert.ok(!/\bfal\b|\bwan\b|ace-step|dollar|\$|\bcents?\b|prix|€|fcfa|kaggle|colab|gpu gratuit|budget/i.test(all));
});

test('phase 2 : paramètres du formulaire limités à ce que le modèle prend en charge', async () => {
  const g = await import('../../ui/gen.js');
  assert.deepEqual(g.buildParams('music', { seconds: 30 }), { seconds: 30, instrumental: true });
  assert.deepEqual(g.buildParams('music', { seconds: 30, lyrics: '  La la  ', instrumental: false }), { seconds: 30, lyrics: 'La la' });
  assert.deepEqual(g.buildParams('music', { seconds: 30, lyrics: 'ignorées', instrumental: true }), { seconds: 30, instrumental: true });
  assert.deepEqual(g.buildParams('music', { seconds: 30, lyrics: '   ', instrumental: false }), { seconds: 30, instrumental: true });
  assert.equal(g.buildParams('music', { seconds: 30, lyrics: 'x'.repeat(5000), instrumental: false }).lyrics.length, 1000);
  assert.deepEqual(g.buildParams('video', { seconds: 4, format: '9:16' }), { seconds: 4, aspect_ratio: '9:16' });
  assert.deepEqual(g.buildParams('video', { seconds: 4, format: 'bidon' }), { seconds: 4 });
  assert.ok(!('lyrics' in g.buildParams('video', { seconds: 4, lyrics: 'x', instrumental: false })));
});

test('phase 3 : image de départ — paramètres, contrôle du fichier, envoi dans son dossier', async () => {
  const P = 'u1/ref/33333333-3333-4333-8333-333333333333.jpg';
  assert.deepEqual(gen.buildParams('video', { seconds: 4, format: 'auto', imagePath: P }), { seconds: 4, aspect_ratio: 'auto', image_path: P });
  assert.deepEqual(gen.buildParams('video', { seconds: 4, format: 'auto' }), { seconds: 4 });
  assert.deepEqual(gen.buildParams('video', { seconds: 4, format: '1:1', imagePath: P }), { seconds: 4, aspect_ratio: '1:1', image_path: P });
  assert.ok(!('image_path' in gen.buildParams('music', { seconds: 30, imagePath: P })));
  assert.equal(gen.checkRefFile({ type: 'image/jpeg', size: 1000 }), null);
  assert.match(gen.checkRefFile({ type: 'application/pdf', size: 1000 }), /Format/);
  assert.match(gen.checkRefFile({ type: 'image/png', size: 11 * 1024 * 1024 }), /lourde/);
  assert.match(gen.checkRefFile({ type: 'image/png', size: 0 }), /vide/);
  assert.match(gen.checkRefFile(null), /Aucune/);
  const sent = [];
  const path = await gen.uploadRef({ type: 'image/png', size: 5 }, { uid: 'u1', newId: () => '33333333-3333-4333-8333-333333333333', upload: async (b, p, f) => { sent.push([b, p, f.type]); } });
  assert.equal(path, 'u1/ref/33333333-3333-4333-8333-333333333333.png'); assert.deepEqual(sent, [['creations', path, 'image/png']]);
  await assert.rejects(() => gen.uploadRef({ type: 'image/gif', size: 5 }, { uid: 'u1', upload: async () => { throw new Error('ne doit pas partir'); } }), /Format/);
  await assert.rejects(() => gen.uploadRef({ type: 'image/png', size: 5 }, { uid: '', upload: async () => {} }), /Session/);
  const removed = []; await gen.removeRef(P, async (b, l) => { removed.push([b, l]); }); await gen.removeRef('u1/x.mp4', async () => { removed.push('non'); });
  assert.deepEqual(removed, [['creations', [P]]]);
  await gen.removeRef(P, async () => { throw new Error('échec'); });
  script = [{ body: { available: true, name: 'T-Jepa Vidéo (image)', credits: 10 } }];
  await gen.studioInfo('video', 4, true);
  assert.deepEqual(JSON.parse(lastRpc().opts.body), { p_kind: 'video', p_seconds: 4, p_with_image: true });
  script = [{ body: { available: true, name: 'x', credits: 1 } }];
  await gen.studioInfo('music', 30, true);
  assert.equal(JSON.parse(lastRpc().opts.body).p_with_image, false);
});

test('Studio Image : paramètres limités au format, style ajouté au texte, prix sans durée', async () => {
  const g = await import('../../ui/gen.js');
  assert.ok(g.KINDS.includes('image'));
  assert.deepEqual(g.buildParams('image', { format: '9:16', seconds: 5, lyrics: 'x' }), { aspect_ratio: '9:16' });
  assert.deepEqual(g.buildParams('image', { format: '9:16', seconds: 5, imagePath: 'a/ref/b.jpg' }), { aspect_ratio: '9:16', image_path: 'a/ref/b.jpg' });
  assert.deepEqual(g.buildParams('image', { format: '4:3' }), { aspect_ratio: '1:1' });
  assert.equal(g.stylePrompt('un lion', 'libre'), 'un lion');
  assert.equal(g.stylePrompt('un lion', 'inconnu'), 'un lion');
  assert.ok(g.stylePrompt('un lion', 'photo').startsWith('un lion, photographie'));
  assert.ok(g.stylePrompt('x'.repeat(995), 'logo').length <= 1000);
  script = [{ body: { available: true, name: 'T-Jepa Image', credits: 3 } }];
  await g.studioInfo('image', 30, false);
  assert.deepEqual(JSON.parse(lastRpc().opts.body), { p_kind: 'image', p_seconds: null, p_with_image: false });
  script = [{ body: { available: true, name: 'T-Jepa Image (référence)', credits: 8 } }];
  await g.studioInfo('image', 30, true);
  assert.deepEqual(JSON.parse(lastRpc().opts.body), { p_kind: 'image', p_seconds: null, p_with_image: true });
  script = [{ body: { available: true } }];
  await g.studioInfo('music', 30, true);
  assert.equal(JSON.parse(lastRpc().opts.body).p_with_image, false);
});

test('Studio Voix : paramètres limités aux réglages documentés, prix selon le nombre de caractères', async () => {
  const g = await import('../../ui/gen.js');
  assert.ok(g.KINDS.includes('voice'));
  assert.deepEqual(g.buildParams('voice', {}), {});
  assert.deepEqual(g.buildParams('voice', { voiceId: 'Calm_Woman', speed: '1.3', emotion: 'happy', language: 'French' }), { voice_id: 'Calm_Woman', speed: 1.3, emotion: 'happy', language: 'French' });
  assert.deepEqual(g.buildParams('voice', { voiceId: 'Pirate', speed: 9, emotion: 'rage', language: 'Bambara', seconds: 5, imagePath: 'a/ref/b.jpg' }), {});
  assert.deepEqual(g.buildParams('voice', { voiceId: 'Deep_Voice_Man', speed: 1, emotion: '', language: 'auto' }), { voice_id: 'Deep_Voice_Man' });
  assert.ok(!g.VOICE_LANGUAGES.some(([v]) => /bambara|songhai|sonrhai/i.test(v)));
  assert.equal(g.VOICES.length, 17);
  script = [{ body: { available: true, name: 'T-Jepa Voix', credits: 90 } }];
  await g.studioInfo('voice', 30, true, 400);
  assert.deepEqual(JSON.parse(lastRpc().opts.body), { p_kind: 'voice', p_seconds: null, p_with_image: false, p_chars: 400 });
  script = [{ body: { available: true } }];
  await g.studioInfo('voice', null, false, 999999);
  assert.equal(JSON.parse(lastRpc().opts.body).p_chars, 5000);
  script = [{ body: { available: true } }];
  await g.studioInfo('voice', null, false, 0);
  assert.equal(JSON.parse(lastRpc().opts.body).p_chars, null);
});
