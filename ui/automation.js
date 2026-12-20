export const STATE = { pending: 'attente', planning: 'preparation', running: 'cours', waiting_validation: 'validation', done: 'terminee', failed: 'echouee', cancelled: 'annulee' };
export const EVERY = [[60, 'Toutes les heures'], [360, 'Toutes les 6 heures'], [720, 'Toutes les 12 heures'], [1440, 'Chaque jour'], [10080, 'Chaque semaine']];
export const START = [[0, 'Dès maintenant'], [60, 'Dans 1 heure'], [1440, 'Demain']];
export const ACTIVE = ['pending', 'running', 'planning'];
export const everyLabel = (m) => (EVERY.find(([v]) => v === m) || [0, `Toutes les ${m} min`])[1];
export const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
export const canCancel = (status) => ACTIVE.includes(status);
export const canDecide = (status) => status === 'waiting_validation';
const FAIL = {
  transient: 'Service momentanément indisponible.', provider_quota: 'Limite du service d’IA atteinte pour le moment.', lease_expired: 'Exécution interrompue.',
  empty: 'Réponse vide.', bad_plan: 'Plan invalide.', model_error: 'L’agent n’a pas pu répondre.',
};
export const failLabel = (code, willRetry = false) => {
  const base = FAIL[code] || 'Échec de l’exécution.';
  return willRetry ? `Nouvelle tentative prévue — ${base}` : base;
};
export const SCHEDULE_STATUS = {
  created: 'Dernière exécution lancée', skipped_busy: 'Ignorée : l’exécution précédente est encore en cours',
  skipped_cap: 'Ignorée : limite quotidienne atteinte', skipped_waiting: 'Ignorée : des résultats attendent ta validation', failed: 'Dernière exécution en échec',
};
const AUTO_MSG = {
  automation_off: 'L’automatisation est désactivée pour le moment.',
  daily_quota: 'Limite quotidienne de tâches atteinte. Réessaie demain.',
  busy: 'Le service est très sollicité. Réessaie plus tard.',
  too_many_waiting: 'Trop de résultats attendent ta validation. Valide ou rejette-en avant d’en lancer d’autres.',
  bad_agent: 'Cet agent ne peut pas recevoir de tâche.',
  bad_prompt: 'Le texte doit contenir au moins 3 caractères.',
  bad_name: 'Le nom doit contenir entre 1 et 60 caractères.',
  bad_every: 'Fréquence invalide.', bad_first: 'Heure de départ invalide.',
  too_many_schedules: 'Nombre maximum de planifications atteint.',
  not_found: 'Élément introuvable ou déjà traité.',
  skipped_busy: SCHEDULE_STATUS.skipped_busy, skipped_cap: SCHEDULE_STATUS.skipped_cap, skipped_waiting: SCHEDULE_STATUS.skipped_waiting, gone: 'Cette planification n’existe plus.',
  not_authenticated: 'Session expirée : reconnecte-toi.',
};
export const autoError = (e) => {
  const code = String(e?.code || e?.message || '').trim();
  return AUTO_MSG[code] || (e?.message && !/^[a-z_]+$/.test(e.message) ? e.message : 'Une erreur est survenue. Veuillez réessayer.');
};

export const CONNECTORS = { email: 'E-mail', telegram: 'Telegram', slack: 'Slack' };
export const ACTION_LABEL = { pending_approval: 'À valider', approved: 'Approuvée, envoi en attente', running: 'Envoi en cours', sent: 'Envoyée', failed: 'Échec', rejected: 'Rejetée', cancelled: 'Annulée', expired: 'Expirée' };
export const ACTION_DOT = { pending_approval: 'validation', approved: 'attente', running: 'cours', sent: 'terminee', failed: 'echouee', rejected: 'annulee', cancelled: 'annulee', expired: 'annulee' };
export const actionKey = (a, now = Date.now()) => (a.status === 'pending_approval' && new Date(a.expires_at).getTime() <= now ? 'expired' : a.status);
export const canApproveAction = (a, now = Date.now()) => actionKey(a, now) === 'pending_approval';
export const canSendAction = (a) => a.status === 'approved';
export const canCancelAction = (a, now = Date.now()) => canApproveAction(a, now) || a.status === 'approved';
export const actionPreview = (a) => {
  const p = a.params || {};
  if (a.connector === 'email') return `À : ${p.to ?? ''}\nObjet : ${p.subject ?? ''}\n\n${clip(p.body, 1200)}`;
  return clip(p.text, 1200);
};
export const ACTION_FAIL = {
  not_configured: 'Ce connecteur n’est pas encore activé.', daily_cap: 'Limite quotidienne d’envois atteinte pour ce connecteur.',
  provider_quota: 'Limite du service d’envoi atteinte. Réessaie plus tard.', transient: 'Service d’envoi momentanément indisponible.',
  not_authorized: 'Le service d’envoi a refusé la demande.', rejected: 'L’envoi a été refusé par le service.', interrupted: 'Envoi interrompu : vérifie avant de recommencer.',
};
export const actionFail = (code) => ACTION_FAIL[code] || 'L’envoi a échoué.';
export const CONNECTOR_FIELDS = { email: ['to', 'subject', 'body'], telegram: ['text'], slack: ['text'] };
export const buildActionParams = (connector, f) => {
  const keys = CONNECTOR_FIELDS[connector] || [];
  const out = {};
  for (const k of keys) out[k] = String(f[k] ?? '').trim();
  return out;
};
export const actionSummary = (connector, params) => clip(connector === 'email' ? `E-mail à ${params.to} : ${params.subject}` : `Message ${CONNECTORS[connector] || ''} : ${params.text}`, 120);
Object.assign(AUTO_MSG, {
  bad_params: 'Contenu invalide : vérifie l’adresse, l’objet et la longueur du texte.', bad_summary: 'Résumé invalide.', bad_connector: 'Connecteur inconnu.',
  too_many_pending: 'Trop d’actions attendent ta validation. Valide ou rejette-en avant d’en créer d’autres.',
  not_configured: ACTION_FAIL.not_configured, daily_cap: ACTION_FAIL.daily_cap, provider_quota: ACTION_FAIL.provider_quota, transient: ACTION_FAIL.transient,
  not_authorized: ACTION_FAIL.not_authorized, rejected: ACTION_FAIL.rejected, interrupted: ACTION_FAIL.interrupted,
});
