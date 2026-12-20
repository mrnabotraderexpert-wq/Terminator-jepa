// Tests du Worker Cloudflare. ATTENTION : Supabase et Workers AI sont SIMULÉS ici (aucun réseau).
// Ils valident la logique, la validation d'entrée et la sécurité du Worker — PAS les services réels.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import worker from '../../worker/src/index.js';
import { resetLimits } from '../../worker/src/lib/limits.js';

const JWT = 'aaa.bbb.ccc';
const SECRET = 'SERVICE-ROLE-SECRET-VALUE';
const PROMPT_TEXT = 'prompt-confidentiel-xyz';
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]).toString('base64');
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');

let calls, upstream, logs;
const realFetch = globalThis.fetch;
const realLog = console.log;
const realErr = console.error;

function env(over = {}) {
  return {
    SUPABASE_URL: 'https://sb.test', SUPABASE_PUBLISHABLE_KEY: 'pub-key', STRICT_FREE: 'true', ALLOWED_ORIGINS: 'https://localhost',
    DAILY_LIMIT_PER_USER: '3', RATE_LIMIT_PER_MINUTE: '5',
    AI_IMAGE_MODEL: '@cf/test/image', AI_VISION_MODEL: '@cf/test/vision', AI_TTS_MODEL: '@cf/test/tts',
    AI: { run: async () => ({ image: jpeg }) },
    ASSETS: { fetch: async (r) => new Response('STATIC:' + new URL(r.url).pathname) },
    ...over,
  };
}
const req = (path, { method = 'POST', body, headers = {}, auth = true, raw } = {}) => new Request('https://t.test' + path, {
  method, headers: { ...(body !== undefined || raw ? { 'Content-Type': 'application/json' } : {}), ...(auth ? { Authorization: `Bearer ${JWT}` } : {}), ...headers },
  body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
});

beforeEach(() => {
  resetLimits(); calls = []; logs = [];
  upstream = {};
  console.log = (...a) => logs.push(a.join(' ')); console.error = (...a) => logs.push(a.join(' '));
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url); calls.push({ url, opts });
    if (url.endsWith('/auth/v1/user')) return opts.headers.Authorization === `Bearer ${JWT}` ? Response.json({ id: 'user-1', email: 'a@b.c' }) : new Response('{}', { status: 401 });
    if (url.includes('/rest/v1/api_usage') && opts.method === 'HEAD') return new Response(null, { status: 206, headers: { 'Content-Range': `0-0/${upstream.used ?? 0}` } });
    if (url.includes('/storage/v1/object/sign/')) return Response.json({ signedURL: '/object/sign/creations/x?token=t' });
    if (url.includes('/storage/v1/object/creations/')) return new Response('{}', { status: upstream.storageStatus ?? 200 });
    if (url.includes('/rest/v1/')) return new Response(null, { status: 201 });
    if (url.includes('/functions/v1/')) return upstream.fn ? upstream.fn(url, opts) : Response.json({ reply: 'salut', conversation_id: '11111111-1111-1111-1111-111111111111' });
    return new Response('{}', { status: 404 });
  };
});
test.afterEach(() => { globalThis.fetch = realFetch; console.log = realLog; console.error = realErr; });

const call = (r, e = env()) => worker.fetch(r, e);

test('le site statique reste servi tel quel (hors /api)', async () => {
  const res = await call(req('/index.html', { method: 'GET', auth: false }));
  assert.equal(await res.text(), 'STATIC:/index.html');
});

test('/api/health : public, booléens seulement, aucune valeur de secret', async () => {
  const res = await call(req('/api/health', { method: 'GET', auth: false }), env({ SUPABASE_SERVICE_ROLE_KEY: SECRET }));
  const t = await res.text();
  assert.equal(res.status, 200);
  assert.ok(!t.includes(SECRET) && !t.includes('pub-key'));
  assert.equal(JSON.parse(t).secrets_present.service_role, true);
});

test('authentification : sans jeton 401 ; jeton refusé par Supabase 401 ; aucune route privée ouverte', async () => {
  for (const p of ['/api/chat', '/api/image', '/api/vision', '/api/tts', '/api/agent-run', '/api/marketing']) {
    assert.equal((await call(req(p, { body: {}, auth: false }))).status, 401, p);
  }
  const bad = await call(req('/api/chat', { body: { message: 'x' }, headers: { Authorization: 'Bearer zzz.yyy.xxx' } }));
  assert.equal(bad.status, 401);
  assert.equal((await call(req('/api/status', { method: 'GET', auth: false }))).status, 401);
});

