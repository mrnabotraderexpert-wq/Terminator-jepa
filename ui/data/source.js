import { jepaFrame, agentsState } from './demo.js';
import { validateJepaFrame, validateAgentsState } from './contract.js';

/** Source de démonstration (la seule utilisée tant qu'aucun moteur n'est relié). */
export function demoSource(start = 0) {
  let step = start;
  const read = () => ({ jepa: jepaFrame(step), agents: agentsState(step) });
  return { mode: 'demo', get step() { return step; }, current: read, next() { step += 1; return read(); } };
}

/** Source réelle future : valide toute réponse et refuse de présenter des données « demo » comme réelles. */
export function liveSource(fetchFn, baseUrl) {
  const get = async (path, validate) => {
    const r = await fetchFn(`${baseUrl}${path}`, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    const v = validate(d);
    if (!v.ok) throw new Error(`Données invalides : ${v.errors.join(', ')}`);
    if (d.mode !== 'live') throw new Error('mode « live » attendu');
    return d;
  };
  return { mode: 'live', async next() { return { jepa: await get('/jepa/frame', validateJepaFrame), agents: await get('/agents/state', validateAgentsState) }; } };
}
