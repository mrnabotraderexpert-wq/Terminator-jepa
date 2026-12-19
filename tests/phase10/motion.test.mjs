import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chooseProfile, deviceCap, allow3d } from '../../ui/motion/profile.js';
import { FrameGovernor } from '../../ui/motion/governor.js';
import { startMotion } from '../../ui/motion/index.js';

const strong = { deviceMemory: 8, hardwareConcurrency: 8, webgl: true };

test('appareil puissant => rich, avec 3D', () => {
  const p = chooseProfile(strong);
  assert.equal(p, 'rich');
  assert.equal(allow3d(p, strong), true);
});
test('réduire les animations (système) => off, même avec force', () => {
  assert.equal(chooseProfile({ ...strong, prefersReducedMotion: true }, { motion: 'rich', force: true }), 'off');
});
test('choix utilisateur off => off', () => assert.equal(chooseProfile(strong, { motion: 'off' }), 'off'));
test('appareil faible ou économie de données => lite, sans 3D', () => {
  assert.equal(chooseProfile({ deviceMemory: 2, hardwareConcurrency: 8, webgl: true }), 'lite');
  assert.equal(chooseProfile({ ...strong, saveData: true }), 'lite');
  assert.equal(allow3d('lite', strong), false);
});
test('batterie faible hors charge => lite', () => {
  assert.equal(deviceCap({ ...strong, batteryLevel: 0.1, charging: false }), 'lite');
  assert.equal(deviceCap({ ...strong, batteryLevel: 0.1, charging: true }), 'rich');
});
test('sans WebGL => pas de rich', () => assert.equal(chooseProfile({ ...strong, webgl: false }), 'standard'));
test("le choix utilisateur ne dépasse pas l'appareil sans force", () => {
  const weak = { deviceMemory: 2, hardwareConcurrency: 2, webgl: false };
  assert.equal(chooseProfile(weak, { motion: 'rich' }), 'lite');
  assert.equal(chooseProfile(weak, { motion: 'rich', force: true }), 'rich');
});
test('gouverneur : baisse si lent, remonte après fenêtres stables, jamais sous lite', () => {
  const seen = [];
  const g = new FrameGovernor({ profile: 'rich', frames: 10, goodWindows: 2, onChange: (p) => seen.push(p) });
  for (let i = 0; i < 10; i++) g.record(40); // 25 fps
  assert.equal(g.profile, 'standard');
  for (let i = 0; i < 20; i++) g.record(40);
  assert.equal(g.profile, 'lite');
  for (let i = 0; i < 40; i++) g.record(40);
  assert.equal(g.profile, 'lite');
  for (let i = 0; i < 20; i++) g.record(16); // fluide : 2 fenêtres => remonte d'un cran
  assert.equal(g.profile, 'standard');
  assert.deepEqual(seen.slice(0, 2), ['standard', 'lite']);
});
test("le gouverneur ne touche jamais au profil 'off'", () => {
  const g = new FrameGovernor({ profile: 'off', cap: 'rich', frames: 5 });
  for (let i = 0; i < 50; i++) g.record(16);
  assert.equal(g.profile, 'off');
});
test('le CSS reprend exactement les durées de tokens.json', () => {
  const t = JSON.parse(readFileSync(new URL('../../ui/motion/tokens.json', import.meta.url)));
  const css = readFileSync(new URL('../../ui/motion/motion.css', import.meta.url), 'utf8');
  for (const [k, v] of Object.entries(t.durations)) assert.match(css, new RegExp(`--d-${k}:\\s*${v}ms`));
  for (const [k, v] of Object.entries(t.easings)) assert.ok(css.includes(`--e-${k}: ${v}`), k);
});
test('startMotion : applique data-motion et suit le réglage utilisateur (DOM simulé)', () => {
  const attrs = {}; const vars = {}; const store = {}; const events = [];
  const win = {
    navigator: { deviceMemory: 8, hardwareConcurrency: 8 },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    document: {
      documentElement: { setAttribute: (k, v) => (attrs[k] = v), style: { setProperty: (k, v) => (vars[k] = v) } },
      createElement: () => ({ getContext: () => ({}) }),
    },
    CustomEvent: class { constructor(n, i) { this.type = n; this.detail = i.detail; } },
    dispatchEvent: (e) => events.push(e),
  };
  const storage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) };
  const m = startMotion({ win, storage });
  assert.equal(attrs['data-motion'], 'rich');
  assert.equal(attrs['data-motion-3d'], 'on');
  m.setPreference('off');
  assert.equal(attrs['data-motion'], 'off');
  assert.equal(vars['--motion-scale'], '0');
  assert.equal(JSON.parse(store['terminator.motion']).motion, 'off');
  assert.equal(events.at(-1).detail.profile, 'off');
});
