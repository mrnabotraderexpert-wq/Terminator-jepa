import test from 'node:test';
import assert from 'node:assert/strict';
import { validateJepaFrame, validateAgentsState } from '../../ui/data/contract.js';
import { jepaFrame, agentsState, lossAt } from '../../ui/data/demo.js';
import { demoSource, liveSource } from '../../ui/data/source.js';

test('300 trames de démonstration JEPA et d’agents respectent le contrat', () => {
  for (let s = 0; s <= 300; s++) {
    assert.deepEqual(validateJepaFrame(jepaFrame(s)).errors, [], `jepa ${s}`);
    assert.deepEqual(validateAgentsState(agentsState(s)).errors, [], `agents ${s}`);
  }
});
test('la démonstration est toujours étiquetée « demo »', () => {
  assert.equal(jepaFrame(5).mode, 'demo'); assert.equal(agentsState(5).mode, 'demo'); assert.equal(demoSource().mode, 'demo');
});
test('la perte est calculée depuis les points et diminue avec l’apprentissage simulé', () => {
  const f = jepaFrame(10);
  const mse = f.predicted.reduce((a, p, i) => a + (p[0] - f.target[i][0]) ** 2 + (p[1] - f.target[i][1]) ** 2, 0) / f.predicted.length;
  assert.ok(Math.abs(mse - f.loss) < 1e-12);
  assert.ok(lossAt(0) > 10 * lossAt(100));
});
test('le contrat rejette les trames JEPA invalides', () => {
  const ok = jepaFrame(1);
  for (const bad of [null, {}, { ...ok, mode: 'x' }, { ...ok, loss: -1 }, { ...ok, loss: NaN }, { ...ok, emaTau: 1 },
    { ...ok, predicted: ok.predicted.slice(1) }, { ...ok, context: [[0, 9]] }, { ...ok, lossHistory: ['a'] }]) {
    assert.equal(validateJepaFrame(bad).ok, false);
  }
});
test('le contrat rejette les états d’agents invalides', () => {
  const ok = agentsState(3); const a0 = ok.agents[0];
  const cases = [null, { ...ok, agents: [] }, { ...ok, agents: [a0, { ...a0 }] }, { ...ok, agents: [{ ...a0, status: 'inconnu' }] },
    { ...ok, agents: [{ ...a0, progress: 2 }] }, { ...ok, messages: [{ from: 'x', to: 'principal' }] },
    { ...ok, validations: [{ id: 'v-1', agent: 'principal', risk: 4, text: 't' }] }, { ...ok, agents: [{ ...a0, id: '<img>' }] }];
  for (const bad of cases) assert.equal(validateAgentsState(bad).ok, false);
});
test('liveSource : accepte du réel valide, refuse démo déguisée, données invalides et erreurs HTTP', async () => {
  const live = (o) => ({ ...o, mode: 'live' });
  const mk = (jepa, agents, ok = true) => async (url) => ({ ok, status: ok ? 200 : 503, json: async () => (url.endsWith('/jepa/frame') ? jepa : agents) });
  const good = await liveSource(mk(live(jepaFrame(2)), live(agentsState(2))), 'http://127.0.0.1:8000').next();
  assert.equal(good.jepa.mode, 'live');
  await assert.rejects(liveSource(mk(jepaFrame(2), live(agentsState(2))), 'x').next(), /live/);
  await assert.rejects(liveSource(mk(live({ ...jepaFrame(2), loss: -5 }), live(agentsState(2))), 'x').next(), /invalides/);
  await assert.rejects(liveSource(mk({}, {}, false), 'x').next(), /HTTP 503/);
});
import { readFileSync } from 'node:fs';
test('abréviations des agents sur le graphe : uniques', () => {
  const src = readFileSync(new URL('../../ui/viz/agents.js', import.meta.url), 'utf8');
  const map = [...src.match(/const ABBR = \{([^}]+)\}/)[1].matchAll(/(\w+): '(\w\w)'/g)].map((m) => [m[1], m[2]]);
  assert.equal(new Set(map.map((m) => m[1])).size, map.length);
  assert.equal(new Set(map.map((m) => m[0])).size, map.length);
  for (const a of agentsState(0).agents) assert.ok(map.some((m) => m[0] === a.id), a.id);
});
