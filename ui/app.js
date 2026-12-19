import tokens from './motion/tokens.json' with { type: 'json' };
import { startMotion } from './motion/index.js';
import { SCREENS, NAV } from './screens.js';
import { parseHash, getScreen } from './router.js';
import { enqueue, flush, pending } from './queue.js';
import { renderSlideshow } from './montage.js';
import { drawBrain, brainState, setBrain, BRAIN_STATES, trackBrain } from './viz/brain.js';
import { demoSource } from './data/source.js';
import { LABELS } from './data/contract.js';
import { drawJepa } from './viz/jepa.js';
import { drawAgents } from './viz/agents.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { session, signIn, signUp, signOut, callFunction, isSupabaseUrl, rest, uploadFile, removeFiles, signedUrl } from './api.js';

const $ = (s) => document.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'vars') for (const [n, val] of Object.entries(v)) el.style.setProperty(n, String(val)); // CSP : pas de style en ligne
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) el.append(kid?.nodeType ? kid : document.createTextNode(String(kid ?? '')));
  return el;
};
const motion = startMotion({ win: window });

/* ---- Fond animé 2D : nombre de particules selon le profil, nourrit le gouverneur de fluidité ---- */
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
  if (parts.length && !document.hidden) raf = requestAnimationFrame(frame); // 0 particule => aucune boucle d'animation
}
addEventListener('resize', syncFx);
document.addEventListener('visibilitychange', syncFx); // économie : pause en arrière-plan
addEventListener('terminator:motion', () => { syncFx(); refreshChip(); });

/* ---- Écrans ---- */
function chip() { return h('span', { class: 'chip', id: 'chip' }, `Animations : ${motion.profile}`); }
function refreshChip() { const c = $('#chip'); if (c) c.textContent = `Animations : ${motion.profile}`; }
function card(s, i) {
  return h('a', { class: `card m-enter m-press m-glow ${s.etat}`, href: `#/${s.id}`, vars: { '--i': i } },
    h('span', { class: 'ico' }, s.icone), h('b', {}, s.titre),
    h('small', {}, { actif: 'Disponible', test: 'À tester', demo: 'Démo', 'a-brancher': 'À brancher' }[s.etat]));
}

/* ---- Visualisations JEPA et agents (données de démonstration, étiquetées) ---- */
let cleanups = [];
const later = (fn) => cleanups.push(fn);
function vizView(kind) {
  const isJepa = kind === 'jepa'; const src = demoSource(0);
  const canvas = h('canvas', { class: 'viz', role: 'img', 'aria-label': 'Visualisation (démonstration)' });
  const info = h('p', { class: 'note' }); const list = h('div', { class: 'list' }); const g = canvas.getContext('2d');
  const decisions = new Map(); let state = src.current(); let paused = false; let timer = 0;
  const pauseBtn = h('button', { type: 'button', onclick: () => { paused = !paused; pauseBtn.textContent = paused ? 'Reprendre' : 'Pause'; schedule(); } }, 'Pause');
  const stepBtn = h('button', { type: 'button', onclick: () => step() }, 'Étape suivante');
  function renderList() {
    if (isJepa) { list.replaceChildren(...[['cyan', 'Points pleins : représentations prédites'], ['magenta', 'Cercles : représentations cibles'], ['ambre', 'Traits : erreur de prédiction']].map(([c, t]) => h('div', { class: 'row' }, `${t} (${c})`))); return; }
    const rows = state.agents.agents.map((a) => h('div', { class: 'row' }, h('span', { class: `dot st-${a.status}` }), `${a.name} — ${LABELS[a.status]}`));
    const vals = state.agents.validations.map((v) => h('div', { class: 'panel' }, h('b', {}, `Niveau ${v.risk} — ${v.text}`),
      decisions.has(v.id) ? h('p', { class: 'note' }, `Décision : ${decisions.get(v.id)} (démo, aucune action réelle)`)
        : h('div', { class: 'btnrow' }, ...['approuvé', 'refusé'].map((d) => h('button', { type: 'button', onclick: () => { decisions.set(v.id, d); renderList(); } }, d === 'approuvé' ? 'Approuver' : 'Refuser')))));
    list.replaceChildren(...vals, ...rows);
  }
  function draw() {
    const dpr = motion.profile === 'rich' ? Math.min(devicePixelRatio || 1, 2) : 1; const w = canvas.clientWidth || 320; const hh = 260;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    let txt;
    if (isJepa) { const f = state.jepa; drawJepa(g, f, w, hh, { detail: motion.profile === 'lite' ? 'low' : 'high' }); txt = `Étape ${f.step} (démo) — perte ${f.loss.toFixed(4)} — EMA τ=${f.emaTau}`; }
    else { drawAgents(g, state.agents, w, hh); txt = `${state.agents.agents.filter((a) => a.status === 'cours').length} agents en cours, ${state.agents.validations.length} demande(s) de validation (démo)`; }
    info.textContent = txt + (motion.profile === 'off' ? ' — animations réduites : utilise « Étape suivante ».' : '');
    canvas.setAttribute('aria-label', `${isJepa ? 'Espace latent JEPA' : 'Agents'} — ${txt}`);
  }
  function step() { state = src.next(); draw(); renderList(); }
  function schedule() { clearInterval(timer); const ms = { off: 0, lite: 1600 }[motion.profile] ?? 700; if (!paused && ms && !document.hidden) timer = setInterval(step, ms); }
  const onChange = () => { draw(); schedule(); };
  addEventListener('terminator:motion', onChange); addEventListener('resize', draw); document.addEventListener('visibilitychange', onChange);
  later(() => { clearInterval(timer); removeEventListener('terminator:motion', onChange); removeEventListener('resize', draw); document.removeEventListener('visibilitychange', onChange); });
  requestAnimationFrame(() => { draw(); renderList(); schedule(); });
  return [h('p', { class: 'demo-badge', role: 'status' }, 'DONNÉES DE DÉMONSTRATION — aucun moteur ' + (isJepa ? 'JEPA' : 'd’agents') + ' n’est relié.'), canvas, info, h('div', { class: 'btnrow' }, pauseBtn, stepBtn), list];
}

