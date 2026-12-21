// Bonus quotidiens : l'éligibilité et le décompte sont calculés par le serveur.
import { rpc, callFunction } from './api.js';

export const bonusStatus = () => rpc('bonus_status', {});
export const offered = (b, seconds) => !!b && b.left > 0 && b.budget_ok && (seconds || 20) <= b.seconds;

export function bonusText(b) {
  if (b.state === 'off') return 'Les bonus sont en pause.';
  if (b.state === 'suspended') return 'Bonus suspendus : un achat de crédits les réactive pour 30 jours.';
  if (!b.left) return b.next_at ? `Bonus utilisés. Prochain : ${new Date(b.next_at).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.` : 'Bonus utilisés.';
  if (!b.budget_ok) return 'Budget des bonus du jour épuisé. Reviens plus tard.';
  return `${b.state === 'welcome' ? 'Bienvenue : ' : ''}${b.left} musique${b.left > 1 ? 's' : ''} de ${b.seconds} s offerte${b.left > 1 ? 's' : ''}.`;
}

export function bonusCard(h) {
  const line = h('p', { class: 'note', role: 'status' }, 'Vérification…');
  const prompt = h('input', { type: 'text', maxlength: 1000, placeholder: 'Décris ton image offerte', 'aria-label': 'Description de l’image offerte' });
  const out = h('div');
  const go = h('button', { type: 'button' }, 'Créer l’image');
  const load = () => bonusStatus().then((b) => { line.textContent = `${bonusText(b)} Images offertes restantes : ${b.image_left}.`; go.disabled = !b.image_left; })
    .catch(() => { line.textContent = 'Bonus momentanément indisponibles.'; });
  go.onclick = async () => {
    if (!prompt.value.trim()) return;
    go.disabled = true; out.replaceChildren('Création…');
    try {
      const d = await callFunction('hf-image', { kind: 'image', prompt: prompt.value.trim() });
      out.replaceChildren(h('img', { src: d.url, alt: prompt.value, class: 'gen' }), h('a', { class: 'btnlink', href: d.url, download: 'terminator-image.jpg' }, 'Télécharger'));
    } catch (e) { out.replaceChildren(e.message); }
    load();
  };
  load();
  return h('div', { class: 'panel m-enter' }, h('h2', {}, 'Mes bonus quotidiens'), line, prompt, h('div', { class: 'btnrow' }, go), out,
    h('div', { class: 'btnrow' }, h('a', { class: 'btnlink', href: '#/musique' }, 'Musique'), h('a', { class: 'btnlink', href: '#/montage' }, 'Clip animé'), h('a', { class: 'btnlink', href: '#/credits' }, 'Recharger')));
}
