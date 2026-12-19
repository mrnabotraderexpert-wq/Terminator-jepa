import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
const calls = [];
globalThis.fetch = async (url, opts) => {
  calls.push({ url, opts });
  if (url.includes('grant_type=password')) return new Response(JSON.stringify({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, user: { email: 'a@b.c' } }), { status: 200 });
  if (url.includes('/functions/v1/ok')) return new Response(JSON.stringify({ reply: 'salut' }), { status: 200 });
  if (url.includes('/functions/v1/ko')) return new Response(JSON.stringify({ error: 'Gemini a refusé', detail: 'quota' }), { status: 502 });
  return new Response('{}', { status: 404 });
};
const api = await import('../../ui/api.js');

test('connexion : session stockée, jamais de clé secrète envoyée', async () => {
  const s = await api.signIn('a@b.c', 'motdepasse');
  assert.equal(s.email, 'a@b.c');
  assert.ok(api.session());
  assert.ok(!JSON.stringify(calls).match(/GEMINI|HF_TOKEN/));
});
test('appel de fonction : jeton utilisateur envoyé, réponse renvoyée', async () => {
  const d = await api.callFunction('ok', { message: 'x' });
  assert.equal(d.reply, 'salut');
  assert.equal(calls.at(-1).opts.headers.Authorization, 'Bearer AT');
});
test('erreur serveur remontée telle quelle (rien d’inventé)', async () => {
  await assert.rejects(() => api.callFunction('ko', {}), /Gemini a refusé — quota/);
});
test('déconnexion : plus de session, appel refusé', async () => {
  api.signOut();
  assert.equal(api.session(), null);
  await assert.rejects(() => api.callFunction('ok', {}), /Non connecté/);
});
test('seules les URL de ce projet Supabase sont acceptées pour les images', () => {
  assert.ok(api.isSupabaseUrl('https://echpzhveriistjhmwmba.supabase.co/storage/v1/x'));
  assert.ok(!api.isSupabaseUrl('https://evil.example/x.png'));
  assert.ok(!api.isSupabaseUrl('javascript:alert(1)'));
});