/* ---- Connexion + Chat Gemini + Image Hugging Face (réels : appellent les Edge Functions Supabase) ---- */
let convId = null; let chatLog = [];
function loginPanel() {
  const email = h('input', { type: 'email', placeholder: 'E-mail', autocomplete: 'email', 'aria-label': 'E-mail' });
  const pass = h('input', { type: 'password', placeholder: 'Mot de passe (8 caractères min.)', autocomplete: 'current-password', 'aria-label': 'Mot de passe' });
  const err = h('p', { class: 'err', role: 'alert' });
  const go = (fn) => async () => { err.textContent = ''; try { await fn(email.value.trim(), pass.value); render(); } catch (e) { err.textContent = e.message; } };
  return h('div', { class: 'panel m-enter' }, h('b', {}, 'Connexion requise'),
    h('p', { class: 'note' }, 'Compte Supabase du projet. Rien n’est envoyé à l’IA sans connexion.'), email, pass, err,
    h('div', { class: 'btnrow' }, h('button', { type: 'button', onclick: go(signIn) }, 'Se connecter'), h('button', { type: 'button', onclick: go(signUp) }, 'Créer un compte')));
}
const userBar = () => ''; // la connexion/déconnexion vit uniquement dans Paramètres > Compte
const doSignOut = () => { signOut(); convId = null; chatLog = []; render(); };
function chatView() {
  if (!session()) return [loginPanel()];
  const box = h('div', { class: 'chat', role: 'log', 'aria-live': 'polite' });
  const err = h('p', { class: 'err', role: 'alert' });
  const input = h('textarea', { rows: 2, maxlength: 8000, placeholder: 'Écris ton message…', 'aria-label': 'Message' });
  const paint = () => box.replaceChildren(...chatLog.map((m) => h('div', { class: `msg ${m.role}` }, m.text, m.media ? mediaEl(m.media.kind, m.media.url, m.text) : '', m.media ? mediaActions(m.media.url, 'terminator-chat') : '')));
  const send = h('button', { type: 'button' }, 'Envoyer');
  send.onclick = async () => {
    const text = input.value.trim(); if (!text) return;
    err.textContent = ''; send.disabled = true; chatLog.push({ role: 'user', text }); input.value = ''; paint();
    try { const d = await callFunction('gemini-chat', { message: text, conversation_id: convId || undefined }); convId = d.conversation_id; chatLog.push({ role: 'ai', text: d.reply }); }
    catch (e) { err.textContent = e.message; }
    send.disabled = false; paint(); box.scrollTo?.(0, box.scrollHeight);
  };
  const img = h('button', { type: 'button' }, 'Créer une image');
  img.onclick = async () => {
    const text = input.value.trim(); if (!text) return;
    err.textContent = ''; img.disabled = true; chatLog.push({ role: 'user', text: `Image : ${text}` }); input.value = ''; paint();
    try { const d = await callFunction('hf-image', { kind: 'image', prompt: text }); if (!isSupabaseUrl(d.url)) throw new Error('Réponse sans fichier valide.'); chatLog.push({ role: 'ai', text, media: { kind: 'image', url: d.url } }); }
    catch (e) { err.textContent = e.message; }
    img.disabled = false; paint(); box.scrollTo?.(0, box.scrollHeight);
  };
  paint();
  const fresh = h('button', { type: 'button', class: 'ghost', onclick: () => { convId = null; chatLog = []; paint(); } }, 'Nouveau');
  return [box, err, h('div', { class: 'composer' }, input, h('div', { class: 'btnrow' }, send, img, fresh))];
}

