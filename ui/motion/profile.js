// Choix du profil d'animation : off < lite < standard < rich.
export const ORDER = ['off', 'lite', 'standard', 'rich'];
const rank = (p) => ORDER.indexOf(p);
const lower = (a, b) => (rank(a) <= rank(b) ? a : b);

/** Plafond matériel/système : ce que l'appareil peut raisonnablement afficher. */
export function deviceCap(env = {}) {
  const lowBattery = env.batteryLevel != null && env.batteryLevel < 0.15 && !env.charging;
  if (env.saveData || env.batterySaver || lowBattery) return 'lite';
  const mem = env.deviceMemory ?? 4;
  const cores = env.hardwareConcurrency ?? 4;
  if (mem <= 2 || cores <= 2) return 'lite';
  if (mem <= 4 || cores <= 4 || !env.webgl) return 'standard';
  return 'rich';
}

/**
 * env      : { prefersReducedMotion, saveData, batterySaver, batteryLevel, charging,
 *              deviceMemory, hardwareConcurrency, webgl }
 * settings : { motion: 'auto'|'off'|'lite'|'standard'|'rich', force: bool }
 * Règles : réduction d'animations (système ou choix utilisateur) => 'off', toujours.
 * Le choix utilisateur peut baisser le profil ; il ne peut le monter que si force=true.
 */
export function chooseProfile(env = {}, settings = {}) {
  const pref = ORDER.includes(settings.motion) ? settings.motion : 'auto';
  if (env.prefersReducedMotion || pref === 'off') return 'off';
  const cap = deviceCap(env);
  if (pref === 'auto') return cap;
  return settings.force ? pref : lower(cap, pref);
}

export const allow3d = (profile, env = {}) => profile === 'rich' && !!env.webgl;
export const downgrade = (p) => (rank(p) > 1 ? ORDER[rank(p) - 1] : p); // jamais sous 'lite' automatiquement
export const upgrade = (p, cap) => (rank(p) < rank(cap) ? ORDER[rank(p) + 1] : p);
