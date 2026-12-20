import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAudioDataUrl, MAX_AUDIO_BYTES } from '../../ui/voice.js';

test('voix : les paramètres « ;codecs=opus » sont retirés (le Worker les refuse)', () => {
  assert.equal(normalizeAudioDataUrl('data:audio/webm;codecs=opus;base64,AAAA'), 'data:audio/webm;base64,AAAA');
  assert.equal(normalizeAudioDataUrl('data:audio/ogg;base64,QUJD'), 'data:audio/ogg;base64,QUJD');
});
test('voix : tout ce qui n’est pas de l’audio base64 est rejeté', () => {
  for (const bad of ['', null, 'data:text/html;base64,AAAA', 'data:audio/webm,AAAA', 'http://x/y.webm', 'data:video/mp4;base64,AAAA']) assert.equal(normalizeAudioDataUrl(bad), null);
});
test('voix : la limite côté interface ne dépasse pas celle du Worker', () => assert.equal(MAX_AUDIO_BYTES, 2_500_000));