const mediaEl = (kind, url, alt) => kind === 'image' || kind === 'img' ? h('img', { src: url, alt, class: 'gen' })
  : h(kind === 'video' ? 'video' : 'audio', { src: url, controls: '', class: 'gen' });
const asyncBox = (load, paintRows, empty) => {
  const box = h('div', { class: 'list' }, h('p', { class: 'note' }, 'Chargement…'));
  load().then((rows) => box.replaceChildren(...(rows.length ? paintRows(rows, refresh) : [h('p', { class: 'note' }, empty)])))
    .catch((e) => box.replaceChildren(h('p', { class: 'err' }, e.message)));
  function refresh() { box.replaceChildren(h('p', { class: 'note' }, 'Chargement…')); asyncBox._r(box, load, paintRows, empty); }
  box.refresh = refresh; // utilisé par les écrans (ex. liste des exécutions après un lancement)
  return box;
};
asyncBox._r = (box, load, paintRows, empty) => load().then((rows) => box.replaceChildren(...(rows.length ? paintRows(rows, () => asyncBox._r(box, load, paintRows, empty)) : [h('p', { class: 'note' }, empty)])))
  .catch((e) => box.replaceChildren(h('p', { class: 'err' }, e.message)));

function mediaView(kind) {
  if (!session()) return [loginPanel()];
  const cfg = { image: ['Décris l’image…', 'Générer l’image', 'HF_IMAGE_MODEL'], tts: ['Texte à dire à voix haute…', 'Générer la voix', 'HF_TTS_MODEL'],
    music: ['Décris la musique (style, ambiance)…', 'Générer la musique', 'HF_MUSIC_MODEL'], video: ['Décris la vidéo…', 'Générer la vidéo', 'HF_VIDEO_MODEL'] }[kind];
  const prompt = h('textarea', { rows: 3, maxlength: 1000, placeholder: cfg[0], 'aria-label': cfg[0] });
  const err = h('p', { class: 'err', role: 'alert' }); const out = h('div', { class: 'out' });
  const STYLES = [['', 'Style libre'], ['photo réaliste, haute qualité, ', 'Photo réaliste'], ['illustration numérique colorée, ', 'Illustration'], ['affiche publicitaire, typographie nette, ', 'Affiche'], ['logo vectoriel minimaliste, fond uni, ', 'Logo']];
  const style = kind === 'image' ? h('select', { 'aria-label': 'Style' }, STYLES.map(([v, l]) => h('option', { value: v }, l))) : '';
  const go = h('button', { type: 'button' }, cfg[1]);
  go.onclick = async () => {
    const raw = prompt.value.trim(); if (!raw) return; const p = ((style && style.value) || '') + raw;
    err.textContent = '';
    if (navigator.onLine === false) { try { const n = enqueue({ kind, prompt: p }); out.replaceChildren(h('p', { class: 'note' }, `Hors ligne : demande gardée sur ton appareil (${n} en attente). Elle sera envoyée automatiquement au retour de la connexion ; le résultat apparaîtra dans Fichiers.`)); } catch (e) { err.textContent = e.message; } return; }
    out.replaceChildren(h('p', { class: 'note' }, 'Génération en cours (peut prendre du temps)…')); go.disabled = true;
    try {
      const d = await callFunction('hf-image', { kind, prompt: p });
      if (!isSupabaseUrl(d.url)) throw new Error('Réponse sans fichier valide.');
      out.replaceChildren(mediaEl(kind === 'tts' || kind === 'music' ? 'audio' : kind, d.url, p), mediaActions(d.url, `terminator-${kind}`));
    } catch (e) { out.replaceChildren(); if (e instanceof TypeError) { try { enqueue({ kind, prompt: p }); err.textContent = 'Connexion perdue : demande gardée, elle sera envoyée au retour du réseau.'; } catch (q) { err.textContent = q.message; } } else err.textContent = e.message; }
    go.disabled = false;
  };
  return [h('div', { class: 'panel' }, prompt, style, h('div', { class: 'btnrow' }, go), err), out, h('p', { class: 'note' }, `Modèle : secret serveur ${cfg[2]} (à définir ; aucun modèle n’est supposé fonctionner sans test).`)];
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
  return [h('h2', {}, 'Voix de synthèse'), ...mediaView('tts'), h('h2', {}, 'Mes profils vocaux'),
    h('p', { class: 'note' }, 'Le profil, ton consentement et l’échantillon sont enregistrés de façon privée. La synthèse avec une voix clonée n’est PAS encore disponible : aucun modèle gratuit de clonage n’a été testé.'),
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
  return [userBar(), h('p', { class: 'note' }, 'Ces informations sont ajoutées au contexte du Chat et des agents. Tu peux les supprimer à tout moment.'), input, h('div', { class: 'btnrow' }, add), err, list];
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
  const list = asyncBox(() => rest('GET', 'generations?select=id,kind,prompt,status,error,storage_path,created_at&order=created_at.desc&limit=30'),
    (rows) => rows.map((g) => h('div', { class: 'panel' }, h('b', {}, `${g.kind} — ${g.status}`), h('p', { class: 'note' }, (g.prompt || '').slice(0, 120)), g.error ? h('p', { class: 'err' }, g.error) : '',
      g.storage_path ? h('button', { type: 'button', class: 'link', onclick: async () => { try { err.textContent = ''; show.replaceChildren(mediaEl({ image: 'image', video: 'video' }[g.kind] || 'audio', await signedUrl('creations', g.storage_path), g.prompt || '')); } catch (e) { err.textContent = e.message; } } }, 'Ouvrir') : '')), 'Aucune création enregistrée.');
  return [userBar(), err, show, list];
}

function modelsView() {
  if (!session()) return [loginPanel()];
  const out = h('pre', { class: 'note' }); const err = h('p', { class: 'err', role: 'alert' });
  const check = h('button', { type: 'button' }, 'Vérifier la configuration serveur');
  check.onclick = async () => {
    err.textContent = ''; out.textContent = 'Vérification…';
    try {
      const [g, hf] = await Promise.all([callFunction('gemini-chat', { action: 'health' }), callFunction('hf-image', { action: 'health' })]);
      out.textContent = `Gemini : clé ${g.GEMINI_API_KEY ? 'présente' : 'ABSENTE'} — modèle ${g.model}\nHugging Face : jeton ${hf.hf_token_present ? 'présent' : 'ABSENT'}\nModèles HF configurés : ${Object.entries(hf.models_configured).map(([k, v]) => `${k} ${v ? 'oui' : 'non'}`).join(', ')}\nAccès serveur sécurisé : ${hf.service_role && g.SERVICE_ROLE ? 'oui' : 'NON'}\n(Seule la présence est testée, pas le bon fonctionnement : utilise les écrans Chat/Image.)`;
    } catch (e) { out.textContent = ''; err.textContent = e.message; }
  };
  const list = asyncBox(() => rest('GET', 'model_registry?select=model_id,provider,task,tested,license&order=model_id'),
    (rows) => rows.map((m) => h('div', { class: 'row' }, `${m.model_id} (${m.provider}, ${m.task}) — ${m.tested ? 'testé' : 'non testé'}`)), 'Registre vide : aucun modèle n’est déclaré « testé » tant qu’un test réel n’a pas réussi.');
  return [userBar(), h('div', { class: 'btnrow' }, check), err, out, h('h2', {}, 'Registre des modèles'), list];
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
  image: () => mediaView('image'),
  musique: () => mediaView('music'),
  video: () => mediaView('video'),
  voix: voiceView,
  memoire: memoryView,
  commandes: commandsView,
  historique: historyView,
  modeles: modelsView,
  marketing: marketingView,
  jepa: () => vizView('jepa'),
  agents: agentsView, montage: montageView,
  accueil: homeView, plus: plusView, studio: studioView, tableau: tableauView, fichiers: filesView,
  securite: () => [h('p', { class: 'lead' }, 'Autonomie supervisée : l’humain décide pour toute action sensible.'),
    ...[['Niveau 1 — faible', 'Analyse, recherche locale, organisation. Automatique seulement si la politique l’autorise.'],
        ['Niveau 2 — moyen', 'Modification de fichiers, publication. Confirmation humaine obligatoire.'],
        ['Niveau 3 — élevé', 'Suppression irréversible, transactions, permissions. Autorisation explicite obligatoire.']]
      .map(([t, d], i) => h('div', { class: 'panel m-enter', vars: { '--i': i } }, h('b', {}, t), h('p', {}, d))),
    h('p', { class: 'note' }, 'Cet écran décrit la politique. Le superviseur qui l’applique sera branché en phase 15.')],
  reglages: () => {
    const cur = motion.settings.motion || 'auto';
    const opts = [['auto', 'Automatique (recommandé)'], ['off', 'Réduire les animations (aucune)'], ['lite', 'Légères'], ['standard', 'Standard'], ['rich', 'Riches (3D si possible)']];
    const acct = session() ? h('div', { class: 'panel m-enter' }, h('h2', {}, 'Compte'), h('p', {}, session().email || 'utilisateur'), h('div', { class: 'btnrow' }, h('button', { type: 'button', class: 'danger', onclick: doSignOut }, 'Se déconnecter'))) : loginPanel();
    const more = h('div', { class: 'panel m-enter' }, h('h2', {}, 'Plus'), ...[['securite', 'Centre de sécurité'], ['modeles', 'Gestion des modèles'], ['memoire', 'Mémoire'], ['apropos', 'À propos et limites']].map(([id, t]) => h('a', { class: 'row link-row', href: `#/${id}` }, `${t} ›`)));
    return [acct, h('div', { class: 'panel m-enter' }, h('h2', {}, 'Animations'), chip(),
      ...opts.map(([v, l]) => h('label', { class: 'opt' },
        h('input', { type: 'radio', name: 'mo', value: v, checked: v === cur ? '' : false, onchange: () => motion.setPreference(v) }), l)),
      h('p', { class: 'note' }, 'Le réglage « réduire les animations » d’Android est toujours respecté.')), more];
  },
  apropos: () => [h('div', { class: 'panel m-enter' }, h('b', {}, 'TERMINATOR JEPA — projet expérimental'),
    h('p', {}, 'Ce n’est pas une AGI. Les écrans « À brancher » sont des emplacements : aucun moteur n’y est relié pour l’instant.'),
    h('p', {}, 'Budget : 0 FCFA, aucune API payante. Aucun déploiement sans ton autorisation.'))],
};
const placeholder = (s) => () => [h('div', { class: 'panel m-enter' }, h('b', {}, 'Non branché'),
  h('p', {}, `Cet écran attend : ${s.depend}.`), h('p', { class: 'note' }, 'Aucune fonction n’est simulée ici.'))];

/* ---- Centre des agents : état RÉEL lu dans agent_runs (RLS : uniquement tes exécutions) ---- */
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
  addEventListener('resize', draw); later(() => removeEventListener('resize', draw));
  requestAnimationFrame(load);
  return [userBar(), canvas, strip, info, err, h('div', { class: 'btnrow' }, refreshBtn), list];
}

