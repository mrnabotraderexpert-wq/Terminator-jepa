import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { STATE, EVERY, everyLabel, clip, canCancel, canDecide, failLabel, autoError, SCHEDULE_STATUS } from '../../ui/automation.js';
import { SCREENS } from '../../ui/screens.js';
import { parseHash } from '../../ui/router.js';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('chaque statut serveur a un état visuel', () => {
  for (const s of ['pending', 'planning', 'running', 'waiting_validation', 'done', 'failed', 'cancelled']) assert.ok(STATE[s], s);
});
test('fréquences : bornes acceptées par la base (60 à 10080 minutes)', () => {
  for (const [m] of EVERY) assert.ok(m >= 60 && m <= 10080);
  assert.equal(everyLabel(1440), 'Chaque jour');
  assert.equal(everyLabel(90), 'Toutes les 90 min');
});
test('annuler / valider : seulement dans les bons états', () => {
  assert.ok(canCancel('pending') && canCancel('running') && canCancel('planning'));
  assert.ok(!canCancel('done') && !canCancel('waiting_validation'));
  assert.ok(canDecide('waiting_validation') && !canDecide('done'));
});
test('clip : espaces réduits, coupe avec ellipse, valeurs vides sûres', () => {
  assert.equal(clip('  a   b  ', 10), 'a b');
  assert.equal(clip('abcdefghij', 5), 'abcd…');
  assert.equal(clip(null, 5), '');
});
test('erreurs : codes serveur traduits, texte technique jamais affiché', () => {
  assert.match(autoError(new Error('automation_off')), /désactivée/);
  assert.match(autoError(Object.assign(new Error('Limite quotidienne atteinte pour ce type de création.'), { code: 'daily_quota' })), /tâches/);
  assert.match(autoError(new Error('too_many_waiting')), /validation/);
  assert.match(autoError(new Error('some_unknown_code')), /Une erreur est survenue/);
  assert.match(autoError(undefined), /Une erreur est survenue/);
  assert.equal(autoError(new Error('Session expirée : reconnecte-toi.')), 'Session expirée : reconnecte-toi.');
});
test('échecs : libellés neutres, nouvelle tentative signalée', () => {
  assert.match(failLabel('provider_quota'), /Limite/);
  assert.match(failLabel('transient', true), /Nouvelle tentative/);
  assert.equal(failLabel('inconnu'), 'Échec de l’exécution.');
  for (const v of [...Object.values(SCHEDULE_STATUS), failLabel('provider_quota'), failLabel('model_error')]) assert.ok(!/gemini|google|supabase|http/i.test(v), v);
});
test('l’écran Automatisation est routé, listé dans « Plus » et dans le service worker', () => {
  assert.ok(SCREENS.some((s) => s.id === 'automatisation'));
  assert.equal(parseHash('#/automatisation'), 'automatisation');
  const app = read('ui/app.js');
  assert.match(app, /automatisation: automationView/);
  assert.match(app, /'agents', 'automatisation'/);
  assert.match(read('ui/sw.js'), /'automation\.js'/);
});
test('toutes les fonctions SQL appelées par l’écran existent dans les migrations et sont accordées à authenticated', () => {
  const sql = readdirSync(new URL('supabase/migrations/', root)).map((f) => read(`supabase/migrations/${f}`)).join('\n');
  const used = [...read('ui/app.js').matchAll(/rpc\('(agent_[a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(used.length >= 9);
  for (const f of new Set(used)) {
    assert.match(sql, new RegExp(`create function public\\.${f}\\(`), `fonction absente : ${f}`);
    assert.match(sql, new RegExp(`grant execute on function public\\.${f}\\([^)]*\\) to authenticated`), `droit manquant : ${f}`);
  }
});
test('l’Edge Function agent-tick n’appelle que des fonctions accordées à service_role', () => {
  const fn = read('supabase/functions/agent-tick/index.ts');
  const sql = readdirSync(new URL('supabase/migrations/', root)).map((f) => read(`supabase/migrations/${f}`)).join('\n');
  const called = [...fn.matchAll(/rpc\("([a-z_]+)"/g)].map((m) => m[1]);
  assert.ok(called.includes('agent_claim') && called.includes('agent_complete'));
  for (const f of new Set(called)) assert.match(sql, new RegExp(`grant execute on function public\\.${f}\\([^)]*\\) to service_role`), `service_role sans droit : ${f}`);
});

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
function pngSize(rel) {
  const b = readFileSync(new URL(rel, root));
  assert.equal(b.subarray(1, 4).toString(), 'PNG', rel);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}
test('icône Android : toutes les densités présentes, aux bonnes tailles', () => {
  for (const [d, k] of Object.entries(DENSITIES)) {
    const base = Math.round(48 * k); const fg = Math.round(108 * k);
    assert.deepEqual(pngSize(`android-res/mipmap-${d}/ic_launcher.png`), [base, base]);
    assert.deepEqual(pngSize(`android-res/mipmap-${d}/ic_launcher_round.png`), [base, base]);
    assert.deepEqual(pngSize(`android-res/mipmap-${d}/ic_launcher_foreground.png`), [fg, fg]);
  }
});
test('icône Android : icône adaptative et couleur de fond définies', () => {
  for (const n of ['ic_launcher', 'ic_launcher_round']) {
    const x = read(`android-res/mipmap-anydpi-v26/${n}.xml`);
    assert.match(x, /<adaptive-icon/); assert.match(x, /@color\/ic_launcher_background/); assert.match(x, /@mipmap\/ic_launcher_foreground/);
  }
  assert.match(read('android-res/values/ic_launcher_background.xml'), /name="ic_launcher_background">#[0-9A-Fa-f]{6}</);
});
test('icône web : tailles du manifeste exactes', () => {
  assert.deepEqual(pngSize('ui/icons/icon-192.png'), [192, 192]);
  assert.deepEqual(pngSize('ui/icons/icon-512.png'), [512, 512]);
  assert.deepEqual(pngSize('ui/icons/icon-maskable-512.png'), [512, 512]);
  assert.deepEqual(pngSize('ui/icons/apple-touch-icon.png'), [180, 180]);
  const m = JSON.parse(read('ui/manifest.webmanifest'));
  assert.ok(m.icons.some((i) => i.purpose === 'maskable' && existsSync(new URL(`ui/${i.src}`, root))));
});
test('le workflow APK copie les ressources d’icône dans le projet Android, avant la compilation', () => {
  for (const f of ['.github/workflows/apk-debug.yml', 'apk-debug.yml.txt']) {
    const y = read(f);
    const copy = y.indexOf('cp -r android-res/. android/app/src/main/res/');
    assert.ok(copy > y.indexOf('npx cap add android'), f);
    assert.ok(copy < y.indexOf('assembleDebug'), f);
  }
});

test('musique longue : durées proposées jusqu’à 3 min 45 s, la base les accepte', () => {
  const app = read('ui/app.js');
  const opts = [...app.match(/const MUSIC_OPTS = (\[\[.*\]\]);/)[1].matchAll(/\[(\d+),/g)].map((m) => Number(m[1]));
  assert.deepEqual(opts, [10, 30, 60, 120, 180, 225]);
  const sql = read('supabase/migrations/20261220140000_music_long_duration.sql');
  assert.match(sql, /v_secs > 225/);
  assert.match(sql, /long_music_off/);
  assert.match(read('ui/api.js'), /long_music_off/);
  assert.match(read('supabase/functions/gen-paid/core.ts'), /MAX_MUSIC_SECONDS = 225/);
});

import { actionKey, canApproveAction, canSendAction, canCancelAction, actionPreview, buildActionParams, actionSummary, actionFail } from '../../ui/automation.js';
test('actions : une demande non validée à temps apparaît expirée et n’est plus approuvable', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const fresh = { status: 'pending_approval', expires_at: '2026-12-22T12:00:00Z' };
  const old = { status: 'pending_approval', expires_at: '2026-12-20T11:59:00Z' };
  assert.equal(actionKey(fresh, now), 'pending_approval'); assert.equal(actionKey(old, now), 'expired');
  assert.ok(canApproveAction(fresh, now)); assert.ok(!canApproveAction(old, now));
  assert.ok(canSendAction({ status: 'approved' })); assert.ok(!canSendAction({ status: 'sent' }));
  assert.ok(canCancelAction({ status: 'approved' }, now)); assert.ok(!canCancelAction({ status: 'sent' }, now));
});
test('actions : le contenu exact est montré avant validation ; seuls les champs du connecteur sont envoyés', () => {
  assert.match(actionPreview({ connector: 'email', params: { to: 'a@b.co', subject: 'Sujet', body: 'Corps' } }), /À : a@b\.co\nObjet : Sujet\n\nCorps/);
  assert.equal(actionPreview({ connector: 'telegram', params: { text: 'Salut' } }), 'Salut');
  assert.deepEqual(buildActionParams('telegram', { text: ' x ', to: 'pirate@x.co' }), { text: 'x' });
  assert.deepEqual(buildActionParams('email', { to: ' a@b.co ', subject: 's', body: 'b', cc: 'z' }), { to: 'a@b.co', subject: 's', body: 'b' });
  assert.match(actionSummary('email', { to: 'a@b.co', subject: 'Sujet' }), /a@b\.co/);
});
test('actions : messages publics sans terme technique', () => {
  for (const c of ['not_configured', 'daily_cap', 'provider_quota', 'transient', 'not_authorized', 'rejected', 'interrupted', 'zzz']) assert.ok(!/resend|telegram bot|slack|webhook|api|token|http|secret|supabase/i.test(actionFail(c)), c);
  for (const c of ['not_configured', 'too_many_pending', 'bad_params', 'daily_cap']) assert.ok(!/^[a-z_]+$/.test(autoError({ message: c })), c);
});
test('actions : aucun secret ni adresse de fournisseur dans l’interface ; approbation avant envoi', () => {
  const files = readdirSync(new URL('ui/', root)).filter((f) => /\.(js|html)$/.test(f));
  for (const f of files) assert.ok(!/RESEND_API_KEY|TELEGRAM_BOT_TOKEN|SLACK_WEBHOOK_URL|hooks\.slack\.com|api\.telegram\.org|api\.resend\.com/.test(read(`ui/${f}`)), f);
  const app = read('ui/app.js');
  assert.ok(app.indexOf("rpc('action_decide', { p_id: a.id, p_approve: true })") < app.indexOf("await send(a.id)"));
  assert.match(app, /=== 'approved'\) await send/);
});
