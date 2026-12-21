import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle, checkTitle, displayTitle, fileName, extFor, filterRows, canShareFile, TITLE_MAX } from '../../ui/library.js';

test('titre : nettoyage, vide et trop long', () => {
  assert.equal(cleanTitle('  Mon \n  logo\t '), 'Mon logo');
  assert.equal(checkTitle('   ').ok, false);
  assert.equal(checkTitle(null).ok, false);
  assert.equal(checkTitle('a'.repeat(TITLE_MAX + 1)).ok, false);
  assert.deepEqual(checkTitle(' Affiche Tabaski '), { ok: true, value: 'Affiche Tabaski' });
});
test('titre affiché : nom choisi > description > type', () => {
  assert.equal(displayTitle({ title: 'Mon logo', prompt: 'x' }), 'Mon logo');
  assert.equal(displayTitle({ prompt: 'Un lion au coucher du soleil', kind: 'image' }), 'Un lion au coucher du soleil');
  assert.equal(displayTitle({ kind: 'music' }), 'Musique');
  assert.equal(displayTitle({}), 'Création');
});
test('extension : type MIME d’abord, puis type de création', () => {
  assert.equal(extFor('image', 'image/jpeg'), 'jpg');
  assert.equal(extFor('video', 'video/mp4; codecs=avc1'), 'mp4');
  assert.equal(extFor('music', ''), 'mp3');
  assert.equal(extFor('x', 'application/zip'), 'bin');
});
test('nom de fichier sûr (accents, symboles, longueur)', () => {
  const n = fileName({ id: 'abcdef12-0000', kind: 'image', title: 'Été à Bamako / affiche <1>!' }, 'image/png');
  assert.equal(n, 'ete-a-bamako-affiche-1-abcdef.png');
  assert.match(fileName({ id: 'zz', kind: 'voice', title: '???' }, ''), /^creation-zz\.mp3$/);
  assert.ok(fileName({ id: 'a', kind: 'image', title: 'x'.repeat(80) }, 'image/webp').length <= 40 + 1 + 6 + 5);
});
test('filtre par type', () => {
  const rows = [{ kind: 'image' }, { kind: 'video' }, { kind: 'image' }];
  assert.equal(filterRows(rows, 'all').length, 3);
  assert.equal(filterRows(rows, 'image').length, 2);
  assert.equal(filterRows(rows, 'voice').length, 0);
});
test('partage de fichier : seulement si le système l’accepte', () => {
  const f = {};
  assert.equal(canShareFile({ share() {}, canShare: () => true }, f), true);
  assert.equal(canShareFile({ share() {}, canShare: () => false }, f), false);
  assert.equal(canShareFile({ share() {} }, f), false);
  assert.equal(canShareFile(undefined, f), false);
  assert.equal(canShareFile({ share() {}, canShare() { throw new Error('x'); } }, f), false);
});