/* ---- Réseau : état RÉEL du serveur (ping Supabase), jamais un « 100 % » inventé ---- */
const net = { ok: null };
async function pingServer() {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 6000);
  try { const r = await fetch(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: SUPABASE_KEY }, signal: c.signal }); net.ok = r.ok; } catch { net.ok = false; }
  clearTimeout(t); dispatchEvent(new CustomEvent('terminator:net')); return net.ok;
}
const runJob = (j) => callFunction('hf-image', { kind: j.kind, prompt: j.prompt });
const syncQueue = async () => { if (!session() || !pending()) return; await flush(runJob); };
addEventListener('online', () => pingServer().then(syncQueue));
addEventListener('offline', () => { net.ok = false; dispatchEvent(new CustomEvent('terminator:net')); });

const ico = (n, cls = 'ico-img') => h('img', { src: `icons/${n}.svg`, alt: '', class: cls, 'aria-hidden': 'true' });
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000)); return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`; };
const KIND = { image: 'Image générée', voice: 'Voix générée', music: 'Musique générée', video: 'Vidéo créée' };
const mediaKind = (k) => ({ image: 'image', video: 'video' }[k] || 'audio');
const sinceIso = () => encodeURIComponent(new Date(Date.now() - 864e5).toISOString());
function mediaActions(url, name) {
  const dl = h('a', { class: 'abtn', href: `${url}${url.includes('?') ? '&' : '?'}download=${encodeURIComponent(name)}`, download: name }, 'Télécharger');
  const row = [dl];
  if (navigator.share) row.push(h('button', { type: 'button', class: 'abtn', onclick: () => navigator.share({ title: name, url }).catch(() => {}) }, 'Partager'));
  return h('div', { class: 'acts' }, ...row, h('small', { class: 'note' }, 'Le lien dure 1 h.'));
}

const TILES = [['chat', 'Chat IA', 'chat'], ['image', 'Studio Image', 'image'], ['video', 'Studio Vidéo', 'video'], ['voix', 'Studio Voix', 'voix'], ['musique', 'Studio Musique', 'musique'],
  ['montage', 'Montage', 'montage'], ['agents', 'Agents', 'agents'], ['commandes?agent=chercheur', 'Recherche', 'recherche'], ['plus', 'Plus', 'plus']];
function homeView() {
  const status = h('p', { class: 'net', role: 'status' });
  const paintNet = () => { status.textContent = (net.ok === null ? 'Serveur : vérification…' : net.ok ? 'Serveur : en ligne' : 'Serveur : injoignable') + (pending() ? ` — ${pending()} tâche(s) en attente d’envoi` : ''); status.className = `net ${net.ok ? 'on' : net.ok === false ? 'off' : ''}`; };
  paintNet(); addEventListener('terminator:net', paintNet); addEventListener('terminator:queue', paintNet); later(() => { removeEventListener('terminator:net', paintNet); removeEventListener('terminator:queue', paintNet); });
  const s = session();
  return [h('div', { class: 'panel bubble m-enter' }, h('b', {}, 'Bonjour !'), h('p', {}, `Je suis TERMINATOR JEPA.${s ? ` Connecté : ${s.email || 'utilisateur'}.` : ' Connecte-toi pour utiliser les studios.'}`)),
    s ? '' : loginPanel(),
    h('div', { class: 'tiles' }, TILES.map(([to, t, ic], i) => h('a', { class: 'tile m-enter m-press m-glow', href: `#/${to}`, vars: { '--i': i } }, ico(ic), h('span', {}, t)))),
    status];
}
function plusView() {
  const G = [['Créer', ['image', 'video', 'voix', 'musique', 'montage', 'studio']], ['Intelligence', ['chat', 'commandes', 'agents', 'memoire', 'marketing', 'jepa', 'taches']], ['Système', ['tableau', 'fichiers', 'historique', 'modeles', 'securite', 'reglages', 'apropos']]];
  return G.flatMap(([t, ids]) => [h('h2', {}, t), h('div', { class: 'grid' }, ids.map((id) => SCREENS.find((x) => x.id === id)).filter(Boolean).map(card))]);
}
function studioView() {
  const L = [['image', 'Studio Image', 'Génère des images à partir d’un texte.'], ['video', 'Studio Vidéo', 'Génère des vidéos à partir d’un texte (modèle à choisir).'],
    ['voix', 'Studio Voix', 'Synthèse vocale et profils vocaux avec consentement.'], ['musique', 'Studio Musique', 'Compose de la musique à partir d’une description.'], ['montage', 'Montage', 'Assemble tes images et ton audio en vidéo.']];
  return [h('div', { class: 'studios' }, L.map(([id, t, d], i) => { const sc = getScreen(id);
    return h('a', { class: 'scard m-enter m-press m-glow', href: `#/${id}`, vars: { '--i': i } }, ico(id === 'montage' ? 'montage' : id), h('span', { class: 'sc-txt' }, h('b', {}, t), h('small', {}, d)),
      h('em', { class: `badge ${sc.etat}` }, { actif: 'Disponible', test: 'À tester', demo: 'Démo', 'a-brancher': 'À brancher' }[sc.etat])); }))];
}

