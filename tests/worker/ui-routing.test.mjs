// Routage côté interface (fetch simulé) : image/voix -> Worker ; musique/vidéo -> jamais envoyées à Hugging Face ; chat -> Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
const calls = [];
globalThis.fetch = async (url, opts) => {
  calls.push({ url: String(url), opts });
  if (String(url).includes('grant_type=password')) return Response.json({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, user: { email: 'a@b.c', id: 'u' } });
  if (String(url).includes('/api/image')) return Response.json({ url: 'https://echpzhveriistjhmwmba.supabase.co/storage/v1/x' });
  if (String(url).includes('/api/tts')) return Response.json({ url: 'https://echpzhveriistjhmwmba.supabase.co/storage/v1/y' });
  if (String(url).includes('/functions/v1/gemini-chat')) return Response.json({ reply: 'ok' });
  return Response.json({ error: 'inattendu' }, { status: 404 });
};
const api = await import('../../ui/api.js');
const { WORKER_URL } = await import('../../ui/config.js');
await api.signIn('a@b.c', 'x');

test('image : envoyée au Worker avec le jeton utilisateur, jamais à hf-image', async () => {
  calls.length = 0;
  const d = await api.callFunction('hf-image', { kind: 'image', prompt: 'un chat' });
  assert.ok(d.url);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${WORKER_URL}/api/image`);
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer AT');
  assert.deepEqual(JSON.parse(calls[0].opts.body), { prompt: 'un chat' });
});
test('voix : texte envoyé au Worker (/api/tts)', async () => {
  calls.length = 0;
  await api.callFunction('hf-image', { kind: 'tts', prompt: 'Bonjour' });
  assert.equal(calls[0].url, `${WORKER_URL}/api/tts`);
  assert.deepEqual(JSON.parse(calls[0].opts.body), { text: 'Bonjour' });
});
test('musique et vidéo : refusées côté interface, aucune requête réseau (aucune dépense possible)', async () => {
  calls.length = 0;
  await assert.rejects(() => api.callFunction('hf-image', { kind: 'music', prompt: 'x' }), /Indisponible en mode gratuit/);
  await assert.rejects(() => api.callFunction('hf-image', { kind: 'video', prompt: 'x' }), /Indisponible en mode gratuit/);
  assert.equal(calls.length, 0);
});
test('chat : reste sur l’Edge Function Supabase existante', async () => {
  calls.length = 0;
  await api.callFunction('gemini-chat', { message: 'salut' });
  assert.ok(calls[0].url.includes('/functions/v1/gemini-chat'));
});
