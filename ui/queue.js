/* File d'attente hors ligne : les générations demandées sans connexion sont gardées sur l'appareil puis envoyées au retour du réseau. */
const KEY = 'terminator.queue'; const MAX = 20;
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const save = (q) => { try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* stockage indisponible */ } };
const notify = () => { if (typeof window !== 'undefined' && window.dispatchEvent) window.dispatchEvent(new CustomEvent('terminator:queue')); };
export const pending = () => load().length;
export function enqueue(job) {
  const q = load(); if (q.length >= MAX) throw new Error(`File d'attente pleine (${MAX} max).`);
  q.push({ ...job, at: new Date().toISOString() }); save(q); notify(); return q.length;
}
/** Exécute les tâches une par une. Réseau coupé : on s'arrête et on garde le reste. Autre erreur : la tâche est retirée et signalée. */
export async function flush(run, online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false)) {
  const q = load(); const left = []; const failed = []; let done = 0;
  for (let i = 0; i < q.length; i++) {
    if (!online()) { left.push(...q.slice(i)); break; }
    try { await run(q[i]); done++; } catch (e) {
      if (e instanceof TypeError || !online()) { left.push(...q.slice(i)); break; }
      failed.push({ job: q[i], error: e.message });
    }
  }
  save(left); notify(); return { done, failed, left: left.length };
}