function drawBars(g, w, hh, items) {
  g.clearRect(0, 0, w, hh); const max = Math.max(...items.map((i) => i[1]), 1); const bw = w / items.length; const cols = ['#8a5cff', '#ffb020', '#3ddc84', '#2b8cff', '#ff4fd8', '#00e5ff'];
  g.font = '10px system-ui, sans-serif'; g.textAlign = 'center';
  items.forEach(([lab, v], i) => { const bh = (hh - 34) * v / max; g.fillStyle = cols[i % cols.length]; g.fillRect(i * bw + bw * 0.2, hh - 16 - bh, bw * 0.6, bh);
    g.fillStyle = '#8aa0b8'; g.fillText(lab.slice(0, 5), i * bw + bw / 2, hh - 4); g.fillText(String(v), i * bw + bw / 2, hh - 19 - bh); });
}
/* ---- Tableau de bord : tout vient des tables réelles (RLS) ---- */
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
    h('h2', {}, 'Activité des agents (24 h)'), bars, barsNote, h('h2', {}, 'Récents'), recents];
}

/* ---- Fichiers : créations réellement enregistrées dans le stockage ---- */
function filesView() {
  if (!session()) return [loginPanel()];
  const err = h('p', { class: 'err', role: 'alert' });
  const list = asyncBox(() => rest('GET', 'generations?select=id,kind,prompt,storage_path,created_at&storage_path=not.is.null&order=created_at.desc&limit=40'), (rows, refresh) => rows.map((g) => {
    const holder = h('div', { class: 'out' }); const acts = h('div', {});
    const open = async () => { try { err.textContent = ''; const u = await signedUrl('creations', g.storage_path); holder.replaceChildren(mediaEl(mediaKind(g.kind), u, g.prompt || '')); acts.replaceChildren(mediaActions(u, `terminator-${g.id.slice(0, 8)}`)); } catch (e) { err.textContent = e.message; } };
    if (g.kind === 'image') open();
    return h('div', { class: 'panel m-enter' }, h('b', {}, `${KIND[g.kind] || g.kind} — ${ago(g.created_at)}`), h('p', { class: 'note' }, (g.prompt || '').slice(0, 120)), holder, acts,
      h('div', { class: 'btnrow' }, g.kind === 'image' ? '' : h('button', { type: 'button', onclick: open }, 'Ouvrir'),
        h('button', { type: 'button', onclick: async () => { if (!confirm('Supprimer ce fichier définitivement ?')) return; try { await removeFiles('creations', [g.storage_path]); await rest('DELETE', `generations?id=eq.${g.id}`); refresh(); } catch (e) { err.textContent = e.message; } } }, 'Supprimer')));
  }), 'Aucun fichier : génère une image, une voix ou une musique.');
  return [userBar(), err, list];
}

