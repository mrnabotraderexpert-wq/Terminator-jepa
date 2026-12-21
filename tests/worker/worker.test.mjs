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
    if (url.endsWith('/rpc/bonus_claim_image')) return Response.json(upstream.bonus ?? { ok: true, id: 'claim-1' });
    if (url.endsWith('/rpc/bonus_release_image')) return new Response(null, { status: 204 });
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

test('/api/health : public et minimal (aucune information d’infrastructure)', async () => {
  const res = await call(req('/api/health', { method: 'GET', auth: false }), env({ SUPABASE_SERVICE_ROLE_KEY: SECRET }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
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
  const d = await res.json();
  assert.match(d.error, /Limite quotidienne atteinte/);
  assert.ok(!/gemini|google|quota quotidien atteint \(protection/i.test(JSON.stringify(d)));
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
  assert.equal(up.opts.headers.Authorization, `Bearer ${JWT}`);
  assert.ok(!JSON.stringify(d).includes(SECRET));
  const rec = calls.filter((c) => c.url.includes('/rest/v1/') && !c.url.includes('/rpc/') && c.opts.method === 'POST');
  assert.equal(rec.length, 2);
  assert.ok(rec.every((c) => c.opts.headers.Authorization === `Bearer ${SECRET}`));
});

test('image sans secret service_role : refusée (le bonus ne peut pas être décompté), modèle non appelé', async () => {
  let ran = false;
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), env({ AI: { run: async () => { ran = true; return { image: jpeg }; } } }));
  assert.equal(res.status, 503);
  assert.equal(ran, false);
});

test('bonus images utilisé : 429, modèle non appelé', async () => {
  upstream.bonus = { ok: false, reason: 'bonus_used' };
  let ran = false;
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), env({ SUPABASE_SERVICE_ROLE_KEY: SECRET, AI: { run: async () => { ran = true; return { image: jpeg }; } } }));
  assert.equal((await res.json()).code, 'bonus_used');
  assert.equal(ran, false);
});

test('échec de génération : le bonus image est rendu', async () => {
  await call(req('/api/image', { body: { prompt: 'x' } }), env({ SUPABASE_SERVICE_ROLE_KEY: SECRET, AI: { run: async () => { throw new Error('panne'); } } }));
  assert.ok(calls.some((c) => c.url.endsWith('/rpc/bonus_release_image')));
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
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), env({ SUPABASE_SERVICE_ROLE_KEY: SECRET, AI: { run: async () => { throw new Error('you have used up your daily free allocation of 10,000 neurons'); } } }));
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
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), env({ SUPABASE_SERVICE_ROLE_KEY: SECRET, AI: { run: async () => ({ image: Buffer.from('<script>alert(1)</script>').toString('base64') }) } }));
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
  assert.equal((await call(req('/api/vision', { body: { image: `data:image/png;base64,${jpeg}` } }))).status, 400);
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
  const admin = env({ ADMIN_USER_IDS: 'x, user-1' });
  const st = await (await call(req('/api/admin/status', { method: 'GET' }), admin)).json();
  const by = Object.fromEntries(st.services.map((s) => [s.id, s]));
  assert.equal(st.strict_free, true);
  for (const id of ['huggingface', 'video-gen', 'music-gen']) { assert.equal(by[id].available, false, id); assert.equal(by[id].cost, 'paid'); }
  assert.equal(by['workers-ai-image'].available, true);
  assert.equal(by['gemini'].cost, 'conditional');
  assert.equal((await call(req('/api/hf-image', { body: { prompt: 'x' } }))).status, 404);
  assert.ok(!calls.some((c) => c.url.includes('huggingface')));
});

