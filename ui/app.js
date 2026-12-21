import tokens from './motion/tokens.json' with { type: 'json' };
import { startMotion } from './motion/index.js';
import { SCREENS, NAV } from './screens.js';
import { parseHash, getScreen } from './router.js';
import { enqueue, flush, pending } from './queue.js';
import { renderSlideshow } from './montage.js';
import { enqueueGen, cancelGen, watchGen, tracked, describe as describeGen, studioInfo, buildParams, VOICES, VOICE_EMOTIONS, VOICE_LANGUAGES, MAX_VOICE_CHARS, uploadRef, removeRef, checkRefFile, stylePrompt, IMAGE_STYLES } from './gen.js';
import { overview as creditOverview, buyPack, checkOrder, watchOrder, describeOrder, safeUrl, payUrl as mayaPayUrl, genCost, plural, REASON_LABEL } from './credits.js';
import { isAdmin, adminOverview, setPaid, setCredits, approveOrder, savePack, grantByEmail, paidPatch, creditsPatch, adminCatalog, setModelActive, savePrice, renameModel, pricingPatch, savePricingConfig } from './admin.js';
import { drawBrain, brainState, setBrain, BRAIN_STATES, trackBrain } from './viz/brain.js';
import { createRobot } from './viz/robot.js';
import { drawAgents } from './viz/agents.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { bonusCard, bonusStatus, offered } from './bonus.js';
import { avatarView } from './avatar.js';
import { startRecording, micSupported } from './voice.js';
import { KIND_LABEL, FILTERS, checkTitle, displayTitle, fileName, extFor, filterRows, canShareFile } from './library.js';
import { cleanTerm, convPath, msgSearchPath, isUuid, toChatLog } from './history.js';
import { session, signIn, signUp, signOut, callFunction, adminStatus, worker, isSupabaseUrl, rest, rpc, uploadFile, removeFiles, signedUrl } from './api.js';
import { STATE, EVERY, START, everyLabel, clip, canCancel, canDecide, failLabel, autoError, SCHEDULE_STATUS, CONNECTORS, ACTION_LABEL, ACTION_DOT, actionKey, canApproveAction, canSendAction, canCancelAction, actionPreview, actionFail, buildActionParams, actionSummary } from './automation.js';

const $ = (s) => document.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'vars') for (const [n, val] of Object.entries(v)) el.style.setProperty(n, String(val));
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) el.append(kid?.nodeType ? kid : document.createTextNode(String(kid ?? '')));
  return el;
};
const APP_VERSION = '0.36.0';
const MUSIC_RANGE = { min: 5, max: 225, def: 30 };
const VIDEO_RANGE = { min: 2, max: 6, def: 5 };
const LABELS = { attente: 'En attente', preparation: 'Préparation', cours: 'En cours', validation: 'Validation requise', terminee: 'Terminée', echouee: 'Échec', annulee: 'Annulée' };
const motion = startMotion({ win: window });

const canvas = $('#fx'); const ctx = canvas.getContext('2d');
let parts = []; let last = 0; let raf = 0;
function sizeCanvas() { canvas.width = innerWidth; canvas.height = innerHeight; }
function seed() {
  const n = tokens.profiles[motion.profile].particles;
  parts = Array.from({ length: n }, () => ({ x: Math.random() * canvas.width, y: Math.random() * canvas.height, vx: (Math.random() - .5) * .3, vy: (Math.random() - .5) * .3 }));
}
function frame(t) {
  raf = requestAnimationFrame(frame);
  if (last) motion.recordFrame(t - last);
  last = t;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(0,229,255,.55)'; ctx.strokeStyle = 'rgba(0,229,255,.12)';
  for (const p of parts) {
    p.x = (p.x + p.vx + canvas.width) % canvas.width; p.y = (p.y + p.vy + canvas.height) % canvas.height;
    ctx.fillRect(p.x, p.y, 2, 2);
  }
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    const a = parts[i], b = parts[j];
    if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 < 9000) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  }
}
function syncFx() {
  cancelAnimationFrame(raf); last = 0; sizeCanvas(); seed();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (parts.length && !document.hidden) raf = requestAnimationFrame(frame);
}
addEventListener('resize', syncFx);
document.addEventListener('visibilitychange', syncFx);
addEventListener('terminator:motion', () => { syncFx(); refreshChip(); });

function chip() { return h('span', { class: 'chip', id: 'chip' }, `Animations : ${motion.profile}`); }
function refreshChip() { const c = $('#chip'); if (c) c.textContent = `Animations : ${motion.profile}`; }
function card(s, i) {
  return h('a', { class: 'card m-enter m-press m-glow', href: `#/${s.id}`, vars: { '--i': i } },
    h('span', { class: 'ico' }, s.icone), h('b', {}, s.titre));
}

let cleanups = [];
const later = (fn) => cleanups.push(fn);
let convId = null; let chatLog = [];
const fileToB64 = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('Lecture du fichier impossible.')); r.readAsDataURL(f); });
async function shrinkImage(f) {
  const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Lecture du fichier impossible.')); r.readAsDataURL(f); });
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Image illisible.')); i.src = url; });
  const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const out = c.toDataURL('image/jpeg', 0.85);
  return { data: out.split(',')[1], mime: 'image/jpeg' };
}
async function shrinkToBlob(f, maxSide = 1280) {
  const src = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Lecture du fichier impossible.')); r.readAsDataURL(f); });
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Image illisible.')); i.src = src; });
  const draw = (side) => {
    const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c;
  };
  const blob = await new Promise((res) => draw(maxSide).toBlob(res, 'image/jpeg', 0.9));
  if (!blob) throw new Error('Image illisible.');
  return { blob, thumb: draw(160).toDataURL('image/jpeg', 0.7) };
}
const TR_LANGS = [['en', 'Anglais'], ['fr', 'Français'], ['ar', 'Arabe'], ['es', 'Espagnol'], ['pt', 'Portugais'], ['de', 'Allemand'], ['it', 'Italien'], ['ru', 'Russe'], ['zh', 'Chinois'], ['ja', 'Japonais'], ['sw', 'Swahili'], ['ha', 'Haoussa'], ['wo', 'Wolof'], ['ff', 'Peul']];
function loginPanel() {
  const email = h('input', { type: 'email', placeholder: 'E-mail', autocomplete: 'email', 'aria-label': 'E-mail' });
  const pass = h('input', { type: 'password', placeholder: 'Mot de passe (8 caractères min.)', autocomplete: 'current-password', 'aria-label': 'Mot de passe' });
  const err = h('p', { class: 'err', role: 'alert' });
  const go = (fn) => async () => { err.textContent = ''; try { await fn(email.value.trim(), pass.value); render(); } catch (e) { err.textContent = e.message; } };
  return h('div', { class: 'panel m-enter' }, h('b', {}, 'Connexion requise'),
    h('p', { class: 'note' }, 'Compte Supabase du projet. Rien n’est envoyé à l’IA sans connexion.'), email, pass, err,
    h('div', { class: 'btnrow' }, h('button', { type: 'button', onclick: go(signIn) }, 'Se connecter'), h('button', { type: 'button', onclick: go(signUp) }, 'Créer un compte')));
}
const userBar = () => '';
const doSignOut = () => { signOut(); convId = null; chatLog = []; render(); };
function chatView() {
  if (!session()) return [loginPanel()];
  const box = h('div', { class: 'chat', role: 'log', 'aria-live': 'polite' });
  const err = h('p', { class: 'err', role: 'alert' });
  const input = h('textarea', { rows: 1, maxlength: 8000, placeholder: 'Écrire un message…', 'aria-label': 'Message' });
  const toEnd = () => requestAnimationFrame(() => { const m = document.querySelector('#main'); m?.scrollTo?.(0, m.scrollHeight); });
  const paint = () => { box.replaceChildren(...chatLog.map((m) => h('div', { class: `msg ${m.role}${m.media ? ' has-media' : ''}` }, m.text, m.media ? mediaEl(m.media.kind, m.media.url, m.text) : '', m.media ? mediaActions(m.media.url, 'terminator-chat', m.media.kind) : '', m.role === 'ai' && !m.media ? msgTools(m) : (m.role === 'user' && !m.text.startsWith('📎') && !m.text.startsWith('Image :') ? h('div', { class: 'acts' }, remember(m)) : '')))); box.querySelectorAll('img.gen').forEach((i) => i.addEventListener('load', toEnd, { once: true })); };
  const remember = (m) => {
    const b = h('button', { type: 'button', class: 'abtn', 'aria-label': 'Retenir ce message dans la mémoire' }, 'Retenir');
    b.onclick = async () => {
      err.textContent = ''; b.disabled = true;
      try { await rest('POST', 'memories', { user_id: session().uid, content: m.text.slice(0, 500) }); b.textContent = 'Retenu ✓'; } catch (e) { err.textContent = e.message; b.disabled = false; }
    };
    return b;
  };
  const msgTools = (m) => {
    const listen = h('button', { type: 'button', class: 'abtn', 'aria-label': 'Écouter la réponse' }, 'Écouter');
    listen.onclick = async () => {
      err.textContent = ''; listen.disabled = true; listen.textContent = 'Lecture…';
      try {
        if (!m.audio) { const d = await worker('tts', { text: m.text.slice(0, 480), lang: 'fr' }); if (!isSupabaseUrl(d.url)) throw new Error('Réponse sans fichier valide.'); m.audio = d.url; }
        const a = new Audio(m.audio); a.onended = () => { listen.textContent = 'Écouter'; }; await a.play();
      } catch (e) { err.textContent = e.message; listen.textContent = 'Écouter'; }
      listen.disabled = false;
    };
    const tr = h('select', { class: 'abtn', 'aria-label': 'Traduire la réponse' }, h('option', { value: '' }, 'Traduire…'),
      ...TR_LANGS.map(([c, n]) => h('option', { value: c }, n)));
    tr.onchange = async () => {
      const target = tr.value; if (!target) return; tr.disabled = true; err.textContent = '';
      try { const d = await worker('translate', { text: m.text.slice(0, 1900), source: target === 'fr' ? 'en' : 'fr', target }); chatLog.push({ role: 'ai', text: d.translation }); }
      catch (e) { err.textContent = e.message; }
      tr.disabled = false; tr.value = ''; paint(); toEnd();
    };
    return h('div', { class: 'acts' }, listen, tr, remember(m));
  };
  input.addEventListener('focus', () => setTimeout(toEnd, 300));
  const send = h('button', { type: 'button', class: 'sendbtn', 'aria-label': 'Envoyer' }, '➤');
  send.onclick = async () => {
    const text = input.value.trim(); if (!text) return;
    err.textContent = ''; send.disabled = true; chatLog.push({ role: 'user', text }); input.value = ''; paint();
    try { const d = await callFunction('gemini-chat', { message: text, conversation_id: convId || undefined }); convId = d.conversation_id; chatLog.push({ role: 'ai', text: d.reply }); }
    catch (e) { err.textContent = e.message; }
    send.disabled = false; paint(); toEnd();
  };
  const img = h('button', { type: 'button', 'aria-label': 'Créer une image' }, 'Image');
  img.onclick = async () => {
    const text = input.value.trim(); if (!text) return;
    err.textContent = ''; img.disabled = true; chatLog.push({ role: 'user', text: `Image : ${text}` }); input.value = ''; paint();
    try { const d = await callFunction('hf-image', { kind: 'image', prompt: text }); if (!isSupabaseUrl(d.url)) throw new Error('Réponse sans fichier valide.'); chatLog.push({ role: 'ai', text, media: { kind: 'image', url: d.url } }); }
    catch (e) { err.textContent = e.message; }
    img.disabled = false; paint(); toEnd();
  };
  paint(); toEnd();
  const mic = h('button', { type: 'button', class: 'mic', 'aria-label': 'Dicter un message', 'aria-pressed': 'false' }, ico('voix', 'mic-ico'));
  let rec = null;
  mic.onclick = async () => {
    err.textContent = '';
    if (rec) {
      const r = rec; rec = null; mic.classList.remove('on'); mic.closest('.composer')?.classList.remove('rec'); mic.setAttribute('aria-pressed', 'false'); mic.disabled = true; input.placeholder = 'Transcription…';
      try { const url = await r.stop(); const d = await worker('stt', { audio: url }); input.value = (input.value ? input.value + ' ' : '') + d.text; input.focus(); }
      catch (e) { err.textContent = e.message; }
      input.placeholder = 'Écrire un message…'; mic.disabled = false; return;
    }
    try { rec = await startRecording(); mic.classList.add('on'); mic.closest('.composer')?.classList.add('rec'); mic.setAttribute('aria-pressed', 'true'); input.placeholder = 'J’écoute… touche le micro pour terminer'; }
    catch (e) { err.textContent = e.message; }
  };
  if (!micSupported()) mic.hidden = true;
  addEventListener('hashchange', () => rec?.cancel(), { once: true });
  const pick = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,application/pdf', hidden: '', 'aria-hidden': 'true' });
  const attach = h('button', { type: 'button', 'aria-label': 'Joindre une image ou un PDF' }, ico('files', 'att-ico'));
  attach.onclick = () => { err.textContent = ''; pick.value = ''; pick.click(); };
  pick.onchange = async () => {
    const f = pick.files?.[0]; if (!f) return; err.textContent = '';
    const isPdf = f.type === 'application/pdf';
    if (!isPdf && !/^image\/(png|jpeg|webp)$/.test(f.type)) { err.textContent = 'Format non pris en charge (image PNG, JPEG, WebP ou PDF).'; return; }
    if (isPdf && f.size > 5_000_000) { err.textContent = 'PDF trop volumineux (5 Mo maximum).'; return; }
    if (isPdf && !confirm('Ce document sera envoyé à un service d’IA gratuit, où il peut être utilisé pour améliorer les produits du fournisseur. N’envoyez pas de document confidentiel. Continuer ?')) return;
    const question = input.value.trim() || undefined; input.value = '';
    attach.disabled = true; chatLog.push({ role: 'user', text: `📎 ${f.name}${question ? ' — ' + question : ''}` }); paint(); toEnd();
    try {
      const { data, mime } = isPdf ? { data: await fileToB64(f), mime: f.type } : await shrinkImage(f);
      const d = await worker('ask', { task: isPdf ? 'pdf' : 'image', mime, data, ...(question ? { question } : {}), ...(convId ? { conversation_id: convId } : {}) });
      if (d.conversation_id) convId = d.conversation_id;
      chatLog.push({ role: 'ai', text: d.reply });
    } catch (e) { err.textContent = e.message; }
    attach.disabled = false; paint(); toEnd();
  };
  const fresh = h('button', { type: 'button', class: 'ghost', onclick: () => { convId = null; chatLog = []; paint(); } }, 'Nouveau');
  return [box, err, h('div', { class: 'composer' }, h('div', { class: 'wave', 'aria-hidden': 'true' }, ...Array.from({ length: 28 }, (_, k) => h('i', { vars: { '--k': k } }))), mic, h('div', { class: 'inrow' }, attach, input, send), h('div', { class: 'btnrow tools' }, img, fresh), pick)];
}

