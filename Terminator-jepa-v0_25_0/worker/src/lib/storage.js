import { HttpError } from './http.js';

export function b64ToBytes(b64) {
  if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) throw new HttpError(502, 'unprocessable_result', 'Votre demande n’a pas pu être traitée.');
  const bin = atob(b64.replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function sniff(bytes) {
  const b = bytes;
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { mime: 'image/webp', ext: 'webp' };
  if (b.length > 3 && ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0))) return { mime: 'audio/mpeg', ext: 'mp3' };
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45) return { mime: 'audio/wav', ext: 'wav' };
  if (b.length > 4 && b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return { mime: 'audio/ogg', ext: 'ogg' };
  if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { mime: 'audio/webm', ext: 'webm' };
  if (b.length > 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return { mime: 'audio/mp4', ext: 'm4a' };
  if (b.length > 4 && b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) return { mime: 'audio/flac', ext: 'flac' };
  return null;
}

export async function storeAndSign(env, user, bytes, kinds) {
  const type = sniff(bytes);
  if (!type || !kinds.includes(type.mime)) throw new HttpError(502, 'unprocessable_result', 'Votre demande n’a pas pu être traitée.');
  const id = crypto.randomUUID();
  const path = `${user.id}/${id}.${type.ext}`;
  const h = { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${user.token}` };
  const up = await fetch(`${env.SUPABASE_URL}/storage/v1/object/creations/${path}`, { method: 'POST', headers: { ...h, 'Content-Type': type.mime }, body: bytes }).catch(() => null);
  if (!up?.ok) throw new HttpError(502, 'storage_failed', 'Votre création n’a pas pu être enregistrée. Veuillez réessayer.');
  const sg = await fetch(`${env.SUPABASE_URL}/storage/v1/object/sign/creations/${path}`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 3600 }) }).catch(() => null);
  const d = sg?.ok ? await sg.json().catch(() => ({})) : {};
  return { id, path, mime: type.mime, url: d.signedURL ? `${env.SUPABASE_URL}/storage/v1${d.signedURL}` : null };
}