/* ---- Montage : images (+ audio) de tes Fichiers -> vidéo, assemblée dans l'appareil ---- */
function montageView() {
  if (!session()) return [loginPanel()];
  const err = h('p', { class: 'err', role: 'alert' }); const out = h('div', { class: 'out' }); const info = h('p', { class: 'note' }, 'Chargement de tes fichiers…');
  const imgBox = h('div', { class: 'list' }); const audioSel = h('select', { 'aria-label': 'Audio' }, h('option', { value: '' }, 'Sans audio'));
  const secs = h('select', { 'aria-label': 'Durée par image' }, [2, 3, 5].map((n) => h('option', { value: n, selected: n === 3 ? '' : false }, `${n} s par image`)));
  const fmt = h('select', { 'aria-label': 'Format' }, h('option', { value: '1280x720' }, 'Paysage 16:9'), h('option', { value: '720x1280' }, 'Portrait 9:16'));
  const title = h('input', { type: 'text', maxlength: 80, placeholder: 'Titre affiché sur la vidéo (facultatif)', 'aria-label': 'Titre' });
  let files = [];
  rest('GET', 'generations?select=id,kind,prompt,storage_path&storage_path=not.is.null&order=created_at.desc&limit=40').then((rows) => {
    files = rows; const imgs = rows.filter((r) => r.kind === 'image');
    info.textContent = imgs.length ? 'Coche les images à assembler (dans l’ordre de la liste).' : 'Aucune image : génère-en d’abord dans le Studio Image.';
    imgBox.replaceChildren(...imgs.map((g) => h('label', { class: 'opt' }, h('input', { type: 'checkbox', value: g.id }), (g.prompt || 'image').slice(0, 60))));
    rows.filter((r) => r.kind === 'voice' || r.kind === 'music').forEach((a) => audioSel.append(h('option', { value: a.id }, `${a.kind === 'music' ? 'Musique' : 'Voix'} — ${(a.prompt || '').slice(0, 40)}`)));
  }).catch((e) => { err.textContent = e.message; });
  const go = h('button', { type: 'button' }, 'Créer la vidéo');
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
  return [h('div', { class: 'panel' }, info, imgBox, audioSel, secs, fmt, title, h('div', { class: 'btnrow' }, go), err), out,
    h('p', { class: 'note' }, 'La vidéo est enregistrée en temps réel dans l’appareil (fondu entre images, titre, audio). Pas de découpage ni de timeline multipiste.')];
}