const mediaEl = (kind, url, alt) => kind === 'image' || kind === 'img' ? h('img', { src: url, alt, class: 'gen' })
  : h(kind === 'video' ? 'video' : 'audio', { src: url, controls: '', class: 'gen' });
const asyncBox = (load, paintRows, empty) => {
  const box = h('div', { class: 'list' }, h('p', { class: 'note' }, 'Chargement…'));
  load().then((rows) => box.replaceChildren(...(rows.length ? paintRows(rows, refresh) : [h('p', { class: 'note' }, empty)])))
    .catch((e) => box.replaceChildren(h('p', { class: 'err' }, e.message)));
  function refresh() { box.replaceChildren(h('p', { class: 'note' }, 'Chargement…')); asyncBox._r(box, load, paintRows, empty); }
  box.refresh = refresh;
  return box;
};
asyncBox._r = (box, load, paintRows, empty) => load().then((rows) => box.replaceChildren(...(rows.length ? paintRows(rows, () => asyncBox._r(box, load, paintRows, empty)) : [h('p', { class: 'note' }, empty)])))
  .catch((e) => box.replaceChildren(h('p', { class: 'err' }, e.message)));

const recentThumbs = (onPick) => {
  const row = h('div', { class: 'thumbs' });
  rest('GET', 'generations?select=id,prompt,storage_path&kind=eq.image&storage_path=not.is.null&order=created_at.desc&limit=4')
    .then((rows) => Promise.all(rows.map(async (g) => { const u = await signedUrl('creations', g.storage_path); return h('button', { type: 'button', class: 'thumb', 'aria-label': (g.prompt || 'image').slice(0, 60), onclick: () => onPick(u, g.prompt || '') }, h('img', { src: u, alt: '' })); })))
    .then((els) => row.replaceChildren(...els)).catch(() => {});
  return row;
};
function mediaView(kind) {
  if (!session()) return [loginPanel()];
  const cfg = { image: ['Décris l’image…', 'Générer l’image', 'HF_IMAGE_MODEL'], tts: ['Texte à dire à voix haute…', 'Générer la voix', 'HF_TTS_MODEL'],
    music: ['Décris la musique (style, ambiance)…', 'Générer la musique', 'HF_MUSIC_MODEL'], video: ['Décris la vidéo…', 'Générer la vidéo', 'HF_VIDEO_MODEL'] }[kind];
  const prompt = h('textarea', { rows: 3, maxlength: 1000, placeholder: cfg[0], 'aria-label': cfg[0] });
  const err = h('p', { class: 'err', role: 'alert' }); const out = h('div', { class: 'out' });
  const STYLES = [['', 'Style libre'], ['photo réaliste, haute qualité, ', 'Photo réaliste'], ['illustration numérique colorée, ', 'Illustration'], ['affiche publicitaire, typographie nette, ', 'Affiche'], ['logo vectoriel minimaliste, fond uni, ', 'Logo']];
  const style = kind === 'image' ? h('select', { 'aria-label': 'Style' }, STYLES.map(([v, l]) => h('option', { value: v }, l))) : '';
  const go = h('button', { type: 'button', class: 'go' }, cfg[1]);
  go.onclick = async () => {
    const raw = prompt.value.trim(); if (!raw) return; const p = ((style && style.value) || '') + raw;
    err.textContent = '';
    if (navigator.onLine === false) { try { const n = enqueue({ kind, prompt: p }); out.replaceChildren(h('p', { class: 'note' }, `Hors ligne : demande gardée sur ton appareil (${n} en attente). Elle sera envoyée automatiquement au retour de la connexion ; le résultat apparaîtra dans Fichiers.`)); } catch (e) { err.textContent = e.message; } return; }
    out.replaceChildren(h('p', { class: 'note' }, 'Génération en cours (peut prendre du temps)…')); go.disabled = true;
    try {
      const d = await callFunction('hf-image', { kind, prompt: p });
      if (!isSupabaseUrl(d.url)) throw new Error('Réponse sans fichier valide.');
      out.replaceChildren(mediaEl(kind === 'tts' || kind === 'music' ? 'audio' : kind, d.url, p), mediaActions(d.url, `terminator-${kind}`, kind === 'tts' ? 'voice' : kind));
    } catch (e) { out.replaceChildren(); if (e instanceof TypeError) { try { enqueue({ kind, prompt: p }); err.textContent = 'Connexion perdue : demande gardée, elle sera envoyée au retour du réseau.'; } catch (q) { err.textContent = q.message; } } else err.textContent = e.message; }
    go.disabled = false;
  };
  const thumbs = kind === 'image' ? recentThumbs((u, t) => out.replaceChildren(mediaEl('image', u, t), mediaActions(u, 'terminator-image', 'image'))) : '';
  return [h('div', { class: 'panel promptbox' }, prompt, style, err), out, thumbs, h('div', { class: 'btnrow gorow' }, go)];
}

function gestionView() {
  if (!session()) return [loginPanel()];
  const err = h('p', { class: 'err', role: 'alert' }); const ok = h('p', { class: 'note', role: 'status' }); const out = h('div');
  const flash = (m) => { ok.textContent = m; err.textContent = ''; };
  const fail = (e) => { err.textContent = e.message; ok.textContent = ''; };
  const act = (fn) => async () => { try { await fn(); } catch (e) { fail(e); } };
  const fld = (label, el) => h('label', { class: 'fld' }, h('small', {}, label), el);
  const num = (v, min = 0) => h('input', { type: 'number', inputmode: 'numeric', min, value: v });
  const toggle = (label, on) => { const c = h('input', { type: 'checkbox', checked: on ? '' : false }); return [c, h('label', { class: 'opt' }, c, label)]; };
  const load = async () => {
    try {
      if (!(await isAdmin())) { out.replaceChildren(h('div', { class: 'panel' }, h('b', {}, 'Accès réservé'), h('p', { class: 'note' }, 'Cette page est réservée à l’administrateur.'))); return; }
      paint(await adminOverview(), await adminCatalog());
    } catch (e) { fail(e); }
  };
  const paint = (o, cat) => {
    const [pEn, pEnRow] = toggle('Génération rapide payante activée', o.paid.enabled);
    const pBud = num(o.paid.daily_budget_cents); const pVid = num(o.paid.user_daily_video); const pMus = num(o.paid.user_daily_music);
    const saveP = act(async () => {
      const patch = paidPatch({ enabled: pEn.checked, mode: 'always', budget: pBud.value, video: pVid.value, music: pMus.value });
      if (patch.enabled && !o.paid.enabled && !confirm('Activer la génération payante ? Elle dépense de l’argent réel, dans la limite du budget du jour.')) return;
      await setPaid(patch); flash('Génération payante enregistrée.'); load();
    });
    const paidPanel = h('div', { class: 'panel m-enter' }, h('h2', {}, 'Génération rapide (payante)'), pEnRow, fld('Budget par jour (centimes de dollar ; 0 = rien ne part)', pBud),
      fld('Limite par utilisateur et par jour : vidéos', pVid), fld('Limite par utilisateur et par jour : musiques', pMus),
      h('p', { class: 'note' }, `Dépense estimée sur 24 h : ${(o.spent_24h_cents / 100).toFixed(2)} $.`), h('div', { class: 'btnrow' }, h('button', { type: 'button', onclick: saveP }, 'Enregistrer')));

    const [cEn, cEnRow] = toggle('Crédits et paiement MAYA-PAY activés', o.credits.enabled);
    const cName = h('input', { type: 'text', maxlength: 40, value: o.credits.merchant_name }); const cOr = h('input', { type: 'tel', inputmode: 'tel', value: o.credits.merchant_orange || '' }); const cMo = h('input', { type: 'tel', inputmode: 'tel', value: o.credits.merchant_moov || '' });
    const k = o.credits; // coûts par création : calculés par les règles de prix, valeurs de secours conservées
    const saveC = act(async () => {
      await setCredits(creditsPatch({ enabled: cEn.checked, name: cName.value, orange: cOr.value, moov: cMo.value, video: k.video_credits, music: k.music_credits_per_30s, image: k.image_credits ?? '', imageRef: k.image_ref_credits ?? '' })); flash('Crédits enregistrés.'); load();
    });
    const credPanel = h('div', { class: 'panel m-enter' }, h('h2', {}, 'Crédits et MAYA-PAY'), cEnRow, fld('Nom affiché sur le paiement', cName), fld('Ton numéro Orange Money', cOr), fld('Ton numéro Moov Money', cMo),
      h('p', { class: 'note' }, `Ventes confirmées sur 7 jours : ${o.sales_7d_fcfa} FCFA. Les paiements arrivent sur ces numéros.`), h('div', { class: 'btnrow' }, h('button', { type: 'button', onclick: saveC }, 'Enregistrer')));

    const pId = h('input', { type: 'text', maxlength: 40, placeholder: 'identifiant (ex. standard)' }); const pLab = h('input', { type: 'text', maxlength: 60 });
    const pCr = num('', 1); const pPr = num('', 1); const pSort = num(0); const [pAct, pActRow] = toggle('Pack visible par les clients', true);
    const fill = (p) => { pId.value = p.id; pLab.value = p.label; pCr.value = p.credits; pPr.value = p.price_fcfa; pSort.value = p.sort; pAct.checked = p.active; };
    const saveK = act(async () => { await savePack({ id: pId.value, label: pLab.value, credits: pCr.value, price: pPr.value, active: pAct.checked, sort: pSort.value }); flash('Pack enregistré.'); load(); });
    const packPanel = h('div', { class: 'panel m-enter' }, h('h2', {}, 'Packs de crédits'),
      ...o.packs.map((p) => h('button', { type: 'button', class: `packrow${p.active ? '' : ' off'}`, onclick: () => fill(p) }, h('span', {}, `${p.label} — ${p.credits} crédits`), h('b', {}, `${p.price_fcfa} FCFA${p.active ? '' : ' (masqué)'}`))),
      h('p', { class: 'note' }, 'Touche un pack pour le modifier, ou remplis le formulaire pour en créer un.'), fld('Identifiant', pId), fld('Nom', pLab), fld('Crédits', pCr), fld('Prix (FCFA)', pPr), fld('Ordre', pSort), pActRow,
      h('div', { class: 'btnrow' }, h('button', { type: 'button', onclick: saveK }, 'Enregistrer le pack')));

    const checkPanel = h('div', { class: 'panel m-enter' }, h('h2', {}, 'Paiements à vérifier'),
      ...(o.to_check.length ? o.to_check.map((c) => h('div', { class: 'row' }, h('span', {}, `${c.email} — ${c.credits} crédits — ${c.amount_fcfa} FCFA`),
        h('button', { type: 'button', class: 'ghost', onclick: act(async () => { if (!confirm('Contrôle d’abord ton solde Mobile Money : confirmer ce paiement ?')) return; await approveOrder(c.id); flash('Crédits ajoutés.'); load(); }) }, 'Approuver')))
        : [h('p', { class: 'note' }, 'Aucun paiement en attente de contrôle.')]));

    const gMail = h('input', { type: 'email', autocomplete: 'off' }); const gAmt = num('', -100000); const gNote = h('input', { type: 'text', maxlength: 200 });
    const saveG = act(async () => { const r = await grantByEmail(gMail.value, gAmt.value, gNote.value); flash(`Nouveau solde : ${r.balance} crédits.`); gAmt.value = ''; });
    const grantPanel = h('div', { class: 'panel m-enter' }, h('h2', {}, 'Offrir ou retirer des crédits'), fld('E-mail du compte', gMail), fld('Montant (négatif pour retirer)', gAmt), fld('Note', gNote), h('div', { class: 'btnrow' }, h('button', { type: 'button', onclick: saveG }, 'Valider')));
    const cfg = cat.config || {};
    const dec = (v) => h('input', { type: 'text', inputmode: 'decimal', value: v ?? '' });
    const cUsd = dec(cfg.usd_to_fcfa); const cCred = dec(cfg.fcfa_per_credit); const cMar = dec(cfg.margin_pct); const cMin = dec(cfg.min_margin_pct);
    const saveCfg = act(async () => { await savePricingConfig(pricingPatch({ usd: cUsd.value, credit: cCred.value, margin: cMar.value, minMargin: cMin.value })); flash('Règles de prix enregistrées.'); load(); });
    const unitTxt = { per_second: 'par seconde', per_video: 'par vidéo', per_image: 'par image', per_1000_chars: 'par 1 000 caractères', per_request: 'par requête' };
    const modelRows = (cat.models || []).map((m) => {
      const st = (cat.stats_7d || []).find((x) => x.model_id === m.id);
      const [mAct, mActRow] = toggle('Modèle actif', m.active);
      const nIn = h('input', { type: 'text', maxlength: 40, value: m.public_name || '' });
      const pIn = h('input', { type: 'text', inputmode: 'decimal', value: m.price_usd ?? '' }); const sIn = h('input', { type: 'url', placeholder: 'Lien de la page du tarif', value: m.source_url || '' });
      const saveM = act(async () => {
        if (mAct.checked !== m.active) await setModelActive(m.id, mAct.checked);
        if (nIn.value.trim() !== (m.public_name || '')) await renameModel(m.id, nIn.value);
        if (String(pIn.value).trim() !== String(m.price_usd ?? '')) await savePrice({ model: m.id, price: pIn.value, source: sIn.value });
        flash('Modèle enregistré.'); load();
      });
      return h('div', { class: 'row' }, h('b', {}, m.label), h('small', {}, `${m.id} — studio ${m.studio} — tarif ${unitTxt[m.unit] || m.unit}`), mActRow, fld('Nom affiché aux utilisateurs', nIn), fld('Tarif du fournisseur (dollars)', pIn), fld('Source du tarif', sIn),
        h('small', {}, m.checked_at ? `Tarif vérifié le ${String(m.checked_at).slice(0, 10)}.` : 'Tarif non renseigné.'),
        h('small', {}, st ? `7 jours : ${st.jobs} création(s), coût ${st.cost_usd ?? '—'} $, revenus ${st.revenue_fcfa ?? '—'} FCFA, marge ${st.margin_fcfa ?? '—'} FCFA.` : '7 jours : aucune création.'),
        h('div', { class: 'btnrow' }, h('button', { type: 'button', onclick: saveM }, 'Enregistrer')));
    });
    const catPanel = h('div', { class: 'panel m-enter' }, h('h2', {}, 'Modèles et tarifs'),
      h('p', { class: 'note' }, 'Vérifie chaque tarif sur la page du fournisseur avant de le modifier.'),
      ...modelRows);
    const rulePanel = h('div', { class: 'panel m-enter' }, h('h2', {}, 'Règles de prix'), fld('1 dollar = … FCFA', cUsd), fld('1 crédit = … FCFA (valeur de vente)', cCred), fld('Marge visée (%)', cMar), fld('Marge minimale (%)', cMin),
      h('div', { class: 'btnrow' }, h('button', { type: 'button', onclick: saveCfg }, 'Enregistrer les règles')));

    const fold = (panel, open = false) => { const t = panel.querySelector('h2'); const d = h('details', { class: 'adm', open: open ? '' : false }, h('summary', {}, t.textContent)); t.remove(); d.append(panel); return d; };
    out.replaceChildren(fold(checkPanel, o.to_check.length > 0), fold(grantPanel), fold(packPanel), fold(credPanel), fold(paidPanel), fold(rulePanel), fold(catPanel));
  };
  load();
  return [err, ok, out];
}

