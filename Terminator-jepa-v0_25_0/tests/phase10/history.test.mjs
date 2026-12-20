import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTerm, convPath, msgSearchPath, isUuid, toChatLog } from '../../ui/history.js';

const ID = '11111111-1111-1111-1111-111111111111';
test('historique : le terme est nettoyé (aucun caractère de contrôle du filtre)', () => {
  assert.equal(cleanTerm('a*b,c(d)e%f:"g\''), 'a b c d e f g');
  assert.equal(cleanTerm('x'.repeat(200)).length, 60);
  assert.equal(cleanTerm(null), '');
});
test('historique : injection dans le filtre impossible, ids non-UUID écartés', () => {
  const p = convPath('x),id.neq.0,(y', [ID, "1' or 1=1", 'abc']);
  assert.ok(p.includes(`id.in.(${ID})`));
  assert.ok(!p.includes('1%27') && !p.includes("1'"));
  assert.equal((p.match(/\(/g) || []).length, 2);
  assert.equal(convPath('', [ID]).includes('or='), false);
});
test('historique : recherche dans les messages et reprise d’une conversation', () => {
  assert.ok(msgSearchPath('lait').includes('ilike.*lait*'));
  assert.ok(isUuid(ID) && !isUuid('x'));
  assert.deepEqual(toChatLog([{ role: 'system', content: 's' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]), [{ role: 'user', text: 'a' }, { role: 'ai', text: 'b' }]);
});
