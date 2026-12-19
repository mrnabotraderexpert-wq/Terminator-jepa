const C = { ctx: 'rgba(230,241,255,.35)', target: '#ff4fd8', pred: '#00e5ff', err: 'rgba(255,176,32,.6)', axis: '#16304a', txt: '#8aa0b8' };
/** Dessine l'espace latent 2D : points prédits (cyan) vs cibles (magenta), erreurs (ambre), courbe de perte. */
export function drawJepa(g, f, w, h, { detail = 'high' } = {}) {
  g.clearRect(0, 0, w, h);
  const plotH = Math.round(h * 0.7); const size = Math.min(w - 20, plotH - 8); const ox = (w - size) / 2; const oy = 8;
  const X = (v) => ox + ((v + 1.2) / 2.4) * size; const Y = (v) => oy + (1 - (v + 1.2) / 2.4) * size;
  g.lineWidth = 1; g.strokeStyle = C.axis; g.strokeRect(ox, oy, size, size);
  if (detail === 'high') { g.fillStyle = C.ctx; for (const [x, y] of f.context) g.fillRect(X(x) - 1, Y(y) - 1, 2, 2); }
  g.strokeStyle = C.err; g.beginPath();
  f.predicted.forEach(([x, y], i) => { g.moveTo(X(x), Y(y)); g.lineTo(X(f.target[i][0]), Y(f.target[i][1])); });
  g.stroke();
  g.strokeStyle = C.target; g.lineWidth = 1.5;
  for (const [x, y] of f.target) { g.beginPath(); g.arc(X(x), Y(y), 4, 0, 6.2832); g.stroke(); }
  g.fillStyle = C.pred;
  for (const [x, y] of f.predicted) { g.beginPath(); g.arc(X(x), Y(y), 3, 0, 6.2832); g.fill(); }
  // courbe de perte
  const top = plotH + 20; const ch = h - top - 8; const L = f.lossHistory; const max = Math.max(...L, 1e-9);
  g.fillStyle = C.txt; g.font = '11px system-ui, sans-serif';
  g.fillText('cible', ox + 4, 18); g.fillStyle = C.pred; g.fillText('prédit', ox + 44, 18);
  g.fillStyle = C.txt; g.fillText(`perte (max ${max.toFixed(3)})`, 10, plotH + 14);
  g.strokeStyle = C.pred; g.lineWidth = 2; g.beginPath();
  L.forEach((v, i) => { const x = 10 + (L.length > 1 ? (i / (L.length - 1)) * (w - 20) : 0); const y = top + ch - (v / max) * ch; i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.stroke();
}