function creditsView() {
  if (!session()) return [loginPanel()];
  const err = h('p', { class: 'err', role: 'alert' }); const out = h('div');
  let pc = new AbortController(); later(() => pc.abort());
  const load = async () => { try { err.textContent = ''; paint(await creditOverview()); } catch (e) { err.textContent = e.message; } };
  const orderCard = (ord) => {
    const msg = h('p', { class: 'note' }, describeOrder({ state: ord.status === 'to_check' || ord.status === 'expired' ? ord.status : 'pending' }).text);
    const url = safeUrl(ord.url) || mayaPayUrl(ord.maya_id);
    const verify = h('button', { type: 'button' }, 'Vérifier');
    const box = h('div', { class: 'panel m-enter' }, h('b', {}, `${plural(ord.credits)} — ${ord.amount_fcfa} FCFA`), msg);
    if (url) box.append(h('a', { class: 'btnlink', href: url, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir le paiement MAYA-PAY'));
    box.append(h('div', { class: 'btnrow' }, verify), h('p', { class: 'note' }, 'Sur Android, MAYA-PAY peut te demander d’utiliser son application pour payer. Ensuite, reviens ici : les crédits arrivent dès que le paiement est confirmé.'));
    const apply = (r) => { msg.textContent = describeOrder(r).text; if (r.state === 'paid') load(); };
    verify.onclick = async () => { verify.disabled = true; try { apply(await checkOrder(ord.id)); } catch (e) { msg.textContent = e.message; } verify.disabled = false; };
    if (ord.status === 'pending') watchOrder(ord.id, { signal: pc.signal, onUpdate: (r) => { if (r.state !== 'paid') msg.textContent = describeOrder(r).text; } }).then((r) => { if (r && r.state === 'paid') apply(r); }).catch((e) => { msg.textContent = e.message; });
    return box;
  };
  const paint = (o, cat) => {
    pc.abort(); pc = new AbortController();
    const kids = [h('div', { class: 'panel creditbal m-enter' }, h('small', {}, 'Solde'), h('b', {}, plural(o.balance)))];
    if (!o.enabled) { kids.push(h('p', { class: 'note' }, 'L’achat de crédits n’est pas encore ouvert.')); out.replaceChildren(...kids); return; }
    kids.push(h('div', { class: 'panel m-enter' }, h('b', {}, 'Génération rapide'),
      h('p', { class: 'note' }, 'Le coût exact s’affiche dans chaque studio avant le lancement.'),
      h('p', { class: 'note' }, 'Si une création échoue ou est annulée, tes crédits sont remboursés automatiquement.')));
    if (o.order) kids.push(orderCard({ ...o.order, id: o.order.id }));
    const packs = h('div', { class: 'packs' }, o.packs.map((p) => {
      const b = h('button', { type: 'button' }, h('span', {}, `${p.label} — ${plural(p.credits)}`), h('b', {}, `${p.price_fcfa} FCFA`));
      b.onclick = async () => {
        err.textContent = ''; packs.querySelectorAll('button').forEach((x) => { x.disabled = true; });
        try { const r = await buyPack(p.id); paint({ ...o, order: { id: r.orderId, status: 'pending', credits: r.credits, amount_fcfa: r.amount, url: r.payUrl } }); }
        catch (e) { err.textContent = e.message; packs.querySelectorAll('button').forEach((x) => { x.disabled = false; }); }
      };
      return b;
    }));
    kids.push(h('div', { class: 'panel m-enter' }, h('h2', {}, 'Recharger'), packs, h('p', { class: 'note' }, 'Paiement par Orange Money ou Moov Money, confirmé automatiquement par SMS.')));
    kids.push(h('div', { class: 'panel m-enter ledger' }, h('h2', {}, 'Historique'),
      ...(o.history.length ? o.history.map((l) => h('div', { class: 'row' }, h('span', {}, REASON_LABEL[l.reason] || 'Mouvement'), h('b', { class: l.delta > 0 ? 'plus' : 'minus' }, `${l.delta > 0 ? '+' : '−'}${Math.abs(l.delta)}`), h('small', {}, ago(l.at)))) : [h('p', { class: 'note' }, 'Aucun mouvement pour l’instant.')])));
    out.replaceChildren(...kids);
  };
  load();
  const adminLink = h('div');
  isAdmin().then((a) => { if (a) adminLink.replaceChildren(h('a', { class: 'btnlink', href: '#/gestion' }, 'Administration')); }).catch(() => { });
  return [err, out, adminLink];
}

function genView(kind) {
  if (!session()) return [loginPanel()];
  const isImg = kind === 'image'; const isVoice = kind === 'voice';
  const T = isVoice
    ? { ph: 'Écris le texte à faire dire (5 000 caractères maximum)…', go: 'Demander la voix', dur: { min: 0, max: 0, def: 0 }, note: 'Choisis la voix, la langue, la vitesse et l’émotion. Le coût dépend du nombre de caractères et il est confirmé avant l’envoi. Écoute le résultat avant de le télécharger ; il reste aussi dans Fichiers.' }
    : isImg
    ? { ph: 'Décris l’image (sujet, lumière, ambiance)…', go: 'Demander l’image', dur: { min: 0, max: 0, def: 0 }, note: 'Choisis 1 à 4 variantes (coût total confirmé avant l’envoi). Avec « + Image de référence », l’image est transformée selon ta description (prix différent, affiché avant l’envoi). Le résultat reste dans Fichiers.' }
    : kind === 'video'
    ? { ph: 'Décris la vidéo (courte, en anglais si possible)…', go: 'Demander la vidéo', dur: VIDEO_RANGE, note: 'Choisis la durée de 2 à 6 secondes (génération rapide). Compte quelques minutes par vidéo.' }
    : { ph: 'Décris la musique (style, ambiance)…', go: 'Demander la musique', dur: MUSIC_RANGE, note: 'Choisis la durée de 5 secondes à 3 min 45 s. Compte quelques minutes par morceau.' };
  const prompt = h('textarea', { rows: isVoice ? 6 : 3, maxlength: isVoice ? MAX_VOICE_CHARS : 1000, placeholder: T.ph, 'aria-label': T.ph });
  const secs = h('input', { type: 'number', inputmode: 'numeric', min: T.dur.min, max: T.dur.max, step: 1, value: T.dur.def, 'aria-label': `Durée en secondes (${T.dur.min} à ${T.dur.max})` });
  const durLabel = h('label', { class: 'note' }, `Durée en secondes (${T.dur.min} à ${T.dur.max}) :`, secs); durLabel.hidden = isImg || isVoice;
  const styleSel = h('select', { 'aria-label': 'Style de l’image' }, ...[['libre', 'Style libre'], ['photo', 'Photo réaliste'], ['illustration', 'Illustration'], ['affiche', 'Affiche publicitaire'], ['logo', 'Logo']].map(([v, t]) => h('option', { value: v }, t)));
  const countSel = h('select', { 'aria-label': 'Nombre d’images' }, ...[1, 2, 3, 4].map((v) => h('option', { value: String(v) }, v === 1 ? '1 image' : `${v} variantes`)));
  const imgFmt = h('select', { 'aria-label': 'Format de l’image' }, ...[['1:1', 'Carré 1:1 (réseaux sociaux)'], ['16:9', 'Horizontal 16:9'], ['9:16', 'Vertical 9:16 (stories)']].map(([v, t]) => h('option', { value: v }, t)));
  const modelLine = h('p', { class: 'note' });
  const voiceSel = h('select', { 'aria-label': 'Voix' }, ...VOICES.map(([v, t]) => h('option', { value: v }, t)));
  const langSel = h('select', { 'aria-label': 'Langue du texte' }, ...VOICE_LANGUAGES.map(([v, t]) => h('option', { value: v }, t)));
  const emoSel = h('select', { 'aria-label': 'Émotion' }, ...VOICE_EMOTIONS.map(([v, t]) => h('option', { value: v }, t)));
  const speedIn = h('input', { type: 'range', min: 0.5, max: 2, step: 0.1, value: 1, 'aria-label': 'Vitesse de la voix' }); const speedOut = h('output', {}, '×1');
  speedIn.addEventListener('input', () => { speedOut.textContent = `×${Number(speedIn.value).toFixed(1).replace(/\.0$/, '')}`; });
  const counter = h('p', { class: 'note', 'aria-live': 'polite' });
  const fmt = h('select', { 'aria-label': 'Format de la vidéo' }, ...[['16:9', 'Horizontal 16:9 (YouTube, Facebook)'], ['9:16', 'Vertical 9:16 (TikTok, Reels)'], ['1:1', 'Carré 1:1'], ['auto', 'Comme l’image de départ']].map(([v, t]) => h('option', { value: v, ...(v === 'auto' ? { hidden: '', disabled: '' } : {}) }, t)));
  const instr = h('input', { type: 'checkbox', checked: '' }); const lyr = h('textarea', { rows: 4, maxlength: 1000, placeholder: 'Paroles (facultatif). Structure possible : [Verse], [Chorus]…', 'aria-label': 'Paroles' }); lyr.hidden = true;
  instr.addEventListener('change', () => { lyr.hidden = instr.checked; });
  let refPath = ''; let refBusy = false; let refUrl = '';
  const refInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: '', 'aria-hidden': 'true' });
  const refAdd = h('button', { type: 'button', class: 'ghost', 'aria-label': isImg ? 'Ajouter une image de référence' : 'Ajouter une image de départ' }, isImg ? '+ Image de référence' : '+ Image de départ');
  const refSwap = h('button', { type: 'button', class: 'ghost' }, 'Remplacer'); const refDel = h('button', { type: 'button', class: 'ghost' }, 'Supprimer');
  const refThumb = h('img', { alt: isImg ? 'Image de référence choisie' : 'Image de départ choisie', class: 'refthumb' }); const refMsg = h('p', { class: 'note', role: 'status' });
  const refBox = h('div', { class: 'btnrow' }, refAdd, refThumb, refSwap, refDel);
  const autoOpt = Array.from(fmt.options).find((o) => o.value === 'auto');
  const syncRef = () => {
    const has = !!refPath;
    refAdd.hidden = has || refBusy; refThumb.hidden = !has; refSwap.hidden = !has; refDel.hidden = !has; refAdd.disabled = refBusy; refSwap.disabled = refBusy; refDel.disabled = refBusy;
    autoOpt.hidden = !has; autoOpt.disabled = !has;
    if (has && fmt.dataset.auto !== '1') { fmt.value = 'auto'; fmt.dataset.auto = '1'; }
    if (!has) { if (fmt.value === 'auto') fmt.value = '16:9'; delete fmt.dataset.auto; }
    if (refUrl) { refThumb.src = refUrl; }
  };
  const clearRef = async (removeFile) => { const old = refPath; refPath = ''; if (refUrl) { refUrl = ''; refThumb.removeAttribute('src'); } refMsg.textContent = ''; syncRef(); if (removeFile && old) await removeRef(old); loadInfo(); };
  const pickRef = async () => {
    const f = refInput.files && refInput.files[0]; refInput.value = ''; if (!f) return;
    err.textContent = ''; const bad = checkRefFile(f); if (bad) { err.textContent = bad; return; }
    refBusy = true; syncRef(); refMsg.textContent = 'Envoi de l’image…';
    try {
      const { blob, thumb } = await shrinkToBlob(f); const file = new File([blob], 'ref.jpg', { type: 'image/jpeg' });
      const path = await uploadRef(file); const old = refPath;
      refPath = path; refUrl = thumb; refMsg.textContent = 'Image prête.'; if (old) await removeRef(old);
    } catch (e) { err.textContent = e instanceof TypeError ? 'Pas de connexion : l’image n’a pas pu être envoyée.' : e.message; refMsg.textContent = ''; }
    refBusy = false; syncRef(); loadInfo();
  };
  refInput.addEventListener('change', pickRef);
  refAdd.onclick = () => refInput.click(); refSwap.onclick = () => refInput.click(); refDel.onclick = () => clearRef(true);
  const extra = isVoice ? [h('label', { class: 'note' }, 'Voix :', voiceSel), h('label', { class: 'note' }, 'Langue :', langSel), h('label', { class: 'note' }, 'Émotion :', emoSel), h('label', { class: 'note' }, 'Vitesse :', speedIn, speedOut), counter] : isImg ? [h('label', { class: 'note' }, 'Style :', styleSel), h('label', { class: 'note' }, 'Format :', imgFmt), h('label', { class: 'note' }, 'Nombre d’images :', countSel), refInput, refBox, refMsg] : kind === 'video' ? [h('label', { class: 'note' }, 'Format :', fmt), refInput, refBox, refMsg] : [h('label', { class: 'opt' }, instr, 'Instrumental (sans paroles)'), lyr];
  const readSecs = () => { if (isImg || isVoice) return null; const n = Math.round(Number(secs.value)); return Number.isFinite(n) && n >= T.dur.min && n <= T.dur.max ? n : null; };
  const err = h('p', { class: 'err', role: 'alert' }); const out = h('div', { class: 'out' });
  const wallet = h('p', { class: 'note' }); let walletInfo = null;
  let info = null; let infoSeq = 0;
  const showInfo = () => { modelLine.textContent = info && info.available ? `Modèle : ${info.name}${info.offert ? ' — offerte avec ton bonus du jour' : info.credits ? ` — ${plural(info.credits)} pour cette demande` : ''}.` : info && isVoice ? 'Le Studio Voix n’est pas disponible pour le moment.' : info && isImg ? (refPath ? 'L’image de référence n’est pas disponible pour le moment. Supprime l’image pour générer à partir du texte.' : 'Le Studio Image n’est pas disponible pour le moment.') : ''; if (isImg || isVoice) go.disabled = !!(info && !info.available); };
  const loadInfo = async () => { const n = ++infoSeq; try { const r = await studioInfo(kind, readSecs(), !!refPath, isVoice ? prompt.value.length : null); const free = kind === 'music' && offered(await bonusStatus().catch(() => null), readSecs()); if (n === infoSeq) { info = free && r ? { ...r, credits: 0, offert: true } : r; showInfo(); showWallet(); } } catch { /* l'affichage du prix est facultatif : la demande reste vérifiée par le serveur */ } };
  secs.addEventListener('change', loadInfo); loadInfo();
  if (isVoice) {
    let t = null; const upd = () => { const n = prompt.value.length; counter.textContent = `${n} / ${MAX_VOICE_CHARS} caractères.`; clearTimeout(t); t = setTimeout(loadInfo, 400); };
    prompt.addEventListener('input', upd); later(() => clearTimeout(t)); upd();
  }
  const showWallet = () => {
    if (!walletInfo) return;
    const c = info?.offert ? 0 : info && info.available && info.credits ? info.credits : genCost(walletInfo.costs, kind, readSecs() || 0);
    wallet.replaceChildren(`Solde : ${plural(walletInfo.balance)}.${c ? ` Génération rapide : ${plural(c)} pour cette demande.` : ''} `, h('a', { href: '#/credits' }, 'Recharger'));
  };
  secs.addEventListener('input', showWallet);
  creditOverview().then((o) => { if (o && o.enabled) { walletInfo = o; showWallet(); } }).catch(() => { });
  const go = h('button', { type: 'button' }, T.go);
  const ac = new AbortController(); later(() => ac.abort());
  const watch = (job) => {
    const msg = h('p', { class: 'note' }, 'En file d’attente…'); const bar = h('progress', { max: 100, value: 0 }); const holder = h('div', { class: 'gencard' });
    const stop = h('button', { type: 'button', class: 'ghost' }, 'Annuler');
    holder.append(h('p', { class: 'genp' }, `« ${(job.prompt || '').slice(0, 80)} »`), msg, bar, stop); out.prepend(holder);
    stop.onclick = async () => { stop.disabled = true; try { await cancelGen(job.id); } catch (e) { err.textContent = e.message; stop.disabled = false; } };
    watchGen(job.id, { signal: ac.signal, onUpdate: (j) => {
      const d = describeGen(j); msg.textContent = d.text; if (d.pct == null) bar.removeAttribute('value'); else bar.value = d.pct;
      if (d.final) stop.remove();
      if (j.url) { bar.remove(); holder.append(mediaEl(isImg ? 'image' : kind === 'video' ? 'video' : 'audio', j.url, job.prompt || ''), mediaActions(j.url, `terminator-${kind}`, isImg ? 'image' : kind)); }
      else if (j.resultUnreachable) { bar.remove(); msg.textContent = 'Terminée. Le lien n’a pas pu être chargé : ouvre Fichiers.'; }
      else if (d.final) bar.remove();
    } }).catch((e) => { msg.textContent = ''; bar.remove(); stop.remove(); err.textContent = e.message; });
  };
  tracked(kind).forEach(watch);
  go.onclick = async () => {
    const raw = prompt.value.trim(); if (!raw) return; err.textContent = '';
    const sec = readSecs(); if (!isImg && !isVoice && sec === null) { err.textContent = `Choisis une durée entière entre ${T.dur.min} et ${T.dur.max} secondes.`; return; }
    const n = isImg ? Math.min(4, Math.max(1, Math.round(Number(countSel.value)) || 1)) : 1;
    const text = isImg ? stylePrompt(raw, styleSel.value) : raw;
    const params = buildParams(kind, { seconds: sec, lyrics: lyr.value, instrumental: instr.checked, format: isImg ? imgFmt.value : fmt.value, imagePath: refPath, voiceId: voiceSel.value, speed: speedIn.value, emotion: emoSel.value, language: langSel.value });
    if (isVoice) {
      const cr = info && info.available && info.credits ? info.credits : 0;
      if (cr && !confirm(`Lancer la voix : ${plural(cr)} pour ${raw.length} caractère${raw.length > 1 ? 's' : ''}. Confirmer ?`)) return;
    }
    if (n > 1) {
      const unit = info && info.available && info.credits ? info.credits : 0;
      const ask = unit ? `Lancer ${n} images : ${plural(unit * n)} au total (${plural(unit)} par image). Chaque image est débitée séparément. Confirmer ?` : `Lancer ${n} images ? Chaque image est débitée séparément. Confirmer ?`;
      if (!confirm(ask)) return;
    }
    go.disabled = true; let started = 0;
    for (let i = 0; i < n; i++) {
      try {
        const d = await enqueueGen(kind, text, params); watch({ id: d.id, prompt: raw }); started++;
        if (walletInfo && d.credits_charged > 0) { walletInfo = { ...walletInfo, balance: d.balance }; showWallet(); }
      } catch (e) {
        if (e instanceof TypeError) {
          try { for (let k = started; k < n; k++) enqueue({ kind, prompt: text, params }); started = n; err.textContent = 'Pas de connexion : demande gardée sur ton appareil, elle sera envoyée au retour du réseau.'; } catch (q) { err.textContent = q.message; }
        } else err.textContent = n > 1 ? `${started} image${started > 1 ? 's' : ''} sur ${n} lancée${started > 1 ? 's' : ''}. ${e.message}` : e.message;
        break;
      }
    }
    if (started > 0) { prompt.value = ''; prompt.dispatchEvent(new Event('input')); if (refPath) { refPath = ''; clearRef(false); } }
    go.disabled = !!((isImg || isVoice) && info && !info.available);
  };
  if (kind === 'video' || isImg) syncRef();
  return [h('div', { class: 'panel' }, prompt, ...extra, durLabel, modelLine, h('div', { class: 'btnrow' }, go), err, wallet, h('p', { class: 'note' }, T.note)), out];
}

const CONSENT = 'Je confirme que cette voix est la mienne, ou que j’ai l’autorisation explicite de son titulaire. Je n’utiliserai jamais une voix pour tromper, usurper une identité ou frauder.';
function voiceView() {
  if (!session()) return [loginPanel()];
  const name = h('input', { type: 'text', maxlength: 60, placeholder: 'Nom du profil vocal', 'aria-label': 'Nom du profil vocal' });
  const own = h('input', { type: 'checkbox', checked: '' });
  const note = h('textarea', { rows: 2, maxlength: 300, placeholder: 'Si ce n’est pas ta voix : qui t’a autorisé, et comment (obligatoire)', 'aria-label': 'Autorisation' });
  const consent = h('input', { type: 'checkbox' });
  const file = h('input', { type: 'file', accept: 'audio/*', 'aria-label': 'Échantillon audio' });
  const err = h('p', { class: 'err', role: 'alert' });
  const list = asyncBox(() => rest('GET', 'voice_profiles?select=id,name,status,is_own_voice,created_at&order=created_at.desc'),
    (rows, again) => rows.map((v) => h('div', { class: 'panel' }, h('b', {}, v.name), h('p', { class: 'note' }, `${v.is_own_voice ? 'Ma voix' : 'Voix autorisée'} — ${v.status}`),
      h('button', { type: 'button', class: 'link', onclick: async () => {
        try {
          const smp = await rest('GET', `voice_samples?select=storage_path&voice_profile_id=eq.${v.id}`);
          await removeFiles('voice-samples', smp.map((x) => x.storage_path));
          await rest('DELETE', `voice_profiles?id=eq.${v.id}`); again();
        } catch (e) { err.textContent = e.message; }
      } }, 'Supprimer ce profil et ses échantillons'))), 'Aucun profil vocal.');
  const create = h('button', { type: 'button' }, 'Créer le profil vocal');
  create.onclick = async () => {
    err.textContent = '';
    const f = file.files?.[0]; const uid = session().uid;
    if (!name.value.trim()) { err.textContent = 'Donne un nom au profil.'; return; }
    if (!consent.checked) { err.textContent = 'Le consentement est obligatoire.'; return; }
    if (!own.checked && note.value.trim().length < 11) { err.textContent = 'Voix d’un tiers : décris l’autorisation obtenue (11 caractères min.).'; return; }
    if (!f || !f.type.startsWith('audio/') || f.size > 10 * 1024 * 1024) { err.textContent = 'Choisis un fichier audio de 10 Mo maximum.'; return; }
    if (!uid) { err.textContent = 'Reconnecte-toi puis réessaie.'; return; }
    create.disabled = true;
    try {
      const [prof] = await rest('POST', 'voice_profiles', { user_id: uid, name: name.value.trim(), consent_given_at: new Date().toISOString(), consent_text: CONSENT, is_own_voice: own.checked, authorization_note: own.checked ? null : note.value.trim() });
      const path = `${uid}/${prof.id}/${Date.now()}.${(f.name.split('.').pop() || 'audio').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'audio'}`;
      try { await uploadFile('voice-samples', path, f); await rest('POST', 'voice_samples', { voice_profile_id: prof.id, user_id: uid, storage_path: path }); }
      catch (e) { await rest('DELETE', `voice_profiles?id=eq.${prof.id}`).catch(() => {}); throw e; }
      render();
    } catch (e) { err.textContent = e.message; }
    create.disabled = false;
  };
  return [h('h2', {}, 'Voix de synthèse'), ...genView('voice'), h('h2', {}, 'Mes profils vocaux'),
    h('p', { class: 'note' }, 'Le profil, ton consentement et l’échantillon sont enregistrés de façon privée. La synthèse avec une voix clonée n’est pas disponible.'),
    list, h('div', { class: 'panel' }, h('b', {}, 'Nouveau profil'), name,
      h('label', { class: 'opt' }, own, 'C’est ma propre voix'), note,
      h('label', { class: 'opt' }, consent, CONSENT), file, err, h('div', { class: 'btnrow' }, create))];
}

function memoryView() {
  if (!session()) return [loginPanel()];
  const input = h('textarea', { rows: 2, maxlength: 500, placeholder: 'Information à retenir (préférence, projet…)', 'aria-label': 'Nouvelle mémoire' });
  const err = h('p', { class: 'err', role: 'alert' });
  const list = asyncBox(() => rest('GET', 'memories?select=id,content,created_at&order=created_at.desc&limit=50'),
    (rows, again) => rows.map((m) => h('div', { class: 'panel' }, h('p', {}, m.content),
      h('button', { type: 'button', class: 'link', onclick: async () => { try { await rest('DELETE', `memories?id=eq.${m.id}`); again(); } catch (e) { err.textContent = e.message; } } }, 'Supprimer'))), 'Mémoire vide.');
  const add = h('button', { type: 'button' }, 'Enregistrer');
  add.onclick = async () => { const t = input.value.trim(); if (!t) return; try { await rest('POST', 'memories', { user_id: session().uid, content: t }); render(); } catch (e) { err.textContent = e.message; } };
  return [userBar(), h('p', { class: 'note' }, 'Les 15 plus récentes sont ajoutées au contexte du Chat. Tu peux en ajouter depuis une conversation (bouton « Retenir ») et les supprimer à tout moment.'), input, h('div', { class: 'btnrow' }, add), err, list];
}

function commandsView() {
  if (!session()) return [loginPanel()];
  const sel = h('select', { 'aria-label': 'Agent' }); const task = h('textarea', { rows: 4, maxlength: 4000, placeholder: 'Tâche à confier à l’agent…', 'aria-label': 'Tâche' });
  const err = h('p', { class: 'err', role: 'alert' }); const out = h('div', { class: 'msg ai' }); out.hidden = true;
  rest('GET', 'agents?select=slug,name,role&order=name').then((rows) => sel.replaceChildren(...rows.map((a) => h('option', { value: a.slug }, `${a.name} — ${a.role}`)))).then(() => { const m = location.hash.match(/agent=([a-z]+)/); if (m) sel.value = m[1]; }).catch((e) => { err.textContent = e.message; });
  const go = h('button', { type: 'button' }, 'Lancer l’agent');
  go.onclick = async () => {
    const t = task.value.trim(); if (!t) return; err.textContent = ''; out.hidden = true; go.disabled = true;
    try { const d = await callFunction('agent-run', { agent: sel.value, task: t }); out.textContent = d.reply; out.hidden = false; runs.refresh?.(); } catch (e) { err.textContent = e.message; }
    go.disabled = false;
  };
  const runs = asyncBox(() => rest('GET', 'agent_runs?select=id,agent_slug,status,progress,created_at&order=created_at.desc&limit=10'),
    (rows) => rows.map((r) => h('div', { class: 'row' }, h('span', { class: `dot st-${{ done: 'terminee', failed: 'echouee', running: 'cours', waiting_validation: 'validation' }[r.status]}` }), `${r.agent_slug} — ${r.status} (${r.progress} %) — ${new Date(r.created_at).toLocaleString('fr-FR')}`)), 'Aucune exécution pour l’instant.');
  return [userBar(), h('p', { class: 'note' }, 'Chaque agent répond par du texte et n’exécute aucune action externe. L’activité affichée ci-dessous vient des exécutions réelles enregistrées.'), sel, task, h('div', { class: 'btnrow' }, go), err, out, h('h2', {}, 'Exécutions récentes'), runs];
}

function historyView() {
  if (!session()) return [loginPanel()];
  const show = h('div', { class: 'out' }); const err = h('p', { class: 'err', role: 'alert' });
  const q = h('input', { type: 'search', maxlength: 60, placeholder: 'Rechercher dans mes conversations…', 'aria-label': 'Recherche' });
  const convs = h('div', { class: 'list' });
  const loadConvs = async () => {
    err.textContent = '';
    try {
      const term = cleanTerm(q.value);
      const ids = term ? (await rest('GET', msgSearchPath(term))).map((x) => x.conversation_id) : [];
      const rows = await rest('GET', convPath(term, ids));
      convs.replaceChildren(...(rows.length ? rows.map((c) => h('div', { class: 'panel' }, h('b', {}, c.title || 'Conversation'), h('p', { class: 'note' }, ago(c.updated_at)),
        h('div', { class: 'acts' },
          h('button', { type: 'button', class: 'abtn', onclick: async () => {
            try { err.textContent = ''; const m = await rest('GET', `messages?select=role,content&conversation_id=eq.${c.id}&order=created_at.asc&limit=200`); chatLog = toChatLog(m); convId = c.id; location.hash = '#/chat'; } catch (e) { err.textContent = e.message; }
          } }, 'Reprendre'),
          h('button', { type: 'button', class: 'abtn', onclick: async () => {
            if (!isUuid(c.id) || !confirm('Supprimer cette conversation ?')) return;
            try { await rest('DELETE', `messages?conversation_id=eq.${c.id}`); await rest('DELETE', `conversations?id=eq.${c.id}`); if (convId === c.id) { convId = null; chatLog = []; } loadConvs(); } catch (e) { err.textContent = e.message; }
          } }, 'Supprimer')))) : [h('p', { class: 'note' }, term ? 'Aucune conversation trouvée.' : 'Aucune conversation pour l’instant.')]));
    } catch (e) { err.textContent = e.message; }
  };
  let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadConvs, 400); });
  loadConvs();
  const list = asyncBox(() => rest('GET', 'generations?select=id,kind,prompt,status,storage_path,created_at&order=created_at.desc&limit=30'),
    (rows) => rows.map((g) => h('div', { class: 'panel' }, h('b', {}, `${KIND[g.kind] || 'Création'}${g.status === 'failed' ? ' — non aboutie' : ''}`), h('p', { class: 'note' }, (g.prompt || '').slice(0, 120)),
      g.storage_path ? h('button', { type: 'button', class: 'link', onclick: async () => { try { err.textContent = ''; show.replaceChildren(mediaEl({ image: 'image', video: 'video', avatar: 'video' }[g.kind] || 'audio', await signedUrl('creations', g.storage_path), g.prompt || '')); } catch (e) { err.textContent = e.message; } } }, 'Ouvrir') : '')), 'Aucune création pour l’instant.');
  return [userBar(), err, h('h2', {}, 'Conversations'), q, convs, h('h2', {}, 'Créations'), show, list];
}

