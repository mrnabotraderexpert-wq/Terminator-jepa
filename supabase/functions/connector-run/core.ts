export type Connector = "email" | "telegram" | "slack";
export type Env = Record<string, string | undefined>;
export type Built = { url: string; init: { method: string; headers: Record<string, string>; body: string } };

export const CONNECTORS: Connector[] = ["email", "telegram", "slack"];
export const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const filled = (v: string | undefined) => typeof v === "string" && v.trim().length > 0;

export function configured(c: string, env: Env): boolean {
  if (c === "email") return filled(env.RESEND_API_KEY) && filled(env.EMAIL_FROM);
  if (c === "telegram") return filled(env.TELEGRAM_BOT_TOKEN) && /^-?\d{5,20}$/.test((env.TELEGRAM_CHAT_ID ?? "").trim());
  if (c === "slack") return /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{10,}$/.test((env.SLACK_WEBHOOK_URL ?? "").trim());
  return false;
}

export function buildRequest(c: string, params: Record<string, unknown>, env: Env): Built | null {
  if (!configured(c, env)) return null;
  const json = { "Content-Type": "application/json" };
  if (c === "email") {
    const { to, subject, body } = params as { to?: string; subject?: string; body?: string };
    if (typeof to !== "string" || typeof subject !== "string" || typeof body !== "string") return null;
    return { url: "https://api.resend.com/emails", init: { method: "POST", headers: { ...json, Authorization: `Bearer ${env.RESEND_API_KEY!.trim()}` }, body: JSON.stringify({ from: env.EMAIL_FROM!.trim(), to: [to], subject, text: body }) } };
  }
  const text = (params as { text?: string }).text;
  if (typeof text !== "string" || !text.trim()) return null;
  if (c === "telegram") return { url: `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN!.trim()}/sendMessage`, init: { method: "POST", headers: json, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID!.trim(), text, disable_web_page_preview: true }) } };
  if (c === "slack") return { url: env.SLACK_WEBHOOK_URL!.trim(), init: { method: "POST", headers: json, body: JSON.stringify({ text }) } };
  return null;
}

export function classify(status: number): string {
  if (status === 429) return "provider_quota";
  if (status === 408 || status >= 500) return "transient";
  if (status === 401 || status === 403) return "not_authorized";
  return "rejected";
}

export const PUBLIC_CODES = ["not_found", "daily_cap", "not_configured", "provider_quota", "transient", "not_authorized", "rejected", "interrupted"];
