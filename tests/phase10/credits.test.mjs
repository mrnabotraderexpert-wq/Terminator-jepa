import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
const ORDER = '33333333-3333-4333-8333-333333333333';
const calls = []; let script = [];
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url, opts });
  if (url.includes('grant_type=password')) return new Response(JSON.stringify({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, user: { email: 'a@b.c', id: 'u1' } }), { status: 200 });
  const next = script.shift();
  if (!next) return new Response('{}', { status: 404 });
  if (next instanceof Error) throw next;
  return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
};
const api = await import('../../ui/api.js');
const cr = await import('../../ui/credits.js');
await api.signIn('a@b.c', 'motdepasse');
const last = () => calls.at(-1);

test('solde : appel RPC avec le jeton utilisateur', async () => {
  script = [{ body: { enabled: true, balance: 5 } }];
  const o = await cr.overview();
  assert.equal(o.balance, 5);
  assert.ok(last().url.endsWith('/rpc/credit_overview'));
  assert.equal(last().opts.headers.Authorization, 'Bearer AT');
});

test('achat : seul l’identifiant du pack part au serveur (jamais de prix ni de numéro)', async () => {
  script = [{ body: { ok: true, order_id: ORDER, credits: 22, amount_fcfa: 1000, pay_url: 'https://maya-pay.com/#/pay?i=mid1' } }];
  const r = await cr.buyPack('standard');
  assert.deepEqual(r, { orderId: ORDER, payUrl: 'https://maya-pay.com/#/pay?i=mid1', credits: 22, amount: 1000 });
  assert.ok(last().url.endsWith('/functions/v1/credits'));
  assert.deepEqual(JSON.parse(last().opts.body), { action: 'buy', pack_id: 'standard' });
  assert.equal(cr.rememberedOrder().id, ORDER);
});

test('achat refusé : message en français, jamais le code brut', async () => {
  for (const [reason, re] of [['disabled', /pas encore ouverts/], ['too_many_orders', /Trop de demandes/], ['payment_unavailable', /indisponible/], ['payment_busy', /sollicité/], ['pack_unavailable', /plus disponible/], ['n_importe_quoi', /Une erreur est survenue/]]) {
    script = [{ body: { ok: false, reason } }];
    await assert.rejects(() => cr.buyPack('standard'), (e) => re.test(e.message) && !/_/.test(e.message));
  }
});

test('achat : adresse de paiement non HTTPS ou commande invalide refusées', async () => {
  for (const body of [{ ok: true, order_id: ORDER, pay_url: 'http://evil.example' }, { ok: true, order_id: ORDER, pay_url: 'javascript:alert(1)' }, { ok: true, order_id: 'x', pay_url: 'https://maya-pay.com/#/pay?i=a' }, { ok: true, order_id: ORDER }]) {
    script = [{ body }];
    await assert.rejects(() => cr.buyPack('standard'), /Une erreur est survenue/);
  }
  assert.equal(cr.safeUrl('https://maya-pay.com/x'), 'https://maya-pay.com/x');
  assert.equal(cr.safeUrl('javascript:alert(1)'), null);
  assert.equal(cr.payUrl('a b'), 'https://maya-pay.com/#/pay?i=a%20b');
  assert.equal(cr.payUrl(null), null);
});

test('vérification : la commande mémorisée est oubliée une fois payée, gardée si en attente', async () => {
  cr.forgetOrder();
  script = [{ body: { ok: true, state: 'pending' } }];
  await cr.checkOrder(ORDER);
  assert.deepEqual(JSON.parse(last().opts.body), { action: 'check', order_id: ORDER });
  script = [{ body: { ok: true, state: 'paid', credits: 22 } }];
  mem.set('terminator.creditorder', JSON.stringify({ id: ORDER, url: 'https://maya-pay.com/x' }));
  await cr.checkOrder(ORDER);
  assert.equal(cr.rememberedOrder(), null);
  await assert.rejects(() => cr.checkOrder('pas-un-uuid'), /invalide/);
});

test('textes d’état : aucun terme technique', () => {
  for (const r of [{ state: 'pending' }, { state: 'pending', note: 'rejected' }, { state: 'pending', note: 'unreachable' }, { state: 'paid', credits: 22 }, { state: 'to_check' }, { state: 'expired' }, { state: 'failed' }, { state: 'offline' }]) {
    const d = cr.describeOrder(r);
    assert.ok(d.text.length > 10 && !/to_check|unreachable|rejected|maya_|rpc|supabase/i.test(d.text), d.text);
  }
  assert.equal(cr.describeOrder({ state: 'paid', credits: 22 }).final, true);
  assert.equal(cr.describeOrder({ state: 'pending' }).final, false);
  assert.match(cr.describeOrder({ state: 'paid', credits: 22 }).text, /\+22 crédits/);
});

test('suivi : sonde jusqu’au paiement, supporte une coupure réseau, s’arrête à l’annulation', async () => {
  const seen = []; const sleeps = [];
  script = [{ body: { ok: true, state: 'pending' } }, new TypeError('réseau'), { body: { ok: true, state: 'pending', note: 'rejected' } }, { body: { ok: true, state: 'paid', credits: 22 } }];
  const r = await cr.watchOrder(ORDER, { onUpdate: (x) => seen.push(x.state), sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(r.state, 'paid');
  assert.deepEqual(seen, ['pending', 'offline', 'pending', 'paid']);
  assert.ok(sleeps.every((ms) => ms >= 4000));
  const ac = new AbortController(); ac.abort();
  assert.deepEqual(await cr.watchOrder(ORDER, { signal: ac.signal }), { aborted: true });
});

test('suivi : s’arrête après le délai maximal sans boucler', async () => {
  let t = 0; const n = calls.length;
  script = Array.from({ length: 50 }, () => ({ body: { ok: true, state: 'pending' } }));
  const r = await cr.watchOrder(ORDER, { maxMs: 60000, now: () => t, sleep: async (ms) => { t += ms; } });
  assert.equal(r.state, 'pending');
  assert.ok(calls.length - n <= 16);
});

test('coût affiché : vidéo fixe, musique par tranche de 30 s', () => {
  const costs = { video: 10, music_30s: 1 };
  assert.equal(cr.genCost(costs, 'video', 0), 10);
  assert.equal(cr.genCost(costs, 'music', 10), 1);
  assert.equal(cr.genCost(costs, 'music', 30), 1);
  assert.equal(cr.genCost(costs, 'music', 60), 2);
  assert.equal(cr.genCost(costs, 'music', 225), 8);
  assert.equal(cr.genCost(null, 'video', 0), null);
  assert.equal(cr.plural(1), '1 crédit'); assert.equal(cr.plural(22), '22 crédits'); assert.equal(cr.plural(0), '0 crédit');
});

test('file de création : « crédits insuffisants » traduit sans terme technique', async () => {
  const gen = await import('../../ui/gen.js');
  script = [{ status: 400, body: { message: 'insufficient_credits' } }];
  await assert.rejects(() => gen.enqueueGen('video', 'un chameau au coucher du soleil'), (e) => /Crédits insuffisants/.test(e.message) && e.code === 'insufficient_credits');
});
