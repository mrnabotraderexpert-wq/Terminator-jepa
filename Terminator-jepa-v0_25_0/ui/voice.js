export const MAX_RECORD_MS = 60000;
export const MAX_AUDIO_BYTES = 2_500_000;

export function normalizeAudioDataUrl(dataUrl) {
  const m = /^data:(audio\/[a-z0-9.+-]+)(?:;[^,;]*)*;base64,(.+)$/is.exec(String(dataUrl || ''));
  return m ? `data:${m[1].toLowerCase()};base64,${m[2]}` : null;
}

const blobToDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('lecture')); r.readAsDataURL(blob); });

export const micSupported = () => !!(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder);

export async function startRecording() {
  if (!micSupported()) throw new Error('Le micro n’est pas disponible sur cet appareil.');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { throw new Error('Micro indisponible. Autorisez l’accès au micro dans les réglages.'); }
  const rec = new MediaRecorder(stream); const chunks = [];
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  const done = new Promise((res) => { rec.onstop = res; });
  rec.start();
  const timer = setTimeout(() => { if (rec.state === 'recording') rec.stop(); }, MAX_RECORD_MS);
  const release = () => { clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); };
  return {
    stop: async () => {
      if (rec.state === 'recording') rec.stop();
      await done; release();
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      if (!blob.size) throw new Error('Aucun son enregistré.');
      if (blob.size > MAX_AUDIO_BYTES) throw new Error('Enregistrement trop long. Réessayez avec un message plus court.');
      const url = normalizeAudioDataUrl(await blobToDataUrl(blob));
      if (!url) throw new Error('Format audio non pris en charge.');
      return url;
    },
    cancel: () => { try { if (rec.state === 'recording') rec.stop(); } catch {  } release(); },
  };
}
