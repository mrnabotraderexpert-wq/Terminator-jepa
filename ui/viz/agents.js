export const STATUS_COLORS = { attente: '#8aa0b8', preparation: '#ffb020', cours: '#00e5ff', validation: '#ff4fd8', terminee: '#3ddc84', echouee: '#ff5252', annulee: '#5a6b7d' };
const ABBR = { principal: 'PR', recherche: 'RE', analyse: 'AN', programmation: 'PG', planification: 'PL', memoire: 'ME', securite: 'SE', image: 'IM', video: 'VI', vocal: 'VO', musical: 'MS', multimedia: 'MM', motion: 'MD' };
/** Dessine les agents en anneau autour de l'agent principal, avec anneau de progression et échanges récents. */
export function drawAgents(g, s, w, h) {
  g.clearRect(0, 0, w, h);
  const cx = w / 2; const cy = h / 2; const R = Math.min(w, h) / 2 - 26; const pos = {};
  const main = s.agents.find((a) => a.id === 'principal'); const others = s.agents.filter((a) => a.id !== 'principal');
  if (main) pos[main.id] = [cx, cy];
  others.forEach((a, i) => { const t = -Math.PI / 2 + (i / others.length) * 2 * Math.PI; pos[a.id] = [cx + R * Math.cos(t), cy + R * Math.sin(t)]; });
  g.lineWidth = 1; g.strokeStyle = 'rgba(0,229,255,.12)';
  if (main) { g.beginPath(); for (const a of others) { g.moveTo(...pos[main.id]); g.lineTo(...pos[a.id]); } g.stroke(); }
  g.strokeStyle = 'rgba(0,229,255,.8)'; g.lineWidth = 2; g.beginPath();
  for (const m of s.messages || []) { g.moveTo(...pos[m.from]); g.lineTo(...pos[m.to]); }
  g.stroke();
  g.font = '10px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const a of s.agents) {
    const [x, y] = pos[a.id]; const col = STATUS_COLORS[a.status]; const r = a === main ? 18 : 14;
    g.fillStyle = '#0c1220'; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
    g.strokeStyle = col; g.lineWidth = 3; g.beginPath(); g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.max(a.progress, a.status === 'cours' ? 0.02 : 0) * 6.2832); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = 1; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.stroke();
    g.fillStyle = col; g.fillText(ABBR[a.id] || a.id.slice(0, 2).toUpperCase(), x, y);
  }
}
