import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
const calls = []; let script = [];
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url, opts });
  if (url.includes('grant_type=password')) return new Response(JSON.stringify({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, user: { email: 'a@b.c', id: 'u1' } }), { status: 200 });
  const next = script.shift();
  if (!next) return new Response('{}', { status: 404 });
  return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
};
const api = await import('../../ui/api.js');
const ad = await import('../../ui/admin.js');
await api.signIn('a@b.c', 'motdepasse');
const last = () => calls.at(-1);
const body = () => JSON.parse(last().opts.body);

test('administrateur : seul « true » ouvre l’accès', async () => {
  script = [{ body: true }]; assert.equal(await ad.isAdmin(), true);
  script = [{ body: false }]; assert.equal(await ad.isAdmin(), false);
  script = [{ body: null }]; assert.equal(await ad.isAdmin(), false);
  assert.ok(last().url.endsWith('/rpc/is_admin'));
});

test('accès refusé par la base : message clair, jamais le code brut', async () => {
  for (const [code, re] of [['forbidden', /réservé/], ['merchant_required', /numéro Orange ou Moov/], ['user_not_found', /Aucun compte/]]) {
    script = [{ status: 400, body: { message: code } }];
    await assert.rejects(() => ad.adminOverview(), (e) => re.test(e.message) && !/_/.test(e.message));
  }
});

test('réglages payants : validation locale puis envoi d’un correctif minimal', async () => {
  const p = ad.paidPatch({ enabled: true, mode: 'always', budget: '100', video: '2', music: '4' });
  assert.deepEqual(p, { enabled: true, mode: 'always', daily_budget_cents: 100, user_daily_video: 2, user_daily_music: 4 });
  script = [{ body: { ok: true } }]; await ad.setPaid(p);
  assert.ok(last().url.endsWith('/rpc/admin_set_paid')); assert.deepEqual(body(), { p_patch: p });
  for (const bad of [{ mode: 'x' }, { budget: '-1' }, { budget: '1.5' }, { budget: '' }, { budget: '999999' }, { video: '101' }]) {
    assert.throws(() => ad.paidPatch({ enabled: true, mode: 'always', budget: '1', video: '1', music: '1', ...bad }), /invalide/);
  }
});

test('réglages crédits : numéro obligatoire pour activer, valeurs bornées', () => {
  const ok = ad.creditsPatch({ enabled: true, name: 'TERMINATOR JEPA', orange: '+223 70 00 00 00', moov: '', video: '10', music: '1' });
  assert.equal(ok.enabled, true); assert.equal(ok.merchant_orange, '+223 70 00 00 00'); assert.equal(ok.merchant_moov, '');
  assert.throws(() => ad.creditsPatch({ enabled: true, name: 'X', orange: '', moov: '', video: '10', music: '1' }), /numéro Orange ou Moov/);
  assert.doesNotThrow(() => ad.creditsPatch({ enabled: false, name: 'X', orange: '', moov: '', video: '10', music: '1' }));
  assert.throws(() => ad.creditsPatch({ enabled: false, name: '', orange: '', moov: '', video: '10', music: '1' }), /Nom marchand/);
  assert.throws(() => ad.creditsPatch({ enabled: false, name: 'X', orange: '12', moov: '', video: '10', music: '1' }), /Numéro Orange/);
  assert.throws(() => ad.creditsPatch({ enabled: false, name: 'X', orange: '', moov: '', video: '0', music: '1' }), /invalide/);
});

test('packs : identifiant, prix et crédits contrôlés avant envoi', async () => {
  script = [{ body: { ok: true } }];
  await ad.savePack({ id: 'standard', label: 'Standard', credits: '22', price: '1000', active: true, sort: '2' });
  assert.deepEqual(body(), { p_id: 'standard', p_label: 'Standard', p_credits: 22, p_price_fcfa: 1000, p_active: true, p_sort: 2 });
  for (const bad of [{ id: 'Mauvais Id' }, { id: '' }, { label: ' ' }, { credits: '0' }, { price: '0' }, { price: '9999999' }, { credits: 'abc' }]) {
    assert.throws(() => ad.savePack({ id: 'ok', label: 'Ok', credits: '1', price: '1', ...bad }));
  }
});

test('crédits offerts : e-mail et montant contrôlés, 0 refusé, négatif accepté', async () => {
  script = [{ body: { ok: true, balance: 7 } }];
  const r = await ad.grantByEmail(' client@exemple.org ', '7', 'bonus');
  assert.equal(r.balance, 7); assert.deepEqual(body(), { p_email: 'client@exemple.org', p_amount: 7, p_note: 'bonus' });
  script = [{ body: { ok: true, balance: 2 } }]; await ad.grantByEmail('client@exemple.org', '-5');
  assert.equal(body().p_amount, -5);
  assert.throws(() => ad.grantByEmail('pas-un-mail', '5'), /E-mail/);
  assert.throws(() => ad.grantByEmail('a@b.co', '0'), /invalide/);
  assert.throws(() => ad.grantByEmail('a@b.co', '1.5'), /invalide/);
});

test('validation d’un paiement à vérifier : identifiant envoyé tel quel', async () => {
  script = [{ body: { ok: true, balance: 29 } }];
  await ad.approveOrder('33333333-3333-4333-8333-333333333333');
  assert.ok(last().url.endsWith('/rpc/admin_order_approve')); assert.deepEqual(body(), { p_order: '33333333-3333-4333-8333-333333333333' });
});

test('coût d’une image : vide = non configuré (null), sinon entier ≥ 1 ; absent = inchangé', () => {
  const base = { enabled: false, name: 'X', orange: '', moov: '', video: '10', music: '1' };
  assert.ok(!('image_credits' in ad.creditsPatch(base)));
  assert.equal(ad.creditsPatch({ ...base, image: '' }).image_credits, null);
  assert.equal(ad.creditsPatch({ ...base, image: '3' }).image_credits, 3);
  for (const bad of ['0', '1.5', '-2', 'abc', '99999']) assert.throws(() => ad.creditsPatch({ ...base, image: bad }), /Coût image invalide/);
});

test('coût d’une image avec référence : vide = non configuré, sinon entier ≥ 1 ; absent = inchangé', () => {
  const base = { enabled: false, name: 'X', orange: '', moov: '', video: '10', music: '1' };
  assert.ok(!('image_ref_credits' in ad.creditsPatch(base)));
  assert.equal(ad.creditsPatch({ ...base, imageRef: '' }).image_ref_credits, null);
  assert.equal(ad.creditsPatch({ ...base, imageRef: '8' }).image_ref_credits, 8);
  for (const bad of ['0', '2.5', '-1', 'x']) assert.throws(() => ad.creditsPatch({ ...base, imageRef: bad }), /Coût image avec référence invalide/);
});
