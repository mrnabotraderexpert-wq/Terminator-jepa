// Bibliothèque : logique pure (nom, titre, filtres, partage) — testée sans navigateur.
export const KIND_LABEL = { image: 'Image', voice: 'Voix', avatar: 'Avatar', music: 'Musique', video: 'Vidéo' };
export const FILTERS = [['all', 'Tout'], ['image', 'Images'], ['video', 'Vidéos'], ['music', 'Musiques'], ['voice', 'Voix'], ['avatar', 'Avatars']];
const EXT = { image: 'png', video: 'mp4', music: 'mp3', voice: 'mp3', avatar: 'mp4' };
const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/mp4': 'm4a' };
export const TITLE_MAX = 80;

export const cleanTitle = (t) => String(t ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
export function checkTitle(t) {
  const c = cleanTitle(t);
  if (!c) return { ok: false, error: 'Le nom ne peut pas être vide.' };
  if (c.length > TITLE_MAX) return { ok: false, error: `Le nom est limité à ${TITLE_MAX} caractères.` };
  return { ok: true, value: c };
}
// Titre affiché : le nom choisi, sinon le début de la description, sinon le type.
export const displayTitle = (g) => cleanTitle(g.title) || cleanTitle(g.prompt).slice(0, 60) || KIND_LABEL[g.kind] || 'Création';
export const extFor = (kind, mime) => MIME_EXT[String(mime || '').split(';')[0].trim().toLowerCase()] || EXT[kind] || 'bin';
// Nom de fichier sûr pour Android : lettres, chiffres, tirets.
export function fileName(g, mime) {
  const base = displayTitle(g).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'creation';
  return `${base}-${String(g.id || '').slice(0, 6)}.${extFor(g.kind, mime)}`;
}
export const filterRows = (rows, f) => (f === 'all' || !f ? rows : rows.filter((r) => r.kind === f));
// Partage : le fichier lui-même si le système l'accepte, sinon rien (pas de lien qui expire en 1 h).
export function canShareFile(nav, file) {
  try { return !!(nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })); } catch { return false; }
}
