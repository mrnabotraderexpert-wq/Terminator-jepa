import test from 'node:test';
import assert from 'node:assert/strict';
import { configured, buildRequest, classify, isUuid } from '../../supabase/functions/connector-run/core.ts';

const ENV = { RESEND_API_KEY: 're_SECRETKEY123', EMAIL_FROM: 'JEPA <jepa@exemple.org>', TELEGRAM_BOT_TOKEN: '123456:ABC-SECRETTOKEN', TELEGRAM_CHAT_ID: '987654321', SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T000/B000/SECRETPART' };

test('connecteurs : configuré seulement si tous les secrets requis sont valides', () => {
  for (const c of ['email', 'telegram', 'slack']) assert.equal(configured(c, ENV), true);
  assert.equal(configured('email', { ...ENV, EMAIL_FROM: '' }), false);
  assert.equal(configured('email', { ...ENV, RESEND_API_KEY: '  ' }), false);
  assert.equal(configured('telegram', { ...ENV, TELEGRAM_CHAT_ID: 'abc' }), false);
  assert.equal(configured('telegram', { ...ENV, TELEGRAM_BOT_TOKEN: undefined }), false);
  assert.equal(configured('slack', { ...ENV, SLACK_WEBHOOK_URL: 'https://evil.example/hooks/services/T000/B000/XXXXXXXX' }), false);
  assert.equal(configured('slack', { ...ENV, SLACK_WEBHOOK_URL: 'http://hooks.slack.com/services/T000/B000/XXXXXXXX' }), false);
  assert.equal(configured('sms', ENV), false);
});

test('e-mail : requête exacte, un seul destinataire, texte brut, clé dans l’en-tête seulement', () => {
  const r = buildRequest('email', { to: 'moi@exemple.org', subject: 'Sujet', body: 'Corps <b>non interprété</b>' }, ENV);
  assert.equal(r.url, 'https://api.resend.com/emails');
  assert.equal(r.init.headers.Authorization, 'Bearer re_SECRETKEY123');
  assert.deepEqual(JSON.parse(r.init.body), { from: 'JEPA <jepa@exemple.org>', to: ['moi@exemple.org'], subject: 'Sujet', text: 'Corps <b>non interprété</b>' });
  assert.ok(!r.init.body.includes('SECRETKEY'));
});

test('telegram et slack : texte seul, destination imposée par les secrets (jamais par l’agent)', () => {
  const t = buildRequest('telegram', { text: 'Bonjour', chat_id: '1', url: 'https://x.example' }, ENV);
  assert.ok(t.url.startsWith('https://api.telegram.org/bot123456:ABC-SECRETTOKEN/'));
  assert.deepEqual(JSON.parse(t.init.body), { chat_id: '987654321', text: 'Bonjour', disable_web_page_preview: true });
  const s = buildRequest('slack', { text: 'Salut', url: 'https://evil.example' }, ENV);
  assert.equal(s.url, ENV.SLACK_WEBHOOK_URL);
  assert.deepEqual(JSON.parse(s.init.body), { text: 'Salut' });
});

test('aucune requête sans configuration ni paramètres valides', () => {
  assert.equal(buildRequest('email', { to: 'a@b.co', subject: 's', body: 'b' }, {}), null);
  assert.equal(buildRequest('telegram', { text: '' }, ENV), null);
  assert.equal(buildRequest('email', { to: 'a@b.co', subject: 3, body: 'b' }, ENV), null);
  assert.equal(buildRequest('webhook', { text: 'x' }, ENV), null);
});

test('codes publics : classement des réponses du fournisseur', () => {
  assert.equal(classify(429), 'provider_quota'); assert.equal(classify(503), 'transient'); assert.equal(classify(408), 'transient');
  assert.equal(classify(401), 'not_authorized'); assert.equal(classify(403), 'not_authorized'); assert.equal(classify(422), 'rejected');
  assert.ok(isUuid('11111111-1111-1111-1111-111111111111')); assert.ok(!isUuid("x' or 1=1")); assert.ok(!isUuid(null));
});
