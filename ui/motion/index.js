import tokens from './tokens.json' with { type: 'json' };
import { chooseProfile, allow3d, deviceCap } from './profile.js';
import { FrameGovernor } from './governor.js';

const KEY = 'terminator.motion';

export function detectEnv(win) {
  const nav = win.navigator || {};
  const mm = (q) => !!(win.matchMedia && win.matchMedia(q).matches);
  let webgl = false;
  try {
    const c = win.document.createElement('canvas');
    webgl = !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { /* webgl indisponible */ }
  return {
    prefersReducedMotion: mm('(prefers-reduced-motion: reduce)'),
    saveData: !!(nav.connection && nav.connection.saveData),
    deviceMemory: nav.deviceMemory,
    hardwareConcurrency: nav.hardwareConcurrency,
    webgl,
  };
}

export function applyProfile(root, profile, env = {}) {
  const p = tokens.profiles[profile];
  root.setAttribute('data-motion', profile);
  root.setAttribute('data-motion-3d', allow3d(profile, env) ? 'on' : 'off');
  root.style.setProperty('--motion-scale', String(p.scale));
  return p;
}

function load(storage) {
  try { return JSON.parse(storage.getItem(KEY)) || {}; } catch { return {}; }
}
function save(storage, v) {
  try { storage.setItem(KEY, JSON.stringify(v)); } catch { /* stockage indisponible */ }
}

/** Démarre le système de motion. Dépendances injectables pour les tests. */
export function startMotion({ win = window, storage = win.localStorage } = {}) {
  const root = win.document.documentElement;
  let settings = load(storage);
  const env = detectEnv(win);
  const emit = (profile) => win.dispatchEvent(new win.CustomEvent('terminator:motion', { detail: { profile } }));

  let profile = chooseProfile(env, settings);
  applyProfile(root, profile, env);
  const governor = new FrameGovernor({
    profile, cap: deviceCap(env),
    onChange: (next) => { profile = next; applyProfile(root, next, env); emit(next); },
  });

  // Suit le réglage système « réduire les animations » en direct.
  const mq = win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)');
  const onMq = () => api.refresh({ prefersReducedMotion: mq.matches });
  if (mq && mq.addEventListener) mq.addEventListener('change', onMq);

  const api = {
    get profile() { return profile; },
    get settings() { return { ...settings }; },
    recordFrame: (dt) => governor.record(dt),
    setPreference(motion, force = false) {
      settings = { motion, force };
      save(storage, settings);
      api.refresh();
    },
    refresh(envPatch = {}) {
      Object.assign(env, envPatch);
      profile = chooseProfile(env, settings);
      governor.profile = profile; governor.cap = deviceCap(env);
      applyProfile(root, profile, env);
      emit(profile);
    },
    destroy() { if (mq && mq.removeEventListener) mq.removeEventListener('change', onMq); },
  };
  return api;
}