function marketingView() {
  if (!session()) return [loginPanel()];
  const plat = h('select', { 'aria-label': 'Réseau' }, ...['facebook', 'instagram', 'tiktok', 'youtube', 'autre'].map((p) => h('option', { value: p }, p)));
  const topic = h('textarea', { rows: 3, maxlength: 1500, placeholder: 'Sujet et faits à mettre en avant (l’IA n’inventera rien d’autre)…', 'aria-label': 'Sujet' });
  const err = h('p', { class: 'err', role: 'alert' }); const rep = h('pre', { class: 'note' });
  const act = async (body) => { err.textContent = ''; try { return await callFunction('marketing', body); } catch (e) { err.textContent = e.message; return null; } };
  const draft = h('button', { type: 'button' }, 'Rédiger un brouillon');
  draft.onclick = async () => { if (!topic.value.trim()) return; draft.disabled = true; if (await act({ action: 'draft', platform: plat.value, topic: topic.value.trim() })) render(); draft.disabled = false; };
  const report = h('button', { type: 'button' }, 'Rapport réel');
  report.onclick = async () => { const d = await act({ action: 'report' }); if (d) rep.textContent = `Publications : ${d.total}\n${Object.entries(d.par_statut).map(([k, v]) => `${k} : ${v}`).join('\n')}\nVues/clics/inscriptions : ${d.vues_clics_inscriptions}`; };
  const list = asyncBox(() => rest('GET', 'social_posts?select=id,platform,content,status&order=created_at.desc&limit=20'),
    (rows) => rows.map((p) => h('div', { class: 'panel' }, h('b', {}, `${p.platform} — ${p.status}`), h('p', { class: 'msg' }, p.content),
      h('div', { class: 'btnrow' },
        ['draft', 'pending_approval'].includes(p.status) ? h('button', { type: 'button', onclick: async () => { if (await act({ action: 'approve', post_id: p.id })) render(); } }, 'Valider (moi)') : '',
        ['draft', 'pending_approval'].includes(p.status) ? h('button', { type: 'button', onclick: async () => { if (await act({ action: 'reject', post_id: p.id })) render(); } }, 'Rejeter') : '',
        p.status === 'approved' ? h('button', { type: 'button', onclick: () => act({ action: 'publish', post_id: p.id }) }, 'Publier') : ''))), 'Aucune publication.');
  return [userBar(), h('p', { class: 'note' }, 'Rien n’est publié sans ta validation. La publication automatique n’est pas branchée (aucune intégration officielle) : le bouton Publier te le dira clairement.'),
    plat, topic, h('div', { class: 'btnrow' }, draft, report), err, rep, list];
}

