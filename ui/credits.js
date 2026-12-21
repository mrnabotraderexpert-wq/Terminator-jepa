import { rpc, callFunction } from './api.js';
import { MAYA_SITE } from './config.js';

const KEY = 'terminator.creditorder';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const FINAL = new Set(['paid', 'to_check', 'expired', 'failed']);

export const REASON_MSG = {
  disabled: 'Les crédits ne sont pas encore ouverts.',
  not_configured: 'Le paiement n’est pas encore configuré. Réessaie plus tard.',
  pack_unavailable: 'Cette offre n’est plus disponible.',
  too_many_orders: 'Trop de demandes de paiement en peu de temps. Réessaie dans une heure.',
  payment_unavailable: 'Le paiement est momentanément indisponible. Réessaie plus tard.',
  payment_busy: 'Le service de paiement est très sollicité. Réessaie dans quelques minutes.',
  unavailable: 'Une erreur est survenue. Veuillez réessayer.',
};

const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return v && UUID.test(v.id) ? v : null; } catch { return null; } };
const save = (o) => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { } };
export const forgetOrder = () => { try { localStorage.removeItem(KEY); } catch { } };
export const rememberedOrder = () => load();

export const safeUrl = (u) => (typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u) ? u : null);
export const payUrl = (mayaId) => (typeof mayaId === 'string' && mayaId ? `${MAYA_SITE}/#/pay?i=${encodeURIComponent(mayaId)}` : null);

export const overview = () => rpc('credit_overview', {});

export async function buyPack(packId) {
  const d = await callFunction('credits', { action: 'buy', pack_id: String(packId) });
  if (!d || d.ok !== true || !UUID.test(String(d.order_id)) || !safeUrl(d.pay_url)) {
    const code = d && d.reason;
    throw Object.assign(new Error(REASON_MSG[code] || REASON_MSG.unavailable), { code });
  }
  save({ id: d.order_id, url: d.pay_url });
  return { orderId: d.order_id, payUrl: d.pay_url, credits: d.credits, amount: d.amount_fcfa };
}

export async function checkOrder(orderId) {
  if (!UUID.test(String(orderId))) throw new Error('Commande invalide.');
  const d = await callFunction('credits', { action: 'check', order_id: orderId });
  if (!d || d.ok !== true) throw new Error('Vérification impossible pour le moment.');
  if (FINAL.has(d.state) && d.state !== 'expired') forgetOrder();
  return d;
}

export function describeOrder(r) {
  const state = r && r.state;
  switch (state) {
    case 'paid': return { text: `Paiement confirmé : +${r.credits} crédits.`, final: true };
    case 'to_check': return { text: 'Paiement reçu mais à vérifier : tes crédits seront ajoutés après un contrôle manuel.', final: true };
    case 'expired': return { text: 'Cette demande a expiré. Si tu as payé, appuie sur « Vérifier » : le paiement sera pris en compte.', final: true };
    case 'failed': return { text: 'Cette demande a échoué. Tu peux en créer une nouvelle.', final: true };
    case 'offline': return { text: 'Connexion perdue : nouvelle tentative…', final: false };
    default:
      if (r && r.note === 'rejected') return { text: 'Un SMS a été reçu mais le paiement n’est pas confirmé (code secret, solde ou montant). Vérifie et recommence le paiement.', final: false };
      if (r && r.note === 'unreachable') return { text: 'Vérification momentanément impossible, nouvel essai…', final: false };
      return { text: 'En attente du paiement… Paie sur la page MAYA-PAY puis reviens ici : la confirmation arrive toute seule.', final: false };
  }
}

const defaultSleep = (ms, signal) => new Promise((res) => {
  const t = setTimeout(res, ms);
  if (signal) signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true });
});

export async function watchOrder(orderId, { onUpdate = () => { }, signal, sleep = defaultSleep, now = Date.now, maxMs = 15 * 60 * 1000 } = {}) {
  const t0 = now();
  for (;;) {
    if (signal?.aborted) return { aborted: true };
    let r; let offline = false;
    try { r = await checkOrder(orderId); }
    catch (e) { if (e instanceof TypeError) offline = true; else throw e; }
    if (offline) onUpdate({ state: 'offline' });
    else {
      onUpdate(r);
      if (FINAL.has(r.state)) return r;
    }
    const waited = now() - t0;
    if (waited >= maxMs) return r || { state: 'pending' };
    await sleep(waited < 120000 ? 4000 : 10000, signal);
  }
}

export function genCost(costs, kind, seconds) {
  if (!costs) return null;
  if (kind === 'video') return Number(costs.video) || null;
  if (kind === 'image') return Number(costs.image) || null;
  const per = Number(costs.music_30s);
  if (!per) return null;
  const s = Number(seconds) > 0 ? Number(seconds) : 20;
  return per * Math.max(1, Math.ceil(s / 30));
}

export const plural = (n, one = 'crédit', many = 'crédits') => `${n} ${Math.abs(n) > 1 ? many : one}`;
export const REASON_LABEL = { purchase: 'Achat', generation: 'Création', refund: 'Remboursement', admin: 'Ajustement' };