test('routes : 404 inconnue, 405 mauvaise méthode', async () => {
  assert.equal((await call(req('/api/nope', { method: 'GET' }))).status, 404);
  assert.equal((await call(req('/api/chat', { method: 'GET' }))).status, 405);
});

test('chat : seuls les champs validés sont transmis, avec le jeton utilisateur (jamais la clé service)', async () => {
  const res = await call(req('/api/chat', { body: { message: ' bonjour ', evil: 'x', user_id: 'autre' } }), env({ SUPABASE_SERVICE_ROLE_KEY: SECRET }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).reply, 'salut');
  const c = calls.find((x) => x.url.endsWith('/functions/v1/gemini-chat'));
  assert.deepEqual(JSON.parse(c.opts.body), { message: 'bonjour' });
  assert.equal(c.opts.headers.Authorization, `Bearer ${JWT}`);
  assert.ok(!JSON.stringify(calls).includes(SECRET));
});

test('chat : validation (vide, trop long, conversation_id invalide, JSON invalide, mauvais Content-Type)', async () => {
  const e = env({ RATE_LIMIT_PER_MINUTE: '100' });
  assert.equal((await call(req('/api/chat', { body: { message: '  ' } }), e)).status, 400);
  assert.equal((await call(req('/api/chat', { body: { message: 'x'.repeat(8001) } }), e)).status, 400);
  assert.equal((await call(req('/api/chat', { body: { message: 'x', conversation_id: "1' or 1=1" } }), e)).status, 400);
  assert.equal((await call(req('/api/chat', { raw: '{pas du json' }), e)).status, 400);
  assert.equal((await call(req('/api/chat', { raw: '[]' }), e)).status, 400);
  assert.equal((await call(req('/api/chat', { raw: '{}', headers: { 'Content-Type': 'text/plain' } }), e)).status, 415);
});

test('corps trop volumineux : 413', async () => {
  const res = await call(req('/api/chat', { raw: JSON.stringify({ message: 'x'.repeat(20_000) }) }));
  assert.equal(res.status, 413);
});

test('erreur amont (quota Gemini) remontée sans être inventée ni déformée', async () => {
  upstream.fn = () => Response.json({ error: 'Quota quotidien atteint (protection anti-dépassement)' }, { status: 429 });
  const res = await call(req('/api/chat', { body: { message: 'x' } }));
  assert.equal(res.status, 429);
  assert.match((await res.json()).error, /Quota quotidien/);
});

test('amont injoignable / réponse non JSON : erreurs propres, pas de fuite', async () => {
  upstream.fn = () => new Response('<html>stack trace secret</html>', { status: 500 });
  const res = await call(req('/api/chat', { body: { message: 'x' } }));
  assert.equal(res.status, 502);
  assert.ok(!(await res.text()).includes('stack trace'));
});

test('agent-run et marketing : validation stricte', async () => {
  assert.equal((await call(req('/api/agent-run', { body: { agent: '../x', task: 't' } }))).status, 400);
  assert.equal((await call(req('/api/agent-run', { body: { agent: 'chercheur', task: 't' } }))).status, 200);
  assert.equal((await call(req('/api/marketing', { body: { action: 'drop table' } }))).status, 400);
  assert.equal((await call(req('/api/marketing', { body: { action: 'approve', post_id: 'x' } }))).status, 400);
  assert.equal((await call(req('/api/marketing', { body: { action: 'report' } }))).status, 200);
});

test('image : chemin complet (quota lu, modèle, stockage au nom de l’utilisateur, URL signée)', async () => {
  let input;
  const e = env({ SUPABASE_SERVICE_ROLE_KEY: SECRET, AI: { run: async (m, i) => { input = { m, i }; return { image: jpeg }; } } });
  const res = await call(req('/api/image', { body: { prompt: 'un chat', steps: 4 } }), e);
  const d = await res.json();
  assert.equal(res.status, 200);
  assert.equal(input.m, '@cf/test/image');
  assert.deepEqual(input.i, { prompt: 'un chat', steps: 4 });
  assert.equal(d.mime, 'image/jpeg');
  assert.ok(d.path.startsWith('user-1/') && d.url.startsWith('https://sb.test/storage/v1/'));
  assert.equal(d.usage_recorded, true);
  const up = calls.find((c) => c.url.includes('/storage/v1/object/creations/'));
  assert.equal(up.opts.headers.Authorization, `Bearer ${JWT}`); // jeton utilisateur, pas service_role
  assert.ok(!JSON.stringify(d).includes(SECRET));
  const rec = calls.filter((c) => c.url.includes('/rest/v1/') && c.opts.method === 'POST');
  assert.equal(rec.length, 2);
  assert.ok(rec.every((c) => c.opts.headers.Authorization === `Bearer ${SECRET}`));
});