const VIEWS = {
  chat: chatView,
  image: () => genView('image'),
  musique: () => genView('music'),
  video: () => genView('video'),
  voix: voiceView,
  avatar: () => (session() ? avatarView({ h, shrinkToBlob, later }) : [loginPanel()]),
  memoire: memoryView,
  commandes: commandsView,
  historique: historyView,
  modeles: () => gestionView(),
  marketing: marketingView,
  agents: agentsView, automatisation: automationView, montage: montageView,
  credits: creditsView, gestion: gestionView,
  accueil: homeView, plus: plusView, studio: studioView, tableau: tableauView, fichiers: filesView,
  securite: () => [h('p', { class: 'lead' }, 'Autonomie supervisée : l’humain décide pour toute action sensible.'),
    ...[['Niveau 1 — faible', 'Analyse, recherche locale, organisation. Automatique seulement si la politique l’autorise.'],
        ['Niveau 2 — moyen', 'Modification de fichiers, publication. Confirmation humaine obligatoire.'],
        ['Niveau 3 — élevé', 'Suppression irréversible, transactions, permissions. Autorisation explicite obligatoire.']]
      .map(([t, d], i) => h('div', { class: 'panel m-enter', vars: { '--i': i } }, h('b', {}, t), h('p', {}, d))),
    h('p', { class: 'note' }, 'Toute action sensible demande ta validation avant d’être exécutée.')],
  reglages: () => {
    const cur = motion.settings.motion || 'auto';
    const opts = [['auto', 'Automatique (recommandé)'], ['off', 'Réduire les animations (aucune)'], ['lite', 'Légères'], ['standard', 'Standard'], ['rich', 'Riches (3D si possible)']];
    const acct = session() ? h('div', { class: 'panel m-enter' }, h('h2', {}, 'Compte'), h('p', {}, session().email || 'utilisateur'), h('div', { class: 'btnrow' }, h('button', { type: 'button', class: 'danger', onclick: doSignOut }, 'Se déconnecter'))) : loginPanel();
    const more = h('div', { class: 'panel m-enter' }, h('h2', {}, 'Plus'), ...[['credits', 'Crédits'], ['securite', 'Centre de sécurité'], ['memoire', 'Mémoire'], ['apropos', 'À propos et limites']].map(([id, t]) => h('a', { class: 'row link-row', href: `#/${id}` }, `${t} ›`)));
    return [acct, h('div', { class: 'panel m-enter' }, h('h2', {}, 'Animations'), chip(),
      ...opts.map(([v, l]) => h('label', { class: 'opt' },
        h('input', { type: 'radio', name: 'mo', value: v, checked: v === cur ? '' : false, onchange: () => motion.setPreference(v) }), l)),
      h('p', { class: 'note' }, 'Le réglage « réduire les animations » d’Android est toujours respecté.')), more];
  },
  apropos: () => [h('div', { class: 'panel m-enter' }, h('b', {}, 'TERMINATOR JEPA — projet expérimental'),
    h('p', {}, 'TERMINATOR JEPA est un laboratoire d’IA modulaire : réfléchir, créer et automatiser, sous ta supervision.'),
    h('p', {}, `Version ${APP_VERSION}.`))],
};

