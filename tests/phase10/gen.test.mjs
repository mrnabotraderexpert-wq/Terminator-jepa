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
  await assert.rejects(() => gen.enqueueGen('image', 'x'), /pas pris en charge/);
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
  assert.match(gen.describe({ status: 'queued', position: 1, attempts: 1, detail: 'Quota gratuit du GPU épuisé : reprise automatique plus tard' }).text, /reprise automatique/);
  assert.equal(gen.describe({ status: 'running', progress: 55 }).pct, 55);
  assert.match(gen.describe({ status: 'expired' }).text, /24 h/);
  assert.equal(gen.describe({ status: 'done' }).final, true); assert.equal(gen.describe({ status: 'running' }).final, false);
  assert.match(gen.availability({ video_online: 0, music_online: 1, queued: 2 }, 'video'), /Aucun GPU gratuit connecté/);
  assert.match(gen.availability({ video_online: 0, music_online: 1, queued: 2 }, 'music'), /1 GPU gratuit connecté/);
  const all = ['queued', 'running', 'done', 'failed', 'expired', 'cancelled', 'offline'].map((s) => gen.describe({ status: s, position: 1, attempts: 0 }).text).join(' ');
  assert.ok(!/kaggle|colab|supabase|postgres|worker|gpu externe|jeton|token/i.test(all.replace(/GPU gratuit/g, '')));
});

const lastFn = () => calls.filter((c) => c.url.includes('/functions/v1/gen-paid')).at(-1);

test('GPU payant : demande marquée paid → envoi immédiat à gen-paid avec le jeton utilisateur', async () => {
  mem.delete('terminator.genjobs'); calls.length = 0;
  script = [{ body: { id: ID, position: 1, daily_left: 2, paid: true } }, { body: { ok: true } }];
  const d = await gen.enqueueGen('video', 'un chameau', {});
  assert.equal(d.paid, true);
  const c = lastFn();
  assert.ok(c.url.endsWith('/functions/v1/gen-paid')); assert.equal(c.opts.headers.Authorization, 'Bearer AT');
  assert.deepEqual(JSON.parse(c.opts.body), { action: 'submit', job_id: ID });
  assert.equal(gen.tracked()[0].paid, true);
});

test('GPU payant : demande gratuite → aucun appel à gen-paid ; panne de gen-paid → la demande n’est pas perdue', async () => {
  mem.delete('terminator.genjobs'); calls.length = 0;
  script = [{ body: { id: ID, position: 1, daily_left: 2, paid: false } }];
  await gen.enqueueGen('music', 'une mélodie douce', {});
  assert.equal(lastFn(), undefined); assert.equal(gen.tracked()[0].paid, false);
  mem.delete('terminator.genjobs');
  script = [{ body: { id: ID, position: 1, daily_left: 2, paid: true } }, { status: 500, body: { error: 'boom' } }];
  const d = await gen.enqueueGen('video', 'un chameau', {});
  assert.equal(d.id, ID); assert.equal(gen.tracked().length, 1);
});

test('GPU payant : le suivi vérifie le résultat toutes les 10 s et réenvoie une demande restée en file', async () => {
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

test('GPU payant : annulation → aussi demandée au service payant ; textes sans coût ni fournisseur', async () => {
  mem.delete('terminator.genjobs'); gen.track({ id: ID, kind: 'video', prompt: 'x', paid: true }); calls.length = 0;
  script = [{ body: { ok: true } }, { body: { ok: true } }];
  await gen.cancelGen(ID);
  assert.deepEqual(JSON.parse(lastFn().opts.body), { action: 'cancel', job_id: ID });
  const run = gen.describe({ status: 'running', backend: 'paid', progress: 0 });
  assert.equal(run.pct, null); assert.match(run.text, /rapide/);
  assert.match(gen.describe({ status: 'queued', backend: 'paid', attempts: 0 }).text, /Préparation/);
  assert.match(gen.availability({ video_online: 0, music_online: 0, queued: 0, paid_active: true, paid_mode: 'fallback' }, 'video'), /rapide activée/);
  assert.match(gen.availability({ video_online: 2, music_online: 0, queued: 0, paid_active: true, paid_mode: 'fallback' }, 'video'), /2 GPU gratuits connectés/);
  assert.match(gen.availability({ video_online: 2, music_online: 0, queued: 0, paid_active: true, paid_mode: 'always' }, 'video'), /rapide activée/);
  assert.match(gen.availability({ video_online: 0, music_online: 0, queued: 0, paid_active: false, paid_mode: null }, 'video'), /Aucun GPU gratuit/);
  const all = [run.text, gen.availability({ paid_active: true, paid_mode: 'always' }, 'music')].join(' ');
  assert.ok(!/\bfal\b|\bwan\b|ace-step|dollar|\$|\bcents?\b|prix|€|fcfa|kaggle|supabase|budget/i.test(all));
});
