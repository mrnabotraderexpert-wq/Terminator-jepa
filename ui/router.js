import { SCREENS } from './screens.js';
/** '#/jepa' -> 'jepa' ; inconnu ou vide -> 'accueil' (jamais d'erreur, jamais d'injection). */
export function parseHash(hash = '') {
  const id = String(hash).replace(/^#\/?/, '').split(/[?/]/)[0];
  return SCREENS.some((s) => s.id === id) ? id : 'accueil';
}
export const getScreen = (id) => SCREENS.find((s) => s.id === id) || SCREENS[0];