function agentsView() {
  if (!session()) return [loginPanel()];
  const canvas = h('canvas', { class: 'viz', role: 'img', 'aria-label': 'Agents' }); const g = canvas.getContext('2d');
  const info = h('p', { class: 'note' }); const list = h('div', { class: 'list' }); const err = h('p', { class: 'err', role: 'alert' });
  const collab = h('b', {}, 'Chargement…'); const bar = h('i', {}); const strip = h('div', { class: 'panel collab' }, collab, h('div', { class: 'boot-track' }, bar));
  let st = null;
  const draw = () => {
    if (!st) return;
    const dpr = motion.profile === 'rich' ? Math.min(devicePixelRatio || 1, 2) : 1; const w = canvas.clientWidth || 320; const hh = 260;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawAgents(g, st, w, hh);
  };
  const STATUS = { running: 'cours', done: 'terminee', failed: 'echouee', waiting_validation: 'validation' };
  async function load() {
    err.textContent = '';
    try {
      const [ags, runs] = await Promise.all([rest('GET', 'agents?select=slug,name&order=name'), rest('GET', 'agent_runs?select=agent_slug,status,progress,created_at&order=created_at.desc&limit=100')]);
      const last = new Map(); for (const r of runs) if (!last.has(r.agent_slug)) last.set(r.agent_slug, r);
      st = { agents: ags.map((a) => { const r = last.get(a.slug); return { id: a.slug, name: a.name, status: r ? (STATUS[r.status] || 'attente') : 'attente', progress: r ? Math.min(1, Math.max(0, (r.progress || 0) / 100)) : 0, at: r?.created_at }; }), messages: [], validations: [] };
      info.textContent = `${runs.length} exécution(s) enregistrée(s) — ${st.agents.filter((a) => a.status === 'cours').length} en cours. Données réelles ; un agent sans exécution est « en attente ».`;
      list.replaceChildren(...st.agents.map((a) => h('div', { class: 'row' }, h('span', { class: `dot st-${a.status}` }), `${a.name} — ${LABELS[a.status]}${a.at ? ' — ' + new Date(a.at).toLocaleString('fr-FR') : ''}`)));
      const run = st.agents.filter((a) => a.status === 'cours').length;
      collab.textContent = run ? `Collaboration en cours… ${run} agent(s) actif(s)` : 'Aucun agent actif pour le moment.'; bar.style.setProperty('--p', `${Math.round(run / Math.max(1, st.agents.length) * 100)}%`);
      draw();
    } catch (e) { err.textContent = e.message; }
  }
  const refreshBtn = h('button', { type: 'button', onclick: load }, 'Actualiser');
  const autoBtn = h('button', { type: 'button', onclick: () => { location.hash = '#/automatisation'; } }, 'Automatisation');
  addEventListener('resize', draw); later(() => removeEventListener('resize', draw));
  requestAnimationFrame(load);
  return [userBar(), canvas, strip, info, err, h('div', { class: 'btnrow' }, refreshBtn, autoBtn), list];
}

function automationView() {
  if (!session()) return [loginPanel()];
  const err = h('p', { class: 'err', role: 'alert' }); const info = h('p', { class: 'note', role: 'status' });
  const names = new Map(); const openSteps = new Set(); let alive = true; later(() => { alive = false; });
  const say = (e) => { err.textContent = e ? autoError(e) : ''; };
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR') : '—');
  const act = (btn, fn) => async () => { say(); btn.disabled = true; try { await fn(); await reloadAll(); } catch (e) { say(e); } btn.disabled = false; };
  const btn = (label, fn) => { const b = h('button', { type: 'button', class: 'abtn' }, label); b.onclick = act(b, fn); return b; };
  const section = (title, load, paint, empty) => {
    const box = h('div', { class: 'list' }, h('p', { class: 'note' }, 'Chargement…'));
    const reload = async () => {
      try { const rows = await load(); if (alive) box.replaceChildren(...(rows.length ? rows.map(paint) : [h('p', { class: 'note' }, empty)])); }
      catch (e) { if (alive) box.replaceChildren(h('p', { class: 'err' }, autoError(e))); }
    };
    return { el: [h('h2', {}, title), box], reload };
  };
  const card = (o) => h('div', { class: 'panel auto-item' },
    h('div', { class: 'row' }, h('span', { class: `dot st-${o.dot}` }), h('b', {}, o.title)),
    h('p', { class: 'note' }, o.meta), o.sub ? h('p', { class: 'note' }, o.sub) : '',
    o.text ? h('pre', { class: 'note result' }, o.text) : '', o.fail ? h('p', { class: 'err' }, o.fail) : '', o.extra || '',
    h('div', { class: 'acts' }, ...(o.actions || [])));
  const steps = (id) => {
    const d = h('details', { class: 'steps' }, h('summary', {}, 'Étapes')); const body = h('div', { class: 'list' }); d.append(body);
    const fill = async () => {
      try {
        const rows = await rest('GET', `tasks?select=position,agent_slug,step_kind,status,result&mission_id=eq.${id}&order=position`);
        body.replaceChildren(...rows.map((t) => h('div', {}, h('div', { class: 'row' }, h('span', { class: `dot st-${STATE[t.status]}` }),
          `${t.step_kind === 'plan' ? 'Plan' : t.step_kind === 'final' ? 'Réponse finale' : `Étape ${t.position}`} — ${names.get(t.agent_slug) || t.agent_slug} — ${LABELS[STATE[t.status]]}`),
          t.step_kind === 'work' && t.status === 'done' && t.result?.text ? h('pre', { class: 'note result' }, clip(t.result.text, 800)) : '')));
      } catch (e) { body.replaceChildren(h('p', { class: 'err' }, autoError(e))); }
    };
    d.addEventListener('toggle', () => { if (d.open) { openSteps.add(id); fill(); } else openSteps.delete(id); });
    if (openSteps.has(id)) { d.open = true; fill(); }
    return d;
  };
  const decide = (kind, id, ok) => (kind === 'mission' ? rpc('agent_mission_decide', { p_mission: id, p_approve: ok }) : rpc('agent_task_decide', { p_task: id, p_approve: ok }));
  const decisions = (kind, id) => [btn('Approuver', () => decide(kind, id, true)), btn('Rejeter', () => decide(kind, id, false))];

  const missions = section('Missions', () => rest('GET', 'agent_missions?select=id,goal,status,result,error_code,origin,created_at&order=created_at.desc&limit=15'),
    (m) => card({ dot: STATE[m.status], title: clip(m.goal, 90), meta: `${LABELS[STATE[m.status]]} • ${ago(m.created_at)}${m.origin === 'schedule' ? ' • planifiée' : ''}`,
      text: m.result, fail: m.error_code ? failLabel(m.error_code) : '', extra: steps(m.id),
      actions: canDecide(m.status) ? decisions('mission', m.id) : canCancel(m.status) ? [btn('Annuler', () => rpc('agent_cancel', { p_kind: 'mission', p_id: m.id }))] : [] }),
    'Aucune mission pour l’instant.');
  const tasks = section('Tâches des agents', () => rest('GET', 'tasks?select=id,agent_slug,status,payload,result,error,origin,created_at&kind=eq.agent&mission_id=is.null&order=created_at.desc&limit=15'),
    (t) => card({ dot: STATE[t.status], title: clip(t.payload?.prompt, 90), meta: `${names.get(t.agent_slug) || t.agent_slug} • ${LABELS[STATE[t.status]]} • ${ago(t.created_at)}${t.origin === 'schedule' ? ' • planifiée' : ''}`,
      text: t.result?.text, fail: t.error ? failLabel(t.error, t.status === 'pending') : '',
      actions: canDecide(t.status) ? decisions('task', t.id) : canCancel(t.status) ? [btn('Annuler', () => rpc('agent_cancel', { p_kind: 'task', p_id: t.id }))] : [] }),
    'Aucune tâche pour l’instant.');
  const schedules = section('Planifications', () => rest('GET', 'agent_schedules?select=id,name,agent_slug,prompt,every_minutes,enabled,next_run_at,last_status,failures,run_count&order=created_at.desc'),
    (s) => card({ dot: s.enabled ? 'terminee' : 'annulee', title: s.name,
      meta: `${everyLabel(s.every_minutes)} • ${s.agent_slug ? names.get(s.agent_slug) || s.agent_slug : 'Mission automatique'} • ${s.enabled ? `prochaine : ${fmt(s.next_run_at)}` : 'suspendue'} • ${s.run_count} exécution(s)`,
      sub: `${clip(s.prompt, 160)}${s.last_status && SCHEDULE_STATUS[s.last_status] ? ` — ${SCHEDULE_STATUS[s.last_status]}` : ''}`,
      fail: !s.enabled && s.failures >= 3 ? 'Suspendue après 3 échecs consécutifs.' : '',
      actions: [btn('Lancer maintenant', () => rpc('agent_schedule_run_now', { p_id: s.id })),
        btn(s.enabled ? 'Suspendre' : 'Réactiver', () => rpc('agent_schedule_set', { p_id: s.id, p_enabled: !s.enabled })),
        btn('Supprimer', async () => { if (confirm('Supprimer cette planification ?')) await rpc('agent_schedule_delete', { p_id: s.id }); })] }),
    'Aucune planification.');

  const send = (id) => callFunction('connector-run', { id });
  const actions = section('Actions à valider', () => rest('GET', 'agent_actions?select=id,connector,origin,agent_slug,summary,params,status,error_code,created_at,expires_at&order=created_at.desc&limit=15'),
    (a) => { const k = actionKey(a); return card({ dot: ACTION_DOT[k], title: `${CONNECTORS[a.connector] || 'Action'} — ${clip(a.summary, 80)}`,
      meta: `${ACTION_LABEL[k]} • ${a.origin === 'agent' ? `demandée par ${names.get(a.agent_slug) || 'un agent'}` : 'créée par toi'} • ${ago(a.created_at)}`,
      text: actionPreview(a), fail: a.status === 'failed' ? actionFail(a.error_code) : '',
      actions: [
        ...(canApproveAction(a) ? [btn('Approuver et envoyer', async () => { if (await rpc('action_decide', { p_id: a.id, p_approve: true }) === 'approved') await send(a.id); }), btn('Rejeter', () => rpc('action_decide', { p_id: a.id, p_approve: false }))] : []),
        ...(canSendAction(a) ? [btn('Envoyer maintenant', () => send(a.id))] : []),
        ...(canCancelAction(a) && !canApproveAction(a) ? [btn('Annuler', () => rpc('action_cancel', { p_id: a.id }))] : []) ] }); },
    'Aucune action pour l’instant.');
  const loadInfo = async () => {
    try { const d = await rpc('agent_automation_info'); if (alive) info.textContent = d.enabled ? `Tâches des 24 h : ${d.used_24h} / ${d.daily_cap} • En attente de validation : ${d.waiting} • Planifications : ${d.schedules} / ${d.max_schedules}` : 'L’automatisation est désactivée pour le moment.'; }
    catch (e) { if (alive) info.textContent = ''; }
  };
  const reloadAll = () => Promise.all([loadInfo(), missions.reload(), tasks.reload(), schedules.reload(), actions.reload()]);

  const agentSel = h('select', { 'aria-label': 'Agent' }); const schedSel = h('select', { 'aria-label': 'Agent de la planification' });
  const goal = h('textarea', { rows: 3, maxlength: 2000, placeholder: 'Objectif à atteindre (ex. : préparer un plan de lancement pour mon produit)…', 'aria-label': 'Objectif de la mission' });
  const goBtn = h('button', { type: 'button' }, 'Lancer la mission');
  goBtn.onclick = act(goBtn, async () => { const t = goal.value.trim(); if (t.length < 3) throw new Error('bad_prompt'); await rpc('agent_mission_create', { p_goal: t }); goal.value = ''; });
  const prompt = h('textarea', { rows: 3, maxlength: 4000, placeholder: 'Tâche à confier à cet agent…', 'aria-label': 'Tâche' });
  const taskBtn = h('button', { type: 'button' }, 'Confier la tâche');
  taskBtn.onclick = act(taskBtn, async () => { const t = prompt.value.trim(); if (t.length < 3) throw new Error('bad_prompt'); await rpc('agent_task_create', { p_agent: agentSel.value, p_prompt: t }); prompt.value = ''; });
  const sName = h('input', { type: 'text', maxlength: 60, placeholder: 'Nom (ex. : Veille quotidienne)', 'aria-label': 'Nom de la planification' });
  const sPrompt = h('textarea', { rows: 3, maxlength: 2000, placeholder: 'Ce que l’agent doit faire à chaque exécution…', 'aria-label': 'Consigne de la planification' });
  const sEvery = h('select', { 'aria-label': 'Fréquence' }, ...EVERY.map(([v, l]) => h('option', { value: v }, l)));
  const sStart = h('select', { 'aria-label': 'Première exécution' }, ...START.map(([v, l]) => h('option', { value: v }, l)));
  const saveBtn = h('button', { type: 'button' }, 'Planifier');
  saveBtn.onclick = act(saveBtn, async () => {
    await rpc('agent_schedule_save', { p_name: sName.value.trim(), p_agent: schedSel.value || null, p_prompt: sPrompt.value.trim(), p_every: Number(sEvery.value), p_first_in: Number(sStart.value) });
    sName.value = ''; sPrompt.value = '';
  });
  const aKind = h('select', { 'aria-label': 'Connecteur' }, ...Object.entries(CONNECTORS).map(([v, l]) => h('option', { value: v }, l)));
  const aTo = h('input', { type: 'email', maxlength: 254, placeholder: 'Destinataire', 'aria-label': 'Destinataire', value: session()?.email || '' });
  const aSubject = h('input', { type: 'text', maxlength: 150, placeholder: 'Objet', 'aria-label': 'Objet' });
  const aText = h('textarea', { rows: 4, maxlength: 5000, placeholder: 'Message', 'aria-label': 'Message' });
  const syncKind = () => { const mail = aKind.value === 'email'; aTo.hidden = !mail; aSubject.hidden = !mail; };
  aKind.onchange = syncKind; syncKind();
  const aBtn = h('button', { type: 'button' }, 'Préparer l’action');
  aBtn.onclick = act(aBtn, async () => {
    const kind = aKind.value; const params = buildActionParams(kind, kind === 'email' ? { to: aTo.value, subject: aSubject.value, body: aText.value } : { text: aText.value });
    await rpc('action_create', { p_connector: kind, p_summary: actionSummary(kind, params), p_params: params }); aText.value = ''; aSubject.value = '';
  });
  const form = (title, open, ...kids) => h('details', { class: 'panel m-enter', open: open ? '' : false }, h('summary', {}, title), ...kids);

  rest('GET', 'agents?select=slug,name,role,allowed_tools&order=name').then((rows) => {
    if (!alive) return;
    rows.forEach((a) => names.set(a.slug, a.name));
    const ok = rows.filter((a) => (a.allowed_tools || []).includes('gemini'));
    agentSel.replaceChildren(...ok.map((a) => h('option', { value: a.slug }, `${a.name} — ${a.role}`)));
    schedSel.replaceChildren(h('option', { value: '' }, 'Mission automatique (l’agent principal planifie)'), ...ok.map((a) => h('option', { value: a.slug }, a.name)));
  }).catch((e) => { say(e); }).finally(reloadAll);
  const timer = setInterval(() => { if (!document.hidden && alive) reloadAll(); }, 10000); later(() => clearInterval(timer));

  return [h('p', { class: 'note' }, 'Confie un objectif à l’équipe d’agents ou planifie une tâche récurrente. Chaque résultat attend ta validation. Un agent peut demander un envoi (e-mail, Telegram, Slack) : rien ne part sans ton approbation dans « Actions à valider ».'),
    info, err,
    form('Nouvelle mission', true, h('p', { class: 'note' }, 'L’agent principal découpe l’objectif en étapes confiées aux bons agents, puis rédige la réponse finale.'), goal, h('div', { class: 'btnrow' }, goBtn)),
    form('Tâche pour un agent précis', false, agentSel, prompt, h('div', { class: 'btnrow' }, taskBtn)),
    form('Planifier une tâche récurrente', false, sName, schedSel, sPrompt, sEvery, sStart, h('div', { class: 'btnrow' }, saveBtn)),
    form('Préparer un envoi', false, h('p', { class: 'note' }, 'L’action sera ajoutée à « Actions à valider » : tu devras l’approuver avant tout envoi.'), aKind, aTo, aSubject, aText, h('div', { class: 'btnrow' }, aBtn)),
    ...actions.el, ...missions.el, ...tasks.el, ...schedules.el,
    h('div', { class: 'btnrow' }, h('button', { type: 'button', onclick: () => { say(); reloadAll(); } }, 'Actualiser'))];
}

