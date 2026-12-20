import { HttpError } from './http.js';

const hits = new Map();
export function resetLimits() { hits.clear(); }

export async function rateLimit(env, key) {
  const limit = Number(env.RATE_LIMIT_PER_MINUTE) || 30;
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < 60_000);
  if (arr.length >= limit) throw new HttpError(429, 'rate_limited', 'Veuillez réessayer dans quelques instants.', { retry_after: 60 });
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 60_000)) hits.delete(k);
  if (env.RATE_LIMITER?.limit) {
    const { success } = await env.RATE_LIMITER.limit({ key });
    if (!success) throw new HttpError(429, 'rate_limited', 'Veuillez réessayer dans quelques instants.', { retry_after: 60 });
  }
}

export async function usedToday(env, user, provider) {
  const since = new Date(Date.now() - 864e5).toISOString();
  const q = `user_id=eq.${encodeURIComponent(user.id)}&provider=eq.${encodeURIComponent(provider)}&created_at=gte.${encodeURIComponent(since)}&select=id`;
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/api_usage?${q}`, {
    method: 'HEAD', headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${user.token}`, Prefer: 'count=exact', Range: '0-0' },
  }).catch(() => null);
  if (!r || !(r.ok || r.status === 206)) return null;
  const m = /\/(\d+)$/.exec(r.headers.get('Content-Range') || '');
  return m ? Number(m[1]) : null;
}

export async function assertQuota(env, user, provider) {
  const used = await usedToday(env, user, provider);
  if (used === null) throw new HttpError(503, 'quota_unreadable', 'Service temporairement indisponible.');
  if (used >= (Number(env.DAILY_LIMIT_PER_USER) || 50)) throw new HttpError(429, 'quota_exceeded', 'Limite quotidienne atteinte. Veuillez réessayer plus tard.');
  return used;
}

export async function record(env, rows) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return false;
  const h = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
  let ok = true;
  for (const [table, row] of rows) {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}`, { method: 'POST', headers: h, body: JSON.stringify(row) }).catch(() => null);
    if (!r?.ok) ok = false;
  }
  return ok;
}