test('sans binding AI : service indisponible déclaré, pas de faux résultat', async () => {
  const e = env(); delete e.AI;
  const res = await call(req('/api/image', { body: { prompt: 'x' } }), e);
  assert.equal(res.status, 503);
  const st = await (await call(req('/api/status', { method: 'GET' }), e)).json();
  assert.equal(st.features.image, false);
  assert.equal(st.features.video, false);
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

const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const b64url = (s) => Buffer.from(s).toString('base64url');

test('aucune clé service_role ni JWT service dans le frontend (ui/) ni dans wrangler.jsonc', () => {
  const files = [...walk('ui').filter((f) => /\.(js|html|json|css|webmanifest)$/.test(f)), 'wrangler.jsonc'];
  for (const f of files) {
    const t = readFileSync(f, 'utf8');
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

test('traduction : langues vérifiées, résultat renvoyé', async () => {
  let input;
  const e = env({ AI_TRANSLATE_MODEL: '@cf/test/t', AI: { run: async (m, i) => { input = i; return { translated_text: 'Hello' }; } } });
  const res = await call(req('/api/translate', { body: { text: 'Bonjour', target: 'en' } }), e);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).translation, 'Hello');
  assert.deepEqual(input, { text: 'Bonjour', source_lang: 'fr', target_lang: 'en' });
  assert.equal((await call(req('/api/translate', { body: { text: 'x', target: 'xx' } }), e)).status, 400);
  assert.equal((await call(req('/api/translate', { body: { text: 'x'.repeat(2001), target: 'en' } }), e)).status, 400);
});

test('reconnaissance vocale : format audio vérifié par octets, taille bornée, texte renvoyé', async () => {
  const wav = Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45, 1, 2, 3]).toString('base64');
  const e = env({ AI_STT_MODEL: '@cf/test/s', AI: { run: async (m, i) => { assert.ok(Array.isArray(i.audio)); return { text: 'bonjour tout le monde' }; } } });
  const ok = await call(req('/api/stt', { body: { audio: `data:audio/wav;base64,${wav}` } }), e);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).text, 'bonjour tout le monde');
  assert.equal((await call(req('/api/stt', { body: { audio: `data:audio/wav;base64,${jpeg}` } }), e)).status, 400);
  assert.equal((await call(req('/api/stt', { body: { audio: 'https://x/y.wav' } }), e)).status, 400);
  const silent = env({ AI: { run: async () => ({ text: '' }) } });
  assert.equal((await call(req('/api/stt', { body: { audio: `data:audio/wav;base64,${wav}` } }), silent)).status, 422);
});

test('administration : réservée aux identifiants désignés côté serveur (404 pour les autres)', async () => {
  assert.equal((await call(req('/api/admin/status', { method: 'GET' }))).status, 404);
  assert.equal((await call(req('/api/admin/status', { method: 'GET' }), env({ ADMIN_USER_IDS: 'quelquun-d-autre' }))).status, 404);
  assert.equal((await call(req('/api/admin/status', { method: 'GET', auth: false }), env({ ADMIN_USER_IDS: 'user-1' }))).status, 401);
  const ok = await call(req('/api/admin/status', { method: 'GET' }), env({ ADMIN_USER_IDS: 'user-1', SUPABASE_SERVICE_ROLE_KEY: SECRET }));
  const t = await ok.text();
  assert.equal(ok.status, 200);
  assert.ok(!t.includes(SECRET));
  assert.equal(JSON.parse(t).secrets_present.service_role, true);
});

test('statut utilisateur : fonctionnalités seulement, sans fournisseur, modèle ni quota', async () => {
  const t = await (await call(req('/api/status', { method: 'GET' }))).text();
  assert.ok(JSON.parse(t).features.image === true);
  assert.ok(!/gemini|cloudflare|workers|hugging|supabase|flux|whisper|melo|m2m|@cf|neuron|quota|limit/i.test(t), t);
});

test('masquage : aucune réponse d’erreur ne contient de terme technique d’infrastructure', async () => {
  const TECH = /gemini|google|hugging|cloudflare|workers ai|supabase|postgres|deno|flux|whisper|neuron|@cf|stack|token|jeton|http \d|provider|fournisseur|modèle/i;
  const e = env({ RATE_LIMIT_PER_MINUTE: '1000' });
  const bad = [];
  const scenarios = [
    () => call(req('/api/chat', { body: { message: 'x' }, auth: false }), e),
    () => call(req('/api/image', { body: { prompt: 'x' } }), env({ RATE_LIMIT_PER_MINUTE: '1000', AI: { run: async () => { throw new Error('neurons exceeded Cloudflare Workers AI'); } } })),
    () => call(req('/api/image', { body: { prompt: 'x' } }), env({ RATE_LIMIT_PER_MINUTE: '1000', AI: { run: async () => { throw new Error('model @cf/x not found'); } } })),
    () => call(req('/api/image', { body: { prompt: 'x' } }), env({ RATE_LIMIT_PER_MINUTE: '1000', AI: { run: async () => ({ image: Buffer.from('nope').toString('base64') }) } })),
    () => { upstream.fn = () => Response.json({ error: 'Gemini HTTP 500 : google internal' }, { status: 502 }); return call(req('/api/chat', { body: { message: 'x' } }), e); },
    () => { upstream.fn = () => Response.json({ error: 'Gemini HTTP 429 : quota' }, { status: 429 }); return call(req('/api/chat', { body: { message: 'x' } }), e); },
    () => { upstream.fn = () => Response.json({ error: 'relation \"x\" violates', detail: 'postgres' }, { status: 500 }); return call(req('/api/agent-run', { body: { agent: 'a', task: 't' } }), e); },
    () => { upstream.fn = () => Response.json({ error: 'Publication impossible : aucune intégration officielle (Facebook…)' }, { status: 501 }); return call(req('/api/marketing', { body: { action: 'publish' } }), e); },
    () => { upstream.used = 99; return call(req('/api/image', { body: { prompt: 'x' } }), e); },
    () => { upstream.storageStatus = 500; return call(req('/api/image', { body: { prompt: 'x' } }), e); },
  ];
  for (const sc of scenarios) { upstream = {}; const r = await sc(); const t = await r.text(); if (r.status < 400) bad.push('statut inattendu ' + r.status); if (TECH.test(t)) bad.push(t); }
  assert.deepEqual(bad, []);
});

