/* Montage dans le navigateur : images (+ audio) -> vidéo, enregistrée en temps réel avec MediaRecorder. Aucun serveur, aucun service payant. */
export async function renderSlideshow({ images, seconds = 3, fade = 0.5, title = '', width = 1280, height = 720, audio = null, fps = 25, onProgress = () => {} }) {
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) throw new Error('Cet appareil ne sait pas enregistrer de vidéo (MediaRecorder absent).');
  if (!images || !images.length) throw new Error('Choisis au moins une image.');
  const bmps = await Promise.all(images.map((b) => createImageBitmap(b)));
  const cv = document.createElement('canvas'); cv.width = width; cv.height = height; const g = cv.getContext('2d');
  const stream = cv.captureStream(fps); let actx = null; let startAudio = () => {};
  if (audio) {
    actx = new AudioContext(); const buf = await actx.decodeAudioData(await audio.arrayBuffer());
    const src = actx.createBufferSource(); src.buffer = buf; const dst = actx.createMediaStreamDestination(); src.connect(dst);
    dst.stream.getAudioTracks().forEach((t) => stream.addTrack(t)); startAudio = () => src.start();
  }
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise((res) => { rec.onstop = res; });
  const cover = (bm, a) => { const r = Math.max(width / bm.width, height / bm.height); const w = bm.width * r; const h = bm.height * r; g.globalAlpha = a; g.drawImage(bm, (width - w) / 2, (height - h) / 2, w, h); g.globalAlpha = 1; };
  const total = bmps.length * seconds; const t0 = performance.now();
  rec.start(); startAudio();
  await new Promise((res) => {
    const tick = () => {
      const t = (performance.now() - t0) / 1000; if (t >= total) return res();
      const i = Math.min(bmps.length - 1, Math.floor(t / seconds)); const local = t - i * seconds;
      g.fillStyle = '#000'; g.fillRect(0, 0, width, height);
      if (i > 0 && local < fade) { cover(bmps[i - 1], 1); cover(bmps[i], local / fade); } else cover(bmps[i], 1);
      if (title) { g.font = `700 ${Math.round(height / 16)}px system-ui, sans-serif`; g.textAlign = 'center'; g.shadowColor = '#000'; g.shadowBlur = 12; g.fillStyle = '#fff'; g.fillText(title, width / 2, height - height / 12, width * 0.9); g.shadowBlur = 0; }
      onProgress(t / total); setTimeout(tick, 1000 / fps);
    };
    tick();
  });
  rec.stop(); await stopped; if (actx) actx.close(); bmps.forEach((b) => b.close && b.close());
  const blob = new Blob(chunks, { type: (mime || 'video/webm').split(';')[0] });
  if (!blob.size) throw new Error('La vidéo produite est vide.');
  return blob;
}
