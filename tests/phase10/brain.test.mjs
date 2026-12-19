import test from 'node:test';
import assert from 'node:assert/strict';
import { drawBrain, BRAIN_STATES, setBrain, brainState, trackBrain } from '../../ui/viz/brain.js';

const ctx = new Proxy({}, { get: (t, k) => (k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
test('le cerveau se dessine dans chaque état sans erreur', () => {
  for (const s of Object.keys(BRAIN_STATES)) for (const detail of ['high', 'low']) drawBrain(ctx, 200, 200, 1.5, s, { detail });
});
test('l’état suit une opération réelle : travail, vérification, erreur', async () => {
  await trackBrain('generation', async () => { assert.equal(brainState(), 'generation'); });
  assert.equal(brainState(), 'verification');
  await assert.rejects(trackBrain('reflexion', async () => { throw new Error('x'); }));
  assert.equal(brainState(), 'erreur');
  setBrain('inconnu'); assert.equal(brainState(), 'erreur');
});