const net = { ok: null };
async function pingServer() {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 6000);
  try { const r = await fetch(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: SUPABASE_KEY }, signal: c.signal }); net.ok = r.ok; } catch { net.ok = false; }
  clearTimeout(t); dispatchEvent(new CustomEvent('terminator:net')); return net.ok;
}
const runJob = (j) => (j.kind === 'video' || j.kind === 'music' || j.kind === 'image' || j.kind === 'voice' ? enqueueGen(j.kind, j.prompt, j.params || {}) : callFunction('hf-image', { kind: j.kind, prompt: j.prompt }));
const syncQueue = async () => { if (!session() || !pending()) return; await flush(runJob); };
addEventListener('online', () => pingServer().then(syncQueue));
addEventListener('offline', () => { net.ok = false; dispatchEvent(new CustomEvent('terminator:net')); });

const ico = (n, cls = 'ico-img') => h('img', { src: `icons/${n}.svg`, alt: '', class: cls, 'aria-hidden': 'true' });
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000)); return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`; };
const KIND = { image: 'Image générée', voice: 'Voix générée', music: 'Musique générée', video: 'Vidéo créée', avatar: 'Avatar créé' };
const mediaKind = (k) => ({ image: 'image', video: 'video' }[k] || 'audio');
const sinceIso = () => encodeURIComponent(new Date(Date.now() - 864e5).toISOString());
// Télécharger / Partager : on récupère le fichier lui-même (le téléchargement par lien échoue souvent dans l’APK et le lien expire en 1 h).
// name : texte (sans extension) ou fonction (type MIME) => nom complet. kind : image | video | music | voice | audio.
function mediaActions(url, name, kind = 'audio') {
  const msg = h('small', { class: 'note', role: 'status' });
  const load = async () => { const r = await fetch(url); if (!r.ok) throw new Error(`Fichier inaccessible (HTTP ${r.status}). Rouvre-le depuis Fichiers.`); const blob = await r.blob(); return { blob, file: typeof name === 'function' ? name(blob.type) : `${name}.${extFor(kind, blob.type)}` }; };
  const dl = h('button', { type: 'button', class: 'abtn' }, 'Télécharger');
  dl.onclick = async () => {
    dl.disabled = true; msg.textContent = 'Préparation…';
    try {
      const { blob, file } = await load(); const o = URL.createObjectURL(blob);
      const a = h('a', { href: o, download: file }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(o), 60000);
      msg.textContent = `Enregistré : ${file}`;
    } catch (e) { msg.textContent = e.message; } finally { dl.disabled = false; }
  };
  const row = [dl];
  if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
    const sh = h('button', { type: 'button', class: 'abtn' }, 'Partager');
    sh.onclick = async () => {
      sh.disabled = true; msg.textContent = 'Préparation…';
      try {
        const { blob, file } = await load(); const f = new File([blob], file, { type: blob.type });
        if (!canShareFile(navigator, f)) { msg.textContent = 'Ton appareil ne peut pas partager ce type de fichier : utilise Télécharger.'; return; }
        await navigator.share({ files: [f], title: file }); msg.textContent = '';
      } catch (e) { msg.textContent = e && e.name === 'AbortError' ? '' : (e.message || 'Partage impossible.'); } finally { sh.disabled = false; }
    };
    row.push(sh);
  }
  return h('div', { class: 'acts' }, ...row, msg);
}

const TILES = [['chat', 'Chat IA', 'chat'], ['image', 'Studio Image', 'image'], ['video', 'Studio Vidéo', 'video'], ['voix', 'Studio Voix', 'voix'], ['avatar', 'Studio Avatar', 'video'], ['musique', 'Studio Musique', 'musique'],
  ['montage', 'Montage', 'montage'], ['agents', 'Agents', 'agents'], ['commandes?agent=chercheur', 'Recherche', 'recherche'], ['plus', 'Plus', 'plus']];
const robotView = (view, cls) => {
  const cv = h('canvas', { class: `robot-cv ${cls}`, role: 'img', 'aria-label': 'Robot assistant TERMINATOR en 3D' });
  const stage = h('div', { class: `robot-stage ${cls}` }, cv);
  let bot = null;
  const apply = () => {
    if (!bot) return;
    if (motion.profile === 'off' || document.hidden) bot.still(); else bot.start();
  };
  requestAnimationFrame(() => {
    if (!cv.isConnected) return;
    const lite = motion.profile === 'lite';
    bot = createRobot(cv, { view, fps: lite ? 30 : 60, maxDpr: motion.profile === 'rich' ? 2 : 1.5 });
    if (!bot) { cv.remove(); stage.append(brainWidget(true)); return; }
    apply();
  });
  addEventListener('terminator:motion', apply); document.addEventListener('visibilitychange', apply); addEventListener('resize', apply);
  later(() => { removeEventListener('terminator:motion', apply); document.removeEventListener('visibilitychange', apply); removeEventListener('resize', apply); if (bot) bot.destroy(); });
  return stage;
};
function homeView() {
  const status = h('p', { class: 'net', role: 'status' });
  const paintNet = () => { status.textContent = (net.ok === null ? 'Connexion en vérification…' : net.ok ? 'Services disponibles' : 'Connexion indisponible — certaines fonctions sont limitées') + (pending() ? ` · ${pending()} tâche(s) en attente` : ''); status.className = `net ${net.ok ? 'on' : net.ok === false ? 'off' : ''}`; };
  paintNet(); addEventListener('terminator:net', paintNet); addEventListener('terminator:queue', paintNet); later(() => { removeEventListener('terminator:net', paintNet); removeEventListener('terminator:queue', paintNet); });
  const s = session();
  const quick = [['image', 'Image', 'image'], ['video', 'Vidéo', 'video'], ['musique', 'Musique', 'musique'], ['voix', 'Voix', 'voix']];
  return [
    h('section', { class: 'welcome-card m-enter' },
      h('div', { class: 'welcome-copy' }, h('span', { class: 'eyebrow' }, 'VOTRE ESPACE CRÉATIF'), h('h2', {}, 'Bonjour !'),
        h('p', {}, s ? 'Que souhaitez-vous créer aujourd’hui ?' : 'Connectez-vous pour retrouver vos créations et utiliser les studios IA.'),
        h('a', { class: 'welcome-cta', href: '#/studio' }, 'Découvrir les studios', h('span', {}, '→'))),
      h('div', { class: 'welcome-symbol', 'aria-hidden': 'true' }, h('span', {}, 'T'))),
    s ? bonusCard(h) : loginPanel(),
    h('div', { class: 'section-heading' }, h('div', {}, h('h2', {}, 'Accès rapide'), h('p', {}, 'Commencez en un seul geste.')),
      h('a', { href: '#/studio' }, 'Tout voir')),
    h('div', { class: 'quick-grid' }, quick.map(([id, title, icon], i) => h('a', { class: `quick-card q-${id} m-enter m-press`, href: `#/${id}`, vars: { '--i': i } }, ico(icon), h('span', {}, title), h('b', {}, 'Ouvrir')))),
    h('a', { class: 'library-shortcut m-enter', href: '#/fichiers' }, ico('files'), h('span', {}, h('b', {}, 'Ma bibliothèque'), h('small', {}, 'Retrouvez vos créations et vos fichiers')), h('strong', {}, '›')),
    status
  ];
}
function plusView() {
  const G = [['Créer', ['image', 'video', 'voix', 'avatar', 'musique', 'montage', 'studio']], ['Intelligence', ['chat', 'commandes', 'agents', 'automatisation', 'memoire', 'marketing']], ['Système', ['tableau', 'fichiers', 'credits', 'historique', 'modeles', 'securite', 'reglages', 'apropos']]];
  return G.flatMap(([t, ids]) => [h('h2', {}, t), h('div', { class: 'grid' }, ids.map((id) => SCREENS.find((x) => x.id === id)).filter(Boolean).map(card))]);
}
function studioView() {
  const L = [['image', 'Studio Image', 'Créez des images à partir de vos descriptions.', 'image'], ['video', 'Studio Vidéo', 'Donnez vie à vos idées en vidéo.', 'video'],
    ['musique', 'Studio Musique', 'Composez une musique selon votre ambiance.', 'musique'], ['voix', 'Studio Voix', 'Transformez votre texte en parole.', 'voix'],
    ['montage', 'Montage vidéo', 'Assemblez vos images et votre audio.', 'montage']];
  return [h('p', { class: 'page-intro' }, 'Choisissez un outil. Décrivez simplement votre idée, puis lancez la création.'),
    h('div', { class: 'studio-list' }, L.map(([id, t, d, icon], i) => h('a', { class: `studio-card m-enter m-press s-${id}`, href: `#/${id}`, vars: { '--i': i } },
      h('span', { class: 'studio-icon' }, ico(icon)), h('span', { class: 'studio-copy' }, h('b', {}, t), h('small', {}, d)), h('span', { class: 'studio-arrow', 'aria-hidden': 'true' }, '›')))),
    h('div', { class: 'more-tools' }, h('b', {}, 'Autres outils'), h('p', {}, 'Retrouvez les agents IA, la mémoire, les automatisations et les outils avancés dans « Plus ». '), h('a', { href: '#/plus' }, 'Voir tous les outils →'))];
}
function drawBars(g, w, hh, items) {
  g.clearRect(0, 0, w, hh); const max = Math.max(...items.map((i) => i[1]), 1); const bw = w / items.length; const cols = ['#8a5cff', '#ffb020', '#3ddc84', '#2b8cff', '#ff4fd8', '#00e5ff'];
  g.font = '10px system-ui, sans-serif'; g.textAlign = 'center';
  items.forEach(([lab, v], i) => { const bh = (hh - 34) * v / max; g.fillStyle = cols[i % cols.length]; g.fillRect(i * bw + bw * 0.2, hh - 16 - bh, bw * 0.6, bh);
    g.fillStyle = '#8aa0b8'; g.fillText(lab.slice(0, 5), i * bw + bw / 2, hh - 4); g.fillText(String(v), i * bw + bw / 2, hh - 19 - bh); });
}
function tableauView() {
  if (!session()) return [loginPanel()];
  const err = h('p', { class: 'err', role: 'alert' });
  const tasks = h('b', { class: 'big' }, '…'); const ring = h('div', { class: 'ring' }); const quota = h('b', { class: 'big' }, '…'); const qnote = h('small', {}, '');
  const bars = h('canvas', { class: 'viz short', role: 'img', 'aria-label': 'Exécutions par agent sur 24 h' }); const barsNote = h('p', { class: 'note' }); const recents = h('div', { class: 'list' });
  const draw = (items) => { const w = bars.clientWidth || 320; bars.width = w; bars.height = 120; drawBars(bars.getContext('2d'), w, 120, items); };
  let items = [];
  Promise.all([rest('GET', `agent_runs?select=agent_slug,status&created_at=gte.${sinceIso()}&limit=500`), rest('GET', `api_usage?select=provider&created_at=gte.${sinceIso()}&limit=1000`),
    rest('GET', 'generations?select=id,kind,status,created_at&order=created_at.desc&limit=3')]).then(([runs, usage, gens]) => {
    const running = runs.filter((r) => r.status === 'running').length; tasks.textContent = String(running);
    ring.style.setProperty('--p', `${Math.round((runs.length ? running / runs.length : 0) * 100)}%`);
    const by = {}; for (const u of usage) by[u.provider] = (by[u.provider] || 0) + 1; const top = Math.max(0, ...Object.values(by));
    quota.textContent = `${Math.max(0, 100 - top)}%`; qnote.textContent = `restant (limite par défaut : 100 appels / 24 h par service) — ${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ') || 'aucun appel'}`;
    const per = {}; for (const r of runs) per[r.agent_slug] = (per[r.agent_slug] || 0) + 1; items = Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (items.length) draw(items); else barsNote.textContent = 'Aucune exécution d’agent sur les dernières 24 h.';
    recents.replaceChildren(...(gens.length ? gens.map((g) => h('a', { class: 'row link-row', href: '#/fichiers' }, h('span', { class: `dot st-${g.status === 'done' ? 'terminee' : g.status === 'failed' ? 'echouee' : 'cours'}` }), `${KIND[g.kind] || g.kind}${g.status === 'failed' ? ' (échec)' : ''} — ${ago(g.created_at)}`)) : [h('p', { class: 'note' }, 'Aucune création pour l’instant.')]));
  }).catch((e) => { err.textContent = e.message; });
  addEventListener('resize', () => items.length && draw(items));
  return [userBar(), err, h('div', { class: 'dash' }, h('div', { class: 'panel' }, h('small', {}, 'Tâches en cours'), h('div', { class: 'ringrow' }, tasks, ring)), h('div', { class: 'panel' }, h('small', {}, 'Quota API'), quota, qnote)),
    h('div', { class: 'panel' }, h('b', {}, 'Activité des agents'), bars, barsNote), h('div', { class: 'panel' }, h('b', {}, 'Récents'), recents),
    h('div', { class: 'brandfoot' }, h('b', {}, 'TERMINATOR JEPA'), h('small', {}, 'Toujours plus loin…'))];
}

