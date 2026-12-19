import tokens from './motion/tokens.json' with { type: 'json' };
import { startMotion } from './motion/index.js';
import { SCREENS, NAV } from './screens.js';
import { parseHash, getScreen } from './router.js';
import { demoSource } from './data/source.js';
import { LABELS } from './data/contract.js';
import { drawJepa } from './viz/jepa.js';
import { drawAgents } from './viz/agents.js';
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
const userBar = () => h('p', { class: 'note' }, `Connecté : ${session().email || 'utilisateur'} `,
  h('button', { type: 'button', class: 'link', onclick: () => { signOut(); convId = null; chatLog = []; render(); } }, 'Se déconnecter'));
function chatView() {
  if (!session()) return [loginPanel()];
  const box = h('div', { class: 'chat', role: 'log', 'aria-live': 'polite' });
  const err = h('p', { class: 'err', role: 'alert' });
  const input = h('textarea', { rows: 2, maxlength: 8000, placeholder: 'Écris ton message…', 'aria-label': 'Message' });
  const paint = () => box.replaceChildren(...chatLog.map((m) => h('div', { class: `msg ${m.role}` }, m.text)));
  const send = h('button', { type: 'button' }, 'Envoyer');
  send.onclick = async () => {
    const text = input.value.trim(); if (!text) return;
    err.textContent = ''; send.disabled = true; chatLog.push({ role: 'user', text }); input.value = ''; paint();
    try { const d = await callFunction('gemini-chat', { message: text, conversation_id: convId || undefined }); convId = d.conversation_id; chatLog.push({ role: 'ai', text: d.reply }); }
    catch (e) { err.textContent = e.message; }
    send.disabled = false; paint(); box.scrollTo?.(0, box.scrollHeight);
  };
  paint();
  return [userBar(), box, err, input, h('div', { class: 'btnrow' }, send, h('button', { type: 'button', onclick: () => { convId = null; chatLog = []; paint(); } }, 'Nouvelle conversation'))];
}

const mediaEl = (kind, url, alt) => kind === 'image' || kind === 'img' ? h('img', { src: url, alt, class: 'gen' })
  : h(kind === 'video' ? 'video' : 'audio', { src: url, controls: '', class: 'gen' });
const asyncBox = (load, paintRows, empty) => {
  const box = h('div', { class: 'list' }, h('p', { class: 'note' }, 'Chargement…'));
  load().then((rows) => box.replaceChildren(...(rows.length ? paintRows(rows, refresh) : [h('p', { class: 'note' }, empty)])))
    .catch((e) => box.replaceChildren(h('p', { class: 'err' }, e.message)));
  function refresh() { box.replaceChildren(h('p', { class: 'note' }, 'Chargement…')); asyncBox._r(box, load, paintRows, empty); }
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
  const go = h('button', { type: 'button' }, cfg[1]);
  go.onclick = async () => {
    const p = prompt.value.trim(); if (!p) return;
    err.textContent = ''; out.replaceChildren(h('p', { class: 'note' }, 'Génération en cours (peut prendre du temps)…')); go.disabled = true;
    try {
      const d = await callFunction('hf-image', { kind, prompt: p });
      if (!isSupabaseUrl(d.url)) throw new Error('Réponse sans fichier valide.');
      out.replaceChildren(mediaEl(kind === 'tts' || kind === 'music' ? 'audio' : kind, d.url, p));
    } catch (e) { out.replaceChildren(); err.textContent = e.message; }
    go.disabled = false;
  };
  return [userBar(), prompt, h('div', { class: 'btnrow' }, go), err, out, h('p', { class: 'note' }, `Modèle : secret serveur ${cfg[2]} (à définir ; aucun modèle n’est supposé fonctionner sans test).`)];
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
  rest('GET', 'agents?select=slug,name,role&order=name').then((rows) => sel.replaceChildren(...rows.map((a) => h('option', { value: a.slug }, `${a.name} — ${a.role}`)))).catch((e) => { err.textContent = e.message; });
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
  agents: () => vizView('agents'),
  accueil: () => [h('p', { class: 'lead' }, 'Interface de contrôle unifiée. Les moteurs IA apparaîtront ici dès qu’ils seront reliés.'), chip(),
    h('div', { class: 'grid' }, SCREENS.filter((s) => s.id !== 'accueil').map(card))],
  securite: () => [h('p', { class: 'lead' }, 'Autonomie supervisée : l’humain décide pour toute action sensible.'),
    ...[['Niveau 1 — faible', 'Analyse, recherche locale, organisation. Automatique seulement si la politique l’autorise.'],
        ['Niveau 2 — moyen', 'Modification de fichiers, publication. Confirmation humaine obligatoire.'],
        ['Niveau 3 — élevé', 'Suppression irréversible, transactions, permissions. Autorisation explicite obligatoire.']]
      .map(([t, d], i) => h('div', { class: 'panel m-enter', vars: { '--i': i } }, h('b', {}, t), h('p', {}, d))),
    h('p', { class: 'note' }, 'Cet écran décrit la politique. Le superviseur qui l’applique sera branché en phase 15.')],
  reglages: () => {
    const cur = motion.settings.motion || 'auto';
    const opts = [['auto', 'Automatique (recommandé)'], ['off', 'Réduire les animations (aucune)'], ['lite', 'Légères'], ['standard', 'Standard'], ['rich', 'Riches (3D si possible)']];
    return [h('div', { class: 'panel m-enter' }, h('b', {}, 'Animations'), chip(),
      ...opts.map(([v, l]) => h('label', { class: 'opt' },
        h('input', { type: 'radio', name: 'mo', value: v, checked: v === cur ? '' : false, onchange: () => motion.setPreference(v) }), l)),
      h('p', { class: 'note' }, 'Le réglage « réduire les animations » d’Android est toujours respecté.'))];
  },
  apropos: () => [h('div', { class: 'panel m-enter' }, h('b', {}, 'TERMINATOR JEPA — projet expérimental'),
    h('p', {}, 'Ce n’est pas une AGI. Les écrans « À brancher » sont des emplacements : aucun moteur n’y est relié pour l’instant.'),
    h('p', {}, 'Budget : 0 FCFA, aucune API payante. Aucun déploiement sans ton autorisation.'))],
};
const placeholder = (s) => () => [h('div', { class: 'panel m-enter' }, h('b', {}, 'Non branché'),
  h('p', {}, `Cet écran attend : ${s.depend}.`), h('p', { class: 'note' }, 'Aucune fonction n’est simulée ici.'))];

function render() {
  cleanups.forEach((f) => f()); cleanups = [];
  const s = getScreen(parseHash(location.hash));
  const main = $('#main'); const view = (VIEWS[s.id] || placeholder(s))();
  main.replaceChildren(h('h1', { class: 'm-enter' }, s.titre), ...view);
  document.title = `${s.titre} — TERMINATOR`;
  $('#nav').replaceChildren(...NAV.map((id) => { const n = getScreen(id);
    return h('a', { class: 'm-press' + (id === s.id ? ' on' : ''), href: `#/${id}`, 'aria-current': id === s.id ? 'page' : false }, h('span', {}, n.icone), n.court || n.titre); }));
  main.scrollTo?.(0, 0); main.focus({ preventScroll: true });
}
addEventListener('hashchange', render);
render(); syncFx();
setTimeout(() => $('#splash')?.remove(), motion.profile === 'off' ? 0 : 900);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
