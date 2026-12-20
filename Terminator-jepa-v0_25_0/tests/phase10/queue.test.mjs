import test from 'node:test';
import assert from 'node:assert/strict';
const mem = {}; globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
const { enqueue, flush, pending } = await import('../../ui/queue.js');
test('file d’attente : envoi dans l’ordre, erreur retirée, réseau coupé conservé', async () => {
  enqueue({ kind: 'image', prompt: 'a' }); enqueue({ kind: 'image', prompt: 'b' }); enqueue({ kind: 'music', prompt: 'c' }); assert.equal(pending(), 3);
  const seen = []; const r = await flush(async (j) => { seen.push(j.prompt); if (j.prompt === 'b') throw new Error('refus'); });
  assert.deepEqual(seen, ['a', 'b', 'c']); assert.equal(r.done, 2); assert.equal(r.failed.length, 1); assert.equal(pending(), 0);
  enqueue({ kind: 'image', prompt: 'x' }); enqueue({ kind: 'image', prompt: 'y' });
  const r2 = await flush(async () => { throw new TypeError('Failed to fetch'); }); assert.equal(r2.left, 2); assert.equal(pending(), 2);
  const r3 = await flush(async () => {}, () => false); assert.equal(r3.left, 2);
});
