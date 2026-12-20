import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { SCREENS, NAV } from '../../ui/screens.js';
import { parseHash, getScreen } from '../../ui/router.js';

const ui = (p) => new URL(`../../ui/${p}`, import.meta.url);
const read = (p) => readFileSync(ui(p), 'utf8');

test('les écrans existent, ids uniques', () => {
  assert.equal(SCREENS.length, 21);
  assert.equal(new Set(SCREENS.map((s) => s.id)).size, 21);
});
test('la navigation ne pointe que vers des écrans existants', () => NAV.forEach((id) => assert.equal(getScreen(id).id, id)));
test('routeur : valide, inconnu, vide et tentative d’injection => accueil sûr', () => {
  assert.equal(parseHash('#/chat'), 'chat');
  assert.equal(parseHash('#/chat?x=1'), 'chat');
  for (const bad of ['', '#', '#/inconnu', '#/<script>alert(1)</script>', undefined]) assert.equal(parseHash(bad), 'accueil');
});
test('manifest PWA valide et icônes présentes', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.display, 'standalone');
  for (const i of m.icons) assert.ok(existsSync(ui(i.src)), i.src);
  assert.ok(m.icons.some((i) => i.sizes === '192x192') && m.icons.some((i) => i.sizes === '512x512'));
});
test('le service worker met en cache uniquement des fichiers qui existent', () => {
  const list = [...read('sw.js').matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((f) => /\.\w+$/.test(f) && !f.startsWith('terminator'));
  assert.ok(list.length >= 10);
  for (const f of list) assert.ok(existsSync(ui(f)), f);
});
test('index.html référence des fichiers existants et le motion est chargé avant l’app', () => {
  const html = read('index.html');
  for (const m of html.matchAll(/(?:href|src)="([^"#]+)"/g)) assert.ok(existsSync(ui(m[1])), m[1]);
  assert.ok(html.indexOf('motion/motion.css') < html.indexOf('app.css'));
});
test('aucune dépendance externe : pas d’URL http(s) dans l’interface', () => {
  for (const f of ['index.html', 'app.js', 'app.css', 'sw.js', 'router.js', 'screens.js', 'viz/robot.js', 'viz/agents.js', 'automation.js']) assert.ok(!/https?:\/\//.test(read(f)), f);
});
import { readdirSync } from 'node:fs';
test('le service worker liste TOUS les fichiers de l’interface (hors-ligne complet)', () => {
  const listed = new Set([...read('sw.js').matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const all = readdirSync(ui(''), { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
    .map((d) => `${d.parentPath.replace(/\\/g, '/').replace(/.*\/ui\/?/, '')}${d.parentPath.replace(/\\/g, '/').match(/\/ui$/) ? '' : '/'}${d.name}`.replace(/^\//, ''));
  for (const f of all) if (f !== 'sw.js') assert.ok(listed.has(f), `manquant dans sw.js : ${f}`);
});
test('le cache du service worker suit le fichier VERSION', () => {
  const v = readFileSync(new URL('../../VERSION', import.meta.url), 'utf8').trim();
  assert.ok(read('sw.js').includes(`terminator-ui-v${v}`));
});
test('CSP stricte présente, sans inline script/style ni gestionnaire en ligne', () => {
  const html = read('index.html');
  assert.match(html, /Content-Security-Policy/);
  assert.ok(!/unsafe-inline|unsafe-eval/.test(html));
  assert.ok(!/<script(?![^>]*src=)/.test(html) && !/\son\w+=|style=/.test(html));
  assert.ok(!/setAttribute\(\s*'style'|style:\s*`/.test(read('app.js')));
});