/* ---- Cerveau holographique : état = opérations réelles (voir viz/brain.js) ---- */
function brainWidget(big) {
  const cv = h('canvas', { class: big ? 'brain big' : 'brain', 'aria-hidden': 'true' });
  const lab = h('span', { class: 'brain-label', role: 'status', 'aria-live': 'polite' });
  const w = big ? Math.min(innerWidth - 32, 480) : 48; const hh = big ? 220 : 48;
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
  const main = $('#main'); const view = (VIEWS[s.id] || placeholder(s))();
  const isHome = s.id === 'accueil';
  const back = isHome ? '' : h('button', { type: 'button', class: 'back m-press', 'aria-label': 'Retour', onclick: () => { location.hash = `#/${{ image: 'studio', video: 'studio', voix: 'studio', musique: 'studio', montage: 'studio' }[s.id] || 'accueil'}`; } }, '‹');
  main.replaceChildren(h('header', { class: isHome ? 'holo-head home' : 'appbar' }, back, h('h1', { class: 'm-enter' }, s.titre), brainWidget(isHome)), ...view);
  document.title = `${s.titre} — TERMINATOR`;
  $('#nav').replaceChildren(...NAV.map((id) => { const n = getScreen(id);
    return h('a', { class: 'm-press' + (id === s.id ? ' on' : ''), href: `#/${id}`, 'aria-current': id === s.id ? 'page' : false }, ico({ accueil: 'home', historique: 'history', fichiers: 'files', reglages: 'settings' }[id] || 'plus', 'nav-ico'), n.court || n.titre); }));
  main.scrollTo?.(0, 0); main.focus({ preventScroll: true });
}
addEventListener('hashchange', render);
render(); syncFx();
/* ---- Démarrage : la barre avance avec de VRAIES étapes (interface, session, ping serveur) ---- */
const bar = $('#boot-bar'); const btxt = $('#boot-txt'); const bootCv = $('#boot-brain'); let bootRaf = 0;
const prog = (p, t) => { bar?.style.setProperty('--p', `${p}%`); if (t && btxt) btxt.textContent = t; };
if (bootCv) { setBrain('execution'); const bg = bootCv.getContext('2d'); const bl = (t) => { if (!bootCv.isConnected) return; drawBrain(bg, 220, 200, t / 1000, 'execution', { detail: motion.profile === 'lite' ? 'low' : 'high' }); if (motion.profile !== 'off') bootRaf = requestAnimationFrame(bl); }; bl(performance.now()); }
let booted = false;
const endBoot = () => { if (booted) return; booted = true; cancelAnimationFrame(bootRaf); if (brainState() === 'execution') setBrain('repos'); $('#splash')?.remove(); };
prog(40, session() ? 'Session trouvée…' : 'Interface chargée…');
pingServer().then((ok) => { if (ok) syncQueue(); prog(100, ok ? 'Serveur en ligne' : 'Serveur injoignable : fonctions limitées'); setTimeout(endBoot, motion.profile === 'off' ? 0 : 500); });
setTimeout(endBoot, 7000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