const pdf = Buffer.from('%PDF-1.4 test').toString('base64');
const okGemini = () => Response.json({ reply: 'Réponse Gemini', conversation_id: '11111111-1111-1111-1111-111111111111' });
test('ask : PDF transmis à Gemini avec le jeton utilisateur, champs recopiés un par un', async () => {
  upstream.fn = okGemini;
  const res = await call(req('/api/ask', { body: { task: 'pdf', mime: 'application/pdf', data: pdf, question: ' Résume ', evil: 'x' } }), env({ SUPABASE_SERVICE_ROLE_KEY: SECRET }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { reply: 'Réponse Gemini', conversation_id: '11111111-1111-1111-1111-111111111111' });
  const c = calls.find((x) => x.url.endsWith('/functions/v1/gemini-multimodal'));
  assert.deepEqual(JSON.parse(c.opts.body), { kind: 'pdf', mime: 'application/pdf', data: pdf, question: 'Résume' });
  assert.equal(c.opts.headers.Authorization, `Bearer ${JWT}`);
  assert.ok(!JSON.stringify(calls).includes(SECRET));
});
test('ask : validation (task, contenu PDF, image déguisée, base64, conversation_id)', async () => {
  const bad = (body) => call(req('/api/ask', { body })).then((r) => r.status);
  assert.equal(await bad({ task: 'video', data: pdf }), 400);
  assert.equal(await bad({ task: 'pdf', mime: 'application/pdf', data: png }), 400);
  assert.equal(await bad({ task: 'image', mime: 'image/png', data: jpeg }), 400);
  assert.equal(await bad({ task: 'image', mime: 'image/png', data: 'pas du base64 !' }), 400);
  assert.equal(await bad({ task: 'pdf', mime: 'application/pdf', data: pdf, conversation_id: "1' or 1=1" }), 400);
});
test('ask : image — si Gemini échoue, secours Workers AI ; la réponse ne révèle aucun moteur', async () => {
  upstream.fn = () => new Response('{"error":"Gemini HTTP 429 quota"}', { status: 429 });
  const res = await call(req('/api/ask', { body: { task: 'image', mime: 'image/png', data: png } }), env({ AI: { run: async () => ({ response: 'Un carré.' }) } }));
  assert.equal(res.status, 200);
  const t = await res.text();
  assert.equal(JSON.parse(t).reply, 'Un carré.');
  assert.ok(!/gemini|workers|cloudflare|@cf|model/i.test(t));
});
test('ask : PDF — aucun secours ; erreur Gemini masquée, quota => 429 public', async () => {
  upstream.fn = () => new Response('{"error":"Gemini HTTP 500 interne"}', { status: 500 });
  let res = await call(req('/api/ask', { body: { task: 'pdf', mime: 'application/pdf', data: pdf } }));
  assert.equal(res.status, 502);
  assert.ok(!/gemini|500|interne/i.test(await res.text()));
  upstream.fn = () => new Response('{}', { status: 429 });
  res = await call(req('/api/ask', { body: { task: 'pdf', mime: 'application/pdf', data: pdf } }));
  assert.equal(res.status, 429);
  assert.ok(!calls.some((x) => x.url.includes('/rest/v1/') && x.opts.method === 'POST' && /workers-ai/.test(String(x.opts.body))));
});
