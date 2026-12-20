import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler, normalizeNumber, payUrl, isUuid, isPackId, MAYA_DEFAULTS } from '../../supabase/functions/credits/core.ts';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ORDER = '33333333-3333-4333-8333-333333333333';
const NOW = Date.parse('2026-12-20T12:00:00Z');

function world({ start, order, maya = {}, settle, env = {} } = {}) {
  const w = { rpcs: [], mayaCalls: [] };
  const startResult = start ?? { ok: true, order_id: ORDER, credits: 22, amount_fcfa: 1000, name: 'TERMINATOR JEPA', orange: '70000000', moov: null, hours: 24, description: 'Credits Standard - 22' };
  w.order = order === undefined ? { id: ORDER, user_id: USER, status: 'pending', maya_id: 'mid1', credits: 22, created_at: '2026-12-20T11:00:00Z', expires_at: '2026-12-21T11:00:00Z' } : order;
  w.admin = {
    rpc: async (n, a) => {
      w.rpcs.push([n, a]);
      if (n === 'credit_order_start') return { data: startResult, error: null };
      if (n === 'credit_order_attach') return { data: true, error: null };
      if (n === 'credit_order_settle') return { data: settle ?? (a.p_state === 'paid' ? { ok: true, state: 'paid', credits: 22, balance: 22 } : { ok: true, state: 'to_check' }), error: null };
      return { data: null, error: null };
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: w.order }) }) }) }),
    auth: { getUser: async (t) => ({ data: { user: t === 'UT' ? { id: USER } : t === 'OT' ? { id: OTHER } : null } }) },
  };
  w.fetch = async (url, init = {}) => {
    const fn = String(url).split('/rpc/')[1];
    const body = JSON.parse(init.body);
    w.mayaCalls.push({ url: String(url), fn, body, headers: init.headers });
    const r = maya[fn];
    if (r instanceof Error) throw r;
    if (r && r.http) return new Response(JSON.stringify({ message: r.message }), { status: r.http });
    return new Response(JSON.stringify(r === undefined ? (fn === 'mayapay_create_v3' ? { id: 'mid1', key: 'SECRETKEY' } : null) : r), { status: 200 });
  };
  w.handle = makeHandler({ admin: w.admin, env: (k) => env[k], fetch: w.fetch, now: () => NOW });
  w.call = (body, token = 'UT') => w.handle(new Request('https://p.supabase.co/functions/v1/credits', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
  w.names = () => w.rpcs.map((r) => r[0]);
  return w;
}
const read = async (res) => ({ status: res.status, body: await res.json() });

test('utilitaires : numéros, adresse de paiement, identifiants', () => {
  assert.equal(normalizeNumber('+223 70 00 00 00'), '70000000');
  assert.equal(normalizeNumber('0022370000000'), '70000000');
  assert.equal(normalizeNumber('22370000000'), '70000000');
  assert.equal(normalizeNumber('70000000'), '70000000');
  assert.equal(normalizeNumber(null), '');
  assert.equal(payUrl('https://maya-pay.com', 'a b'), 'https://maya-pay.com/#/pay?i=a%20b');
  assert.equal(isUuid(ORDER), true); assert.equal(isUuid('x'), false);
  assert.equal(isPackId('standard'), true); assert.equal(isPackId('A;drop'), false); assert.equal(isPackId(''), false);
});

test('accès : méthode, jeton absent ou invalide, action inconnue, entrées invalides', async () => {
  const w = world();
  assert.equal((await w.handle(new Request('https://p/x', { method: 'GET' }))).status, 405);
  assert.equal((await w.handle(new Request('https://p/x', { method: 'POST', body: '{}' }))).status, 401);
  assert.equal((await w.call({ action: 'buy', pack_id: 'standard' }, 'mauvais')).status, 401);
  assert.equal((await w.call({ action: 'zzz' })).status, 400);
  assert.equal((await w.call({ action: 'buy', pack_id: 'A;drop' })).status, 400);
  assert.equal((await w.call({ action: 'check', order_id: 'pas-un-uuid' })).status, 400);
  assert.equal((await w.handle(new Request('https://p/x', { method: 'POST', headers: { Authorization: 'Bearer UT' }, body: 'pas du json' }))).status, 400);
  assert.equal(w.mayaCalls.length, 0);
});

test('achat : le montant, le nom et le numéro viennent du serveur, jamais du client ; la clé privée ne sort pas', async () => {
  const w = world();
  const r = await read(await w.call({ action: 'buy', pack_id: 'standard', amount: 1, orange: '99999999', p_number_orange: '99999999' }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, order_id: ORDER, credits: 22, amount_fcfa: 1000, pay_url: 'https://maya-pay.com/#/pay?i=mid1' });
  assert.equal(JSON.stringify(r.body).includes('SECRETKEY'), false);
  assert.equal(w.mayaCalls.length, 1);
  const c = w.mayaCalls[0];
  assert.equal(c.fn, 'mayapay_create_v3');
  assert.deepEqual(c.body, { p_name: 'TERMINATOR JEPA', p_number_orange: '70000000', p_number_moov: null, p_amount: 1000, p_description: 'Credits Standard - 22', p_hours: 24, p_photo: null });
  assert.equal(c.headers.apikey, MAYA_DEFAULTS.key);
  assert.deepEqual(w.rpcs.find((x) => x[0] === 'credit_order_start')[1], { p_user: USER, p_pack: 'standard' });
  assert.deepEqual(w.rpcs.find((x) => x[0] === 'credit_order_attach')[1], { p_order: ORDER, p_maya_id: 'mid1', p_maya_key: 'SECRETKEY' });
});

test('achat refusé par la base (désactivé, pack inconnu, trop de commandes) : MAYA n’est pas appelée', async () => {
  for (const reason of ['disabled', 'pack_unavailable', 'too_many_orders', 'not_configured']) {
    const w = world({ start: { ok: false, reason } });
    const r = await read(await w.call({ action: 'buy', pack_id: 'standard' }));
    assert.deepEqual(r.body, { ok: false, reason });
    assert.equal(w.mayaCalls.length, 0);
  }
});

test('achat : pannes de MAYA → commande annulée, message neutre, aucune exception', async () => {
  const cases = [
    [{ mayapay_create_v3: { http: 400, message: 'license_required' } }, 'payment_unavailable'],
    [{ mayapay_create_v3: { http: 429, message: 'rate_limited' } }, 'payment_busy'],
    [{ mayapay_create_v3: { http: 500, message: 'boom' } }, 'payment_unavailable'],
    [{ mayapay_create_v3: new TypeError('réseau') }, 'payment_unavailable'],
    [{ mayapay_create_v3: {} }, 'payment_unavailable'],
    [{ mayapay_create_v3: { id: 'a b/c', key: 'k' } }, 'payment_unavailable'],
    [{ mayapay_create_v3: { id: 'ok1' } }, 'payment_unavailable'],
  ];
  for (const [maya, reason] of cases) {
    const w = world({ maya });
    const r = await read(await w.call({ action: 'buy', pack_id: 'standard' }));
    assert.deepEqual(r.body, { ok: false, reason }, JSON.stringify(maya));
    assert.ok(w.names().includes('credit_order_fail'));
    assert.ok(!w.names().includes('credit_order_attach'));
  }
});

test('achat : numéro marchand invalide dans la configuration → refus sans appeler MAYA', async () => {
  const w = world({ start: { ok: true, order_id: ORDER, credits: 1, amount_fcfa: 500, name: 'X', orange: '12', moov: null, hours: 24, description: '' } });
  const r = await read(await w.call({ action: 'buy', pack_id: 'standard' }));
  assert.deepEqual(r.body, { ok: false, reason: 'not_configured' });
  assert.equal(w.mayaCalls.length, 0);
  assert.ok(w.names().includes('credit_order_fail'));
});

test('vérification : « confirmed » crédite une seule fois via la base', async () => {
  const w = world({ maya: { mayapay_sms_result: { status: 'confirmed' } } });
  const r = await read(await w.call({ action: 'check', order_id: ORDER }));
  assert.deepEqual(r.body, { ok: true, state: 'paid', credits: 22, balance: 22 });
  assert.deepEqual(w.rpcs.find((x) => x[0] === 'credit_order_settle')[1], { p_order: ORDER, p_state: 'paid' });
  assert.equal(w.mayaCalls[0].body.p_id, 'mid1');
});

test('vérification : rien reçu, SMS refusé, MAYA injoignable → toujours en attente, jamais de crédit', async () => {
  for (const [maya, note] of [[{ mayapay_sms_result: null }, undefined], [{ mayapay_sms_result: { status: 'rejected', reason: 'amount' } }, 'rejected'], [{ mayapay_sms_result: new TypeError('x') }, 'unreachable'], [{ mayapay_sms_result: { status: 'inconnu' } }, undefined]]) {
    const w = world({ maya });
    const r = await read(await w.call({ action: 'check', order_id: ORDER }));
    assert.equal(r.body.state, 'pending'); assert.equal(r.body.note, note);
    assert.ok(!w.names().includes('credit_order_settle'));
  }
});

test('vérification : « check » (à contrôler) → pas de crédit automatique', async () => {
  const w = world({ maya: { mayapay_sms_result: { status: 'check', reason: 'sender_unverified' } } });
  const r = await read(await w.call({ action: 'check', order_id: ORDER }));
  assert.deepEqual(r.body, { ok: true, state: 'to_check' });
  assert.deepEqual(w.rpcs.find((x) => x[0] === 'credit_order_settle')[1], { p_order: ORDER, p_state: 'to_check' });
});

test('vérification : commande d’un autre utilisateur ou inconnue → 404, MAYA non appelée', async () => {
  const w = world();
  assert.equal((await w.call({ action: 'check', order_id: ORDER }, 'OT')).status, 404);
  const w2 = world({ order: null });
  assert.equal((await w2.call({ action: 'check', order_id: ORDER })).status, 404);
  assert.equal(w.mayaCalls.length + w2.mayaCalls.length, 0);
});

test('vérification : commande déjà payée → réponse immédiate, sans MAYA ni second crédit', async () => {
  const w = world({ order: { id: ORDER, user_id: USER, status: 'paid', maya_id: 'mid1', credits: 22, created_at: '2026-12-20T11:00:00Z', expires_at: '2026-12-21T11:00:00Z' } });
  const r = await read(await w.call({ action: 'check', order_id: ORDER }));
  assert.deepEqual(r.body, { ok: true, state: 'paid', credits: 22 });
  assert.equal(w.mayaCalls.length, 0); assert.equal(w.rpcs.length, 0);
});

test('expiration : une commande échue passe à « expired » mais un paiement tardif confirmé est quand même crédité', async () => {
  const late = { id: ORDER, user_id: USER, status: 'pending', maya_id: 'mid1', credits: 22, created_at: '2026-12-18T11:00:00Z', expires_at: '2026-12-19T11:00:00Z' };
  const w = world({ order: late, maya: { mayapay_sms_result: null } });
  assert.equal((await read(await w.call({ action: 'check', order_id: ORDER }))).body.state, 'expired');
  assert.ok(w.names().includes('credit_order_expire'));
  const w2 = world({ order: { ...late, status: 'expired' }, maya: { mayapay_sms_result: { status: 'confirmed' } } });
  assert.equal((await read(await w2.call({ action: 'check', order_id: ORDER }))).body.state, 'paid');
  const old = world({ order: { ...late, status: 'expired', created_at: '2026-12-01T11:00:00Z' }, maya: { mayapay_sms_result: { status: 'confirmed' } } });
  assert.equal((await read(await old.call({ action: 'check', order_id: ORDER }))).body.state, 'expired');
  assert.equal(old.mayaCalls.length, 0);
});

test('réglages : MAYA_URL non HTTPS ignoré, variables HTTPS prises en compte', async () => {
  const w = world({ env: { MAYA_URL: 'http://evil.example', MAYA_SITE: 'https://pay.exemple.ml/' } });
  const r = await read(await w.call({ action: 'buy', pack_id: 'standard' }));
  assert.ok(w.mayaCalls[0].url.startsWith(MAYA_DEFAULTS.url + '/rest/v1/rpc/'));
  assert.equal(r.body.pay_url, 'https://pay.exemple.ml/#/pay?i=mid1');
});
