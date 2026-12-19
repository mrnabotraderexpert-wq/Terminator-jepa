/* Cerveau holographique central. Son état reflète les opérations RÉELLES de l'application (appels serveur, saisie) : jamais d'animation décorative qui prétend travailler. */
export const BRAIN_STATES = {
  repos:        { label: 'Veille',        rgb: '0,229,255',   speed: 0.15, pulse: 0.8, flow: 0 },
  ecoute:       { label: 'Écoute',        rgb: '125,249,255', speed: 0.3,  pulse: 2,   flow: 0.2 },
  reflexion:    { label: 'Réflexion',     rgb: '155,107,255', speed: 0.8,  pulse: 3,   flow: 0.6 },
  analyse:      { label: 'Analyse',       rgb: '90,160,255',  speed: 0.7,  pulse: 3,   flow: 0.6 },
  recherche:    { label: 'Recherche',     rgb: '0,200,255',   speed: 0.9,  pulse: 3.5, flow: 0.7 },
  planification:{ label: 'Planification', rgb: '190,120,255', speed: 0.6,  pulse: 2.5, flow: 0.6 },
  execution:    { label: 'Exécution',     rgb: '0,255,200',   speed: 1.1,  pulse: 4,   flow: 0.9 },
  collaboration:{ label: 'Collaboration', rgb: '255,79,216',  speed: 0.9,  pulse: 3,   flow: 0.9 },
  generation:   { label: 'Génération',    rgb: '255,255,255', speed: 1.2,  pulse: 4.5, flow: 1 },
  verification: { label: 'Vérification',  rgb: '61,220,132',  speed: 0.5,  pulse: 2,   flow: 0.4 },
  erreur:       { label: 'Erreur',        rgb: '255,82,82',   speed: 0.1,  pulse: 8,   flow: 0 },
};
let state = 'repos';
let busy = 0;
export const brainState = () => state;
export function setBrain(next) {
  if (!BRAIN_STATES[next] || next === state) return;
  state = next;
  if (typeof window !== 'undefined' && window.dispatchEvent) window.dispatchEvent(new CustomEvent('terminator:brain', { detail: { state } }));
}
const later = (fn, ms) => { const t = setTimeout(fn, ms); if (t && t.unref) t.unref(); };
/** Enveloppe une opération réelle : l'état du cerveau suit son déroulement (début, vérification, erreur). */
export async function trackBrain(working, fn) {
  busy++; setBrain(working);
  try {
    const r = await fn();
    setBrain('verification');
    return r;
  } catch (e) {
    setBrain('erreur'); throw e;
  } finally {
    busy--;
    later(() => { if (!busy) setBrain('repos'); }, state === 'erreur' ? 2500 : 700);
  }
}

// Géométrie : points sur un ellipsoïde (fibonacci), arêtes entre voisins proches. Calculée une fois par densité.
const cache = {};
function geometry(n) {
  if (cache[n]) return cache[n];
  const pts = []; const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2; const r = Math.sqrt(1 - y * y); const th = ga * i;
    pts.push([Math.cos(th) * r * 1.15, y * 0.85, Math.sin(th) * r]);
  }
  const edges = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const d = (pts[i][0] - pts[j][0]) ** 2 + (pts[i][1] - pts[j][1]) ** 2 + (pts[i][2] - pts[j][2]) ** 2;
    if (d < (n > 50 ? 0.2 : 0.4)) edges.push([i, j]);
  }
  return (cache[n] = { pts, edges });
}

/** Dessine une image du cerveau. t en secondes. */
export function drawBrain(g, w, h, t, st = state, { detail = 'high' } = {}) {
  const S = BRAIN_STATES[st] || BRAIN_STATES.repos;
  const { pts, edges } = geometry(detail === 'low' ? 36 : 72);
  g.clearRect(0, 0, w, h);
  const cx = w / 2; const cy = h / 2; const R = Math.min(w, h) * 0.36;
  const beat = 0.5 + 0.5 * Math.sin(t * S.pulse);
  const flicker = st === 'erreur' ? (Math.sin(t * 30) > 0.3 ? 1 : 0.35) : 1;
  const col = (a) => `rgba(${S.rgb},${(a * flicker).toFixed(3)})`;
  // halo
  const halo = g.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.9);
  halo.addColorStop(0, col(0.16 + 0.12 * beat)); halo.addColorStop(1, col(0));
  g.fillStyle = halo; g.fillRect(0, 0, w, h);
  // rotation
  const a = t * S.speed; const ca = Math.cos(a); const sa = Math.sin(a); const tilt = 0.35; const ct = Math.cos(tilt); const stl = Math.sin(tilt);
  const P = pts.map(([x, y, z]) => {
    const x1 = x * ca + z * sa; const z1 = -x * sa + z * ca;
    const y2 = y * ct - z1 * stl; const z2 = y * stl + z1 * ct;
    const k = 1 / (1 - z2 * 0.35);
    return [cx + x1 * R * k, cy + y2 * R * k, z2];
  });
  g.lineWidth = 1;
  for (const [i, j] of edges) {
    const depth = (P[i][2] + P[j][2]) / 2; const al = 0.1 + 0.3 * (depth + 1) / 2;
    g.strokeStyle = col(al * (0.7 + 0.5 * beat)); g.beginPath(); g.moveTo(P[i][0], P[i][1]); g.lineTo(P[j][0], P[j][1]); g.stroke();
  }
  // flux de données le long des arêtes (seulement quand l'état indique une activité)
  if (S.flow > 0 && edges.length) {
    g.fillStyle = col(0.95); const n = Math.round(10 * S.flow);
    for (let k = 0; k < n; k++) {
      const [i, j] = edges[(k * 37 + Math.floor(t * 2 * S.flow * (k % 3 + 1))) % edges.length]; const f = (t * S.flow * 1.5 + k * 0.37) % 1;
      g.beginPath(); g.arc(P[i][0] + (P[j][0] - P[i][0]) * f, P[i][1] + (P[j][1] - P[i][1]) * f, 2, 0, 6.2832); g.fill();
    }
  }
  for (const [x, y, z] of P) {
    g.fillStyle = col(0.35 + 0.6 * (z + 1) / 2); g.beginPath(); g.arc(x, y, 1.2 + 1.4 * (z + 1) / 2, 0, 6.2832); g.fill();
  }
  // anneau d'onde
  const ring = (t * S.pulse * 0.25) % 1;
  g.strokeStyle = col(0.5 * (1 - ring)); g.lineWidth = 1.5; g.beginPath(); g.arc(cx, cy, R * (1 + ring * 0.9), 0, 6.2832); g.stroke();
}
