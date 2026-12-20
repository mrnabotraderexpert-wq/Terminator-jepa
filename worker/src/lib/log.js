// Journal structuré SANS données sensibles : seuls des champs d'une liste blanche sont écrits.
// Jamais de prompt, de message, de jeton, de clé, d'e-mail ni de corps de réponse.
const ALLOWED = new Set(['id', 'route', 'method', 'status', 'ms', 'code', 'service', 'ok']);

export function log(level, fields) {
  const safe = {};
  for (const [k, v] of Object.entries(fields)) {
    if (ALLOWED.has(k) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) safe[k] = typeof v === 'string' ? v.slice(0, 80) : v;
  }
  const line = JSON.stringify({ level, t: new Date().toISOString(), ...safe });
  if (level === 'error') console.error(line); else console.log(line);
}