function filesView() {
  if (!session()) return [loginPanel()];
  const err = h('p', { class: 'err', role: 'alert' });
  let filter = 'all';
  const chips = h('div', { class: 'chips', role: 'tablist', 'aria-label': 'Filtrer par type' });
  const list = asyncBox(() => rest('GET', 'generations?select=id,kind,prompt,title,storage_path,created_at&storage_path=not.is.null&order=created_at.desc&limit=60'), (rows, refresh) => {
    const shown = filterRows(rows, filter);
    if (!shown.length) return [h('p', { class: 'note' }, 'Aucun fichier de ce type.')];
    return shown.map((g) => {
      const holder = h('div', { class: 'out' }); const acts = h('div', {}); const msg = h('small', { class: 'note', role: 'status' });
      const head = h('b', {}, displayTitle(g)); const sub = h('small', { class: 'note' }, `${KIND_LABEL[g.kind] || g.kind} — ${ago(g.created_at)}`);
      const open = async () => { try { err.textContent = ''; const u = await signedUrl('creations', g.storage_path); holder.replaceChildren(mediaEl(mediaKind(g.kind), u, displayTitle(g))); acts.replaceChildren(mediaActions(u, (mime) => fileName(g, mime), g.kind)); } catch (e) { err.textContent = e.message; } };
      if (g.kind === 'image') open();
      const rename = async () => {
        const v = prompt('Nouveau nom (80 caractères max) :', g.title || displayTitle(g)); if (v === null) return;
        const c = checkTitle(v); if (!c.ok) { err.textContent = c.error; return; }
        try { err.textContent = ''; const done = await rest('PATCH', `generations?id=eq.${g.id}`, { title: c.value }); if (!Array.isArray(done) || !done.length) throw new Error('Renommage refusé : fichier introuvable.'); g.title = c.value; head.textContent = c.value; msg.textContent = 'Nom enregistré.'; } catch (e) { err.textContent = e.message; }
      };
      const del = async () => {
        if (!confirm('Supprimer ce fichier définitivement ?')) return;
        try { await removeFiles('creations', [g.storage_path]); await rest('DELETE', `generations?id=eq.${g.id}`); refresh(); } catch (e) { err.textContent = e.message; }
      };
      return h('div', { class: 'panel m-enter' }, head, sub, holder, acts,
        h('div', { class: 'btnrow' }, g.kind === 'image' ? '' : h('button', { type: 'button', onclick: open }, 'Ouvrir'), h('button', { type: 'button', class: 'ghost', onclick: rename }, 'Renommer'), h('button', { type: 'button', class: 'danger', onclick: del }, 'Supprimer')), msg);
    });
  }, 'Aucun fichier : génère une image, une voix ou une musique.');
  const paintChips = () => chips.replaceChildren(...FILTERS.map(([id, t]) => h('button', { type: 'button', class: 'chip' + (id === filter ? ' on' : ''), role: 'tab', 'aria-selected': id === filter ? 'true' : 'false', onclick: () => { filter = id; paintChips(); list.refresh(); } }, t)));
  paintChips();
  return [userBar(), err, chips, list];
}

function montageView() {
  if (!session()) return [loginPanel()];
  const err = h('p', { class: 'err', role: 'alert' }); const out = h('div', { class: 'out' }); const info = h('p', { class: 'note' }, 'Chargement de tes fichiers…');
  const imgBox = h('div', { class: 'timeline' }); const audioSel = h('select', { 'aria-label': 'Audio' }, h('option', { value: '' }, 'Sans audio'));
  const secs = h('select', { 'aria-label': 'Durée par image' }, [2, 3, 5].map((n) => h('option', { value: n, selected: n === 3 ? '' : false }, `${n} s par image`)));
  const fmt = h('select', { 'aria-label': 'Format' }, h('option', { value: '1280x720' }, 'Paysage 16:9'), h('option', { value: '720x1280' }, 'Portrait 9:16'));
  const title = h('input', { type: 'text', maxlength: 80, placeholder: 'Titre (facultatif)', 'aria-label': 'Titre affiché sur la vidéo' });
  let files = [];
  rest('GET', 'generations?select=id,kind,prompt,storage_path&storage_path=not.is.null&order=created_at.desc&limit=40').then((rows) => {
    files = rows; const imgs = rows.filter((r) => r.kind === 'image');
    info.textContent = imgs.length ? 'Coche les images à assembler (dans l’ordre de la liste).' : 'Aucune image : génère-en d’abord dans le Studio Image.';
    imgBox.replaceChildren(...imgs.map((g) => { const im = h('img', { alt: (g.prompt || 'image').slice(0, 60) }); signedUrl('creations', g.storage_path).then((u) => { im.src = u; }).catch(() => {}); return h('label', { class: 'tl-item' }, h('input', { type: 'checkbox', value: g.id }), im); }));
    rows.filter((r) => r.kind === 'voice' || r.kind === 'music').forEach((a) => audioSel.append(h('option', { value: a.id }, `${a.kind === 'music' ? 'Musique' : 'Voix'} — ${(a.prompt || '').slice(0, 40)}`)));
  }).catch((e) => { err.textContent = e.message; });
  const go = h('button', { type: 'button', class: 'go' }, 'Exporter');
  go.onclick = async () => {
    const ids = [...imgBox.querySelectorAll('input:checked')].map((i) => i.value);
    if (!ids.length) { err.textContent = 'Choisis au moins une image.'; return; }
    err.textContent = ''; go.disabled = true; const prog = h('p', { class: 'note' }, 'Préparation…'); out.replaceChildren(prog);
    const getBlob = async (g) => { const r = await fetch(await signedUrl('creations', g.storage_path)); if (!r.ok) throw new Error(`Lecture du fichier refusée (HTTP ${r.status})`); return r.blob(); };
    try {
      const imgs = await Promise.all(ids.map((id) => getBlob(files.find((f) => f.id === id)))); const aid = audioSel.value; const audio = aid ? await getBlob(files.find((f) => f.id === aid)) : null;
      const [w, hh] = fmt.value.split('x').map(Number);
      const blob = await trackBrain('generation', () => renderSlideshow({ images: imgs, seconds: Number(secs.value), title: title.value.trim(), width: w, height: hh, audio, onProgress: (p) => { prog.textContent = `Montage en cours… ${Math.round(p * 100)} % (garde l’écran allumé)`; } }));
      const url = URL.createObjectURL(blob);
      out.replaceChildren(h('video', { src: url, controls: '', class: 'gen' }), h('div', { class: 'acts' }, h('a', { class: 'abtn', href: url, download: `montage.${blob.type.includes('mp4') ? 'mp4' : 'webm'}` }, 'Télécharger'), h('small', { class: 'note' }, 'Enregistré sur ton appareil uniquement.')));
    } catch (e) { out.replaceChildren(); err.textContent = e instanceof TypeError ? 'Lecture impossible (réseau ou autorisation du stockage).' : e.message; }
    go.disabled = false;
  };
  const tool = (t, el) => h('label', { class: 'tool' }, h('span', {}, t), el);
  return [h('div', { class: 'preview' }, out), h('div', { class: 'panel' }, info, imgBox),
    h('div', { class: 'tools4' }, tool('Durée', secs), tool('Format', fmt), tool('Audio', audioSel), tool('Texte', title)), err, h('div', { class: 'btnrow gorow' }, go)];
}

function brainWidget(big) {
  const cv = h('canvas', { class: big ? 'brain big' : 'brain', 'aria-hidden': 'true' });
  const lab = h('span', { class: 'brain-label', role: 'status', 'aria-live': 'polite' });
  const w = big ? Math.min(innerWidth - 32, 480) : 48; const hh = big ? 160 : 48;
  cv.width = w; cv.height = hh;
  const g = cv.getContext('2d'); let raf = 0;
  const paint = (t = performance.now()) => drawBrain(g, w, hh, t / 1000, brainState(), { detail: motion.profile === 'lite' ? 'low' : 'high' });
  const loop = (t) => { if (!cv.isConnected) return; paint(t); raf = requestAnimationFrame(loop); };
  const sync = () => { cancelAnimationFrame(raf); lab.textContent = `Cerveau : ${BRAIN_STATES[brainState()].label}`; paint(); if (motion.profile !== 'off' && !document.hidden) raf = requestAnimationFrame(loop); };
  addEventListener('terminator:brain', sync); addEventListener('terminator:motion', sync); document.addEventListener('visibilitychange', sync);
  later(() => { cancelAnimationFrame(raf); removeEventListener('terminator:brain', sync); removeEventListener('terminator:motion', sync); document.removeEventListener('visibilitychange', sync); });
  queueMicrotask(sync);
  return h('div', { class: big ? 'brain-wrap big' : 'brain-wrap' }, cv, lab);
}
document.addEventListener('focusin', (e) => { if (e.target.matches?.('textarea, input[type="text"], input:not([type])') && brainState() === 'repos') setBrain('ecoute'); });
document.addEventListener('focusout', () => { if (brainState() === 'ecoute') setBrain('repos'); });

function render() {
  cleanups.forEach((f) => f()); cleanups = [];
  const s = getScreen(parseHash(location.hash));
  const main = $('#main'); const view = (VIEWS[s.id] || VIEWS.accueil)();
  const isHome = s.id === 'accueil';
  const back = isHome ? '' : h('button', { type: 'button', class: 'back m-press', 'aria-label': 'Retour', onclick: () => { location.hash = `#/${{ image: 'studio', video: 'studio', voix: 'studio', musique: 'studio', montage: 'studio' }[s.id] || 'accueil'}`; } }, '‹');
  main.replaceChildren(h('header', { class: isHome ? 'holo-head home' : 'appbar' }, back, h('h1', { class: 'm-enter' }, s.titre), brainWidget(isHome)), ...view);
  document.title = `${s.titre} — TERMINATOR`;
  $('#nav').replaceChildren(...NAV.map((id) => { const n = getScreen(id);
    return h('a', { class: 'm-press' + (id === s.id ? ' on' : ''), href: `#/${id}`, 'aria-current': id === s.id ? 'page' : false }, ico({ accueil: 'home', studio: 'plus', fichiers: 'files', reglages: 'user' }[id] || 'plus', 'nav-ico'), n.court || n.titre); }));
  main.scrollTo?.(0, 0); main.focus({ preventScroll: true });
}
addEventListener('hashchange', render);
render(); syncFx();
const bar = $('#boot-bar'); const btxt = $('#boot-txt'); const bootCv = $('#boot-robot'); let bootRaf = 0; let bootBot = null;
const prog = (p, t) => { bar?.style.setProperty('--p', `${p}%`); if (t && btxt) btxt.textContent = t; };
if (bootCv) {
  bootBot = createRobot(bootCv, { view: 'full', fps: motion.profile === 'lite' ? 30 : 60, maxDpr: 1.5 });
  if (bootBot) { if (motion.profile === 'off') bootBot.still(); else bootBot.start(); }
  else {
    setBrain('execution'); const bg = bootCv.getContext('2d'); bootCv.width = 220; bootCv.height = 200;
    const bl = (t) => { if (!bootCv.isConnected) return; drawBrain(bg, 220, 200, t / 1000, 'execution', { detail: motion.profile === 'lite' ? 'low' : 'high' }); if (motion.profile !== 'off') bootRaf = requestAnimationFrame(bl); };
    bl(performance.now());
  }
}
const bootStart = performance.now();
let booted = false;
const endBoot = () => { if (booted) return; booted = true; cancelAnimationFrame(bootRaf); if (bootBot) bootBot.destroy(); if (brainState() === 'execution') setBrain('repos'); $('#splash')?.remove(); };
prog(40, session() ? 'Session trouvée…' : 'Interface chargée…');
pingServer().then((ok) => { if (ok) syncQueue(); prog(100, ok ? 'Serveur en ligne' : 'Serveur injoignable : fonctions limitées'); setTimeout(endBoot, motion.profile === 'off' ? 0 : Math.max(0, 3000 - (performance.now() - bootStart))); });
setTimeout(endBoot, 7000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
