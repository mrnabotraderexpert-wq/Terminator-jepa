// DONNÉES DE DÉMONSTRATION déterministes. Elles illustrent l'interface ; elles ne viennent d'aucun moteur réel.
import { STATUTS } from './contract.js';
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const N = 24;
const CTX = (() => { const r = rng(7); return Array.from({ length: N }, () => [(r() * 2 - 1) * 0.8, (r() * 2 - 1) * 0.8]); })();
const rot = ([x, y], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const TARGET = CTX.map((p) => rot(p, 0.6).map((v) => v * 0.9));
const predictedAt = (step) => {
  const r = rng(1000 + step); const s = 0.5 * Math.exp(-step / 25) + 0.01;
  return TARGET.map(([x, y]) => [x + (r() - 0.5) * 2 * s, y + (r() - 0.5) * 2 * s]);
};
// La perte est CALCULÉE à partir des points affichés (erreur quadratique moyenne), pas inventée à part.
const mse = (a, b) => a.reduce((acc, p, i) => acc + (p[0] - b[i][0]) ** 2 + (p[1] - b[i][1]) ** 2, 0) / a.length;
export const lossAt = (step) => mse(predictedAt(step), TARGET);

export function jepaFrame(step) {
  const lossHistory = [];
  for (let s = Math.max(0, step - 59); s <= step; s++) lossHistory.push(lossAt(s));
  return { mode: 'demo', step, context: CTX, target: TARGET, predicted: predictedAt(step), loss: lossAt(step), lossHistory, emaTau: 0.996 };
}

const AGENTS = [['principal', 'Agent principal'], ['recherche', 'Agent de recherche'], ['analyse', 'Agent d’analyse'],
  ['programmation', 'Agent de programmation'], ['planification', 'Agent de planification'], ['memoire', 'Agent mémoire'],
  ['securite', 'Agent sécurité'], ['image', 'Agent image'], ['video', 'Agent vidéo'], ['vocal', 'Agent vocal'],
  ['musical', 'Agent musical'], ['multimedia', 'Agent multimédia'], ['motion', 'Agent Motion Design']];
const phase = (step, i) => (step + i * 2) % 14;
const statutOf = (p) => (p <= 2 ? 'attente' : p === 3 ? 'preparation' : p <= 8 ? 'cours' : p <= 10 ? 'validation' : p <= 12 ? 'terminee' : 'annulee');

export function agentsState(step) {
  const agents = AGENTS.map(([id, name], i) => {
    const p = phase(step, i); const status = statutOf(p);
    return { id, name, status, progress: status === 'cours' ? (p - 3) / 6 : status === 'terminee' || status === 'validation' ? 1 : 0 };
  });
  const n = AGENTS.length - 1;
  const messages = [{ from: AGENTS[(step % n) + 1][0], to: 'principal' }, { from: 'principal', to: AGENTS[((step + 1) % n) + 1][0] }];
  const validations = agents.flatMap((a, i) => a.status !== 'validation' ? [] :
    [{ id: `v-${a.id}-${Math.floor((step + i * 2) / 14)}`, agent: a.id, risk: (i % 3) + 1, text: `Demande de validation (démo) — ${a.name}` }]);
  return { mode: 'demo', agents, messages, validations };
}
export const _statuts = STATUTS;