test('image sans secret service_role : fonctionne, usage_recorded=false (aucune fausse écriture)', async () => {
  const d = await (await call(req('/api/image', { body: { prompt: 'x' } }))).json();
  assert.equal(d.usage_recorded, false);
  assert.ok(!calls.some((c) => c.url.includes('/rest/v1/') && c.opts.method === 'POST'));
});

test('image : validation (prompt, steps)', async () => {
  assert.equal((await call(req('/api/image', { body: { prompt: '' } }))).status, 400);
  assert.equal((await call(req('/api/image', { body: { prompt: 'x'.repeat(1001) } }))).status, 400);
  assert.equal((await call(req('/api/image', { body: { prompt: 'x', steps: 99 } }))).status, 400);
});

test('quota quotidien atteint : 429 et le modèle n’est PAS appelé', async () => {
  upstream.used = 3;
  let ran = false;
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), env({ AI: { run: async () => { ran = true; return { image: jpeg }; } } }));
  assert.equal(res.status, 429);
  assert.equal(ran, false);
});

test('quota illisible : échec fermé (503), modèle non appelé', async () => {
  const f = globalThis.fetch;
  globalThis.fetch = async (u, o) => (String(u).includes('/rest/v1/api_usage') ? new Response('{}', { status: 500 }) : f(u, o));
  let ran = false;
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), env({ AI: { run: async () => { ran = true; return {}; } } }));
  assert.equal(res.status, 503);
  assert.equal(ran, false);
});

test('quota gratuit Workers AI épuisé : message clair, 429, aucune facturation promise', async () => {
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), env({ AI: { run: async () => { throw new Error('you have used up your daily free allocation of 10,000 neurons'); } } }));
  const d = await res.json();
  assert.equal(res.status, 429);
  assert.equal(d.code, 'free_quota_exhausted');
});

test('erreur interne du modèle : 503 générique, détail non divulgué', async () => {
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), env({ AI: { run: async () => { throw new Error('INTERNAL path /srv/secret token=abc'); } } }));
  const t = await res.text();
  assert.equal(res.status, 503);
  assert.ok(!t.includes('/srv/secret') && !t.includes('token=abc'));
});

test('sortie du fournisseur invalide (pas une image) : refusée, rien stocké', async () => {
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), env({ AI: { run: async () => ({ image: Buffer.from('<script>alert(1)</script>').toString('base64') }) } }));
  assert.equal(res.status, 502);
  assert.ok(!calls.some((c) => c.url.includes('/storage/v1/object/creations/')));
});

test('limitation de débit : 429 + Retry-After après RATE_LIMIT_PER_MINUTE', async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await call(req('/api/chat', { body: { message: 'x' } }));
  assert.equal(last.status, 429);
  assert.equal(last.headers.get('Retry-After'), '60');
});

test('vision : type et contenu vérifiés (octets magiques), taille bornée', async () => {
  const ok = await call(req('/api/vision', { body: { image: `data:image/png;base64,${png}`, question: 'quoi ?' } }), env({ AI: { run: async () => ({ response: 'Un carré.' }) } }));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).answer, 'Un carré.');
  assert.equal((await call(req('/api/vision', { body: { image: `data:image/png;base64,${jpeg}` } }))).status, 400); // JPEG déguisé en PNG
  assert.equal((await call(req('/api/vision', { body: { image: 'data:text/html;base64,PHNjcmlwdD4=' } }))).status, 400);
  assert.equal((await call(req('/api/vision', { body: { image: 'https://evil/x.png' } }))).status, 400);
});

test('tts : validation de la langue et stockage audio', async () => {
  const mp3 = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0]).toString('base64');
  const res = await call(req('/api/tts', { body: { text: 'Bonjour', lang: 'fr' } }), env({ AI: { run: async () => ({ audio: mp3 }) } }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).mime, 'audio/mpeg');
  assert.equal((await call(req('/api/tts', { body: { text: 'x', lang: 'xx' } }))).status, 400);
});

