// Studio Avatar : portrait + audio → vidéo parlante.
import { uploadRef, removeRef, enqueueGen, watchGen, tracked, describe, studioInfo } from './gen.js';
import { uploadFile, session } from './api.js';

export async function toWav16k(file) {
  const ctx = new AudioContext(); let buf;
  try { buf = await ctx.decodeAudioData(await file.arrayBuffer()); } finally { ctx.close(); }
  if (buf.duration > 30 || buf.duration < 0.5) throw new Error('L’audio doit durer entre 0,5 et 30 secondes.');
  const off = new OfflineAudioContext(1, Math.floor(buf.duration * 16000), 16000);
  const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  const v = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const tag = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); tag(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  pcm.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
  return { file: new File([v.buffer], 'voix.wav', { type: 'audio/wav' }), seconds: Math.ceil(pcm.length / 16000) };
}

export function avatarView({ h, shrinkToBlob, later }) {
  let image = '', audio = '', secs = 0, cost = 0;
  const msg = h('p', { class: 'note', role: 'status' }), price = h('p', { class: 'note' }), out = h('div', { class: 'out' });
  const go = h('button', { type: 'button', disabled: '' }, 'Créer la vidéo');
  const ok = h('input', { type: 'checkbox' }), text = h('textarea', { rows: 2, maxlength: 1000, placeholder: 'Indications (facultatif)', 'aria-label': 'Indications' });
  const thumb = h('img', { class: 'refthumb', alt: 'Portrait choisi', hidden: '' }), player = h('audio', { controls: '', class: 'gen', hidden: '' });
  const sync = () => { go.disabled = !(image && audio && ok.checked && cost); };
  ok.onchange = sync;
  const picker = (label, accept, onFile) => {
    const input = h('input', { type: 'file', accept, hidden: '' });
    input.onchange = async () => {
      const f = input.files[0]; input.value = ''; if (!f) return;
      msg.textContent = 'Envoi…';
      try { await onFile(f); msg.textContent = ''; } catch (e) { msg.textContent = e.message || 'Fichier illisible.'; }
      sync();
    };
    return h('div', { class: 'btnrow' }, h('button', { type: 'button', class: 'ghost', onclick: () => input.click() }, label), input);
  };
  const addImage = picker('+ Portrait', 'image/png,image/jpeg,image/webp', async (f) => {
    const s = await shrinkToBlob(f);
    const path = await uploadRef(new File([s.blob], 'ref.jpg', { type: 'image/jpeg' }));
    if (image) removeRef(image); image = path; thumb.src = s.thumb; thumb.hidden = false;
  });
  const addAudio = picker('+ Audio (30 s max)', 'audio/*', async (f) => {
    const w = await toWav16k(f), path = `${session().uid}/ref/${crypto.randomUUID()}.wav`;
    await uploadFile('creations', path, w.file);
    if (audio) removeRef(audio); audio = path; secs = w.seconds; cost = 0;
    player.src = URL.createObjectURL(w.file); player.hidden = false;
    const i = await studioInfo('avatar', secs);
    cost = i?.available ? i.credits : 0;
    price.textContent = cost ? `${secs} s : ${cost} crédits.` : 'Studio Avatar indisponible pour le moment.';
  });
  const ac = new AbortController(); later(() => ac.abort());
  const watch = (id) => {
    const line = h('p', { class: 'note' }, 'En file d’attente…'), box = h('div', { class: 'gencard' }, line); out.prepend(box);
    watchGen(id, { signal: ac.signal, onUpdate: (j) => {
      line.textContent = describe(j).text;
      if (j.url) box.append(h('video', { src: j.url, controls: '', class: 'gen' }), h('a', { class: 'abtn', href: j.url, download: 'terminator-avatar.mp4' }, 'Télécharger'));
    } }).catch((e) => { line.textContent = e.message; });
  };
  tracked('avatar').forEach((j) => watch(j.id));
  go.onclick = async () => {
    if (!confirm(`Créer l’avatar : ${cost} crédits pour ${secs} s. Confirmer ?`)) return;
    go.disabled = true;
    try {
      const d = await enqueueGen('avatar', text.value.trim().length >= 3 ? text.value.trim() : 'Personne qui parle face caméra', { image_path: image, audio_path: audio });
      watch(d.id); image = audio = ''; cost = 0; thumb.hidden = player.hidden = true; price.textContent = '';
    } catch (e) { msg.textContent = e.message; sync(); }
  };
  return [h('h2', {}, 'Avatar parlant'), h('div', { class: 'panel' }, addImage, thumb, addAudio, player, text,
    h('label', { class: 'note' }, ok, ' J’ai l’autorisation d’utiliser ce visage et cette voix.'), price, h('div', { class: 'btnrow' }, go), msg), out];
}
