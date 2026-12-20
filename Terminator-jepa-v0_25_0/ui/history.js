const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const cleanTerm = (s) => String(s ?? '').replace(/[*,()%\\:"'`<>;]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

export function convPath(term, ids = []) {
  const base = 'conversations?select=id,title,updated_at&order=updated_at.desc&limit=30';
  const t = cleanTerm(term);
  if (!t) return base;
  const safe = [...new Set(ids)].filter((i) => UUID.test(i)).slice(0, 100);
  const enc = encodeURIComponent(t);
  return `${base}&or=(title.ilike.*${enc}*${safe.length ? `,id.in.(${safe.join(',')})` : ''})`;
}
export const msgSearchPath = (term) => `messages?select=conversation_id&content=ilike.*${encodeURIComponent(cleanTerm(term))}*&limit=200`;
export const isUuid = (s) => UUID.test(String(s));
export const toChatLog = (rows) => rows.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'ai' : 'user', text: String(m.content ?? '') }));