test('mode strictement gratuit : Hugging Face et générations payantes bloqués, aucune route HF', async () => {
  const st = await (await call(req('/api/status', { method: 'GET' }))).json();
  const by = Object.fromEntries(st.services.map((s) => [s.id, s]));
  assert.equal(st.strict_free, true);
  for (const id of ['huggingface', 'video-gen', 'music-gen']) { assert.equal(by[id].available, false, id); assert.equal(by[id].cost, 'paid'); }
  assert.equal(by['workers-ai-image'].available, true);
  assert.equal(by['gemini'].cost, 'conditional'); // gratuité non vérifiable : affichée comme telle
  assert.equal((await call(req('/api/hf-image', { body: { prompt: 'x' } }))).status, 404);
  assert.ok(!calls.some((c) => c.url.includes('huggingface')));
});

test('sans binding AI : service indisponible déclaré, pas de faux résultat', async () => {
  const e = env(); delete e.AI;
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), e);
  assert.equal(res.status, 503);
  const st = await (await call(req('/api/status', { method: 'GET' }), e)).json();
  assert.equal(st.services.find((s) => s.id === 'workers-ai-image').available, false);
});

test('CORS : origine inconnue refusée (403), APK Capacitor autorisée, préflight géré', async () => {
  assert.equal((await call(req('/api/chat', { body: { message: 'x' }, headers: { Origin: 'https://evil.example' } }))).status, 403);
  const ok = await call(req('/api/chat', { body: { message: 'x' }, headers: { Origin: 'https://localhost' } }));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://localhost');
  const pre = await call(req('/api/chat', { method: 'OPTIONS', auth: false, headers: { Origin: 'https://localhost' } }));
  assert.equal(pre.status, 204);
  assert.equal((await call(req('/api/chat', { method: 'OPTIONS', auth: false, headers: { Origin: 'https://evil.example' } }))).status, 403);
});

test('journalisation : ni prompt, ni jeton, ni clé, ni e-mail dans les logs', async () => {
  await call(req('/api/image', { body: { prompt: PROMPT_TEXT } }), env({ SUPABASE_SERVICE_ROLE_KEY: SECRET }));
  await call(req('/api/chat', { body: { message: PROMPT_TEXT } }));
  const all = logs.join('\n');
  assert.ok(logs.length >= 2);
  for (const s of [PROMPT_TEXT, JWT, SECRET, 'pub-key', 'a@b.c', 'user-1']) assert.ok(!all.includes(s), `fuite dans les logs : ${s}`);
});

test('en-têtes de sécurité sur les réponses API', async () => {
  const res = await call(req('/api/health', { method: 'GET', auth: false }));
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
});

// ---- Sécurité du dépôt ----
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const b64url = (s) => Buffer.from(s).toString('base64url');

test('aucune clé service_role ni JWT service dans le frontend (ui/) ni dans wrangler.jsonc', () => {
  const files = [...walk('ui').filter((f) => /\.(js|html|json|css|webmanifest)$/.test(f)), 'wrangler.jsonc'];
  for (const f of files) {
    const t = readFileSync(f, 'utf8');
    // Tout JWT présent doit être une clé publique (role anon/authenticated), jamais service_role.
    for (const tok of t.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g) || []) {
      const role = (() => { try { return JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString()).role; } catch { return null; } })();
      assert.ok(role !== 'service_role', `JWT service_role dans ${f}`);
    }
    assert.ok(!/sb_secret_[A-Za-z0-9_-]{10,}/.test(t), `clé secrète Supabase dans ${f}`);
    assert.ok(!/AIza[0-9A-Za-z_-]{30,}|hf_[A-Za-z0-9]{30,}|sk_live|-----BEGIN/.test(t), `clé privée probable dans ${f}`);
  }
});

test('wrangler.jsonc : nom conservé, API d’abord, site statique intact, mode gratuit par défaut', () => {
  const c = JSON.parse(readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(c.name, 'terminator-jepa');
  assert.equal(c.assets.directory, './ui');
  assert.deepEqual(c.assets.run_worker_first, ['/api/*']);
  assert.equal(c.vars.STRICT_FREE, 'true');
  assert.ok(!Object.keys(c.vars).some((k) => /SECRET|SERVICE|TOKEN|PRIVATE/i.test(k)));
});
