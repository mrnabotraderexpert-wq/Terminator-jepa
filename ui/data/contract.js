// Contrat de données entre le futur moteur (Python/JEPA, agents) et l'interface. Toute donnée est validée avant affichage.
export const STATUTS = ['attente', 'preparation', 'cours', 'validation', 'terminee', 'echouee', 'annulee'];
export const LABELS = { attente: 'En attente', preparation: 'En préparation', cours: 'En cours', validation: 'En validation', terminee: 'Terminée', echouee: 'Échouée', annulee: 'Annulée' };
const fin = (n) => typeof n === 'number' && Number.isFinite(n);
const pt = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => fin(v) && Math.abs(v) <= 1.5);
const ID = /^[a-z0-9-]{1,40}$/;
const result = (errors) => ({ ok: errors.length === 0, errors });

export function validateJepaFrame(f) {
  if (!f || typeof f !== 'object') return result(['trame absente']);
  const e = [];
  if (!['demo', 'live'].includes(f.mode)) e.push('mode invalide');
  if (!Number.isInteger(f.step) || f.step < 0) e.push('step invalide');
  for (const k of ['context', 'target', 'predicted']) {
    if (!Array.isArray(f[k]) || f[k].length < 1 || f[k].length > 256 || !f[k].every(pt)) e.push(`${k} invalide`);
  }
  if (!e.length && !(f.context.length === f.target.length && f.target.length === f.predicted.length)) e.push('longueurs différentes');
  if (!fin(f.loss) || f.loss < 0) e.push('loss invalide');
  if (!Array.isArray(f.lossHistory) || f.lossHistory.length > 1000 || !f.lossHistory.every((v) => fin(v) && v >= 0)) e.push('lossHistory invalide');
  if (!fin(f.emaTau) || f.emaTau <= 0 || f.emaTau >= 1) e.push('emaTau invalide');
  return result(e);
}

export function validateAgentsState(s) {
  if (!s || typeof s !== 'object') return result(['état absent']);
  const e = [];
  if (!['demo', 'live'].includes(s.mode)) e.push('mode invalide');
  if (!Array.isArray(s.agents) || s.agents.length < 1 || s.agents.length > 32) return result([...e, 'agents invalides']);
  const ids = new Set();
  for (const a of s.agents) {
    if (!a || !ID.test(a.id || '') || ids.has(a.id)) e.push(`id agent invalide ou doublon : ${a && a.id}`);
    else ids.add(a.id);
    if (typeof a?.name !== 'string' || !a.name || a.name.length > 60) e.push(`nom invalide : ${a && a.id}`);
    if (!STATUTS.includes(a?.status)) e.push(`statut invalide : ${a && a.id}`);
    if (!fin(a?.progress) || a.progress < 0 || a.progress > 1) e.push(`progression invalide : ${a && a.id}`);
  }
  const msgs = s.messages ?? [];
  if (!Array.isArray(msgs) || msgs.length > 100 || !msgs.every((m) => m && ids.has(m.from) && ids.has(m.to))) e.push('messages invalides');
  const vals = s.validations ?? [];
  if (!Array.isArray(vals) || vals.length > 50 || !vals.every((v) => v && ID.test(v.id || '') && ids.has(v.agent) && [1, 2, 3].includes(v.risk) && typeof v.text === 'string' && v.text.length <= 200)) e.push('validations invalides');
  return result(e);
}
