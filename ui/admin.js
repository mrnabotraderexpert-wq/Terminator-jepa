import { rpc } from './api.js';

export const isAdmin = async () => (await rpc('is_admin', {})) === true;
export const adminOverview = () => rpc('admin_overview', {});
export const setPaid = (patch) => rpc('admin_set_paid', { p_patch: patch });
export const setCredits = (patch) => rpc('admin_set_credits', { p_patch: patch });
export const approveOrder = (id) => rpc('admin_order_approve', { p_order: id });

const PACK_ID = /^[a-z0-9_-]{1,40}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function wholeNumber(v, { min = 0, max = 1000000, label = 'Valeur' } = {}) {
  const s = String(v ?? '').trim();
  const n = Number(s);
  if (!s || !Number.isInteger(n) || n < min || n > max) throw new Error(`${label} invalide (entier entre ${min} et ${max}).`);
  return n;
}

export function savePack({ id, label, credits, price, active = true, sort = 0 }) {
  const pid = String(id ?? '').trim();
  if (!PACK_ID.test(pid)) throw new Error('Identifiant du pack invalide (minuscules, chiffres, - et _).');
  const name = String(label ?? '').trim();
  if (!name || name.length > 60) throw new Error('Nom du pack invalide.');
  return rpc('admin_pack_save', {
    p_id: pid, p_label: name, p_credits: wholeNumber(credits, { min: 1, label: 'Crédits' }),
    p_price_fcfa: wholeNumber(price, { min: 1, max: 5000000, label: 'Prix' }), p_active: !!active, p_sort: wholeNumber(sort, { min: 0, max: 1000, label: 'Ordre' }),
  });
}

export function grantByEmail(email, amount, note = '') {
  const e = String(email ?? '').trim();
  if (!EMAIL.test(e)) throw new Error('E-mail invalide.');
  const n = wholeNumber(amount, { min: -100000, max: 100000, label: 'Montant' });
  if (n === 0) throw new Error('Montant invalide (différent de 0).');
  return rpc('admin_grant_by_email', { p_email: e, p_amount: n, p_note: String(note).slice(0, 200) });
}

export function paidPatch({ enabled, mode, budget, video, music }) {
  if (mode !== 'always') throw new Error('Mode invalide : le mode payant est obligatoire.');
  return {
    enabled: !!enabled, mode,
    daily_budget_cents: wholeNumber(budget, { max: 100000, label: 'Budget' }),
    user_daily_video: wholeNumber(video, { max: 100, label: 'Limite vidéo' }),
    user_daily_music: wholeNumber(music, { max: 100, label: 'Limite musique' }),
  };
}

export function creditsPatch({ enabled, name, orange, moov, video, music, image, imageRef }) {
  const n = String(name ?? '').trim();
  if (!n || n.length > 40) throw new Error('Nom marchand invalide (40 caractères max).');
  const digits = (v) => String(v ?? '').replace(/\D/g, '');
  const num = (v, l) => { const d = digits(v); if (d && (d.length < 8 || d.length > 13)) throw new Error(`Numéro ${l} invalide.`); return String(v ?? '').trim(); };
  const o = num(orange, 'Orange'); const m = num(moov, 'Moov');
  if (enabled && !digits(o) && !digits(m)) throw new Error('Renseigne un numéro Orange ou Moov avant d’activer les crédits.');
  const imageCredits = image === undefined ? undefined : String(image ?? '').trim() === '' ? null : wholeNumber(image, { min: 1, max: 10000, label: 'Coût image' });
  return {
    ...(imageCredits === undefined ? {} : { image_credits: imageCredits }),
    ...(imageRef === undefined ? {} : { image_ref_credits: String(imageRef ?? '').trim() === '' ? null : wholeNumber(imageRef, { min: 1, max: 10000, label: 'Coût image avec référence' }) }),
    enabled: !!enabled, merchant_name: n, merchant_orange: o, merchant_moov: m,
    video_credits: wholeNumber(video, { min: 1, max: 10000, label: 'Coût vidéo' }),
    music_credits_per_30s: wholeNumber(music, { min: 1, max: 10000, label: 'Coût musique' }),
  };
}

export const adminCatalog = () => rpc('admin_catalog', {});
export const setModelActive = (id, active) => rpc('admin_model_set', { p_id: String(id), p_active: !!active });

export function decimal(v, { min = 0, max = 1000000, label = 'Valeur', nullable = false } = {}) {
  const s = String(v ?? '').trim().replace(',', '.');
  if (!s) { if (nullable) return null; throw new Error(`${label} obligatoire.`); }
  const n = Number(s);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${label} invalide (entre ${min} et ${max}).`);
  return n;
}

export function savePrice({ model, price, source, note = '' }) {
  const p = decimal(price, { min: 0.000001, max: 1000, label: 'Tarif' });
  const src = String(source ?? '').trim();
  if (!/^https:\/\/\S+$/.test(src) || src.length > 300) throw new Error('Source du tarif : lien https:// obligatoire.');
  return rpc('admin_price_set', { p_model: String(model), p_price: p, p_source: src, p_note: String(note).slice(0, 200) });
}

export function pricingPatch({ usd, credit, margin, minMargin }) {
  const patch = {
    usd_to_fcfa: decimal(usd, { min: 0.01, max: 10000, label: 'Taux dollar en FCFA', nullable: true }),
    fcfa_per_credit: decimal(credit, { min: 0.01, max: 100000, label: 'Valeur d’un crédit en FCFA', nullable: true }),
    margin_pct: decimal(margin, { min: 0, max: 1000, label: 'Marge visée (%)', nullable: true }),
    min_margin_pct: decimal(minMargin, { min: 0, max: 1000, label: 'Marge minimale (%)', nullable: true }),
  };
  if (patch.margin_pct !== null && patch.min_margin_pct !== null && patch.margin_pct < patch.min_margin_pct) throw new Error('La marge visée ne peut pas être inférieure à la marge minimale.');
  return patch;
}

export const savePricingConfig = (patch) => rpc('admin_pricing_config_set', { p_patch: patch });

export function renameModel(id, name) {
  const n = String(name ?? '').trim();
  if (!n || n.length > 40) throw new Error('Nom affiché invalide (1 à 40 caractères).');
  return rpc('admin_model_rename', { p_id: String(id), p_name: n });
}
