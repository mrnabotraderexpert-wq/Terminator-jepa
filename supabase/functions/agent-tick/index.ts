import { createClient } from "npm:@supabase/supabase-js@2";
import { buildPlanSystem, buildSystem, buildUserPrompt, codeFromStatus, extractProposals, parsePlan, sameSecret } from "./core.ts";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const DEFAULT_MODEL = "gemini-3.5-flash-lite";

class GeminiError extends Error {
  code: string;
  constructor(code: string) { super(code); this.code = code; }
}

async function gemini(system: string, prompt: string, asJson: boolean) {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new GeminiError("model_error");
  const model = Deno.env.get("GEMINI_MODEL") ?? DEFAULT_MODEL;
  let r: Response;
  try {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        ...(asJson ? { generationConfig: { responseMimeType: "application/json" } } : {}),
      }),
      signal: AbortSignal.timeout(90000),
    });
  } catch { throw new GeminiError("transient"); }
  if (!r.ok) { console.error("gemini_status", r.status); throw new GeminiError(codeFromStatus(r.status)); }
  const g = await r.json().catch(() => ({}));
  const text = g?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  if (!text.trim()) throw new GeminiError("empty");
  return { text, model };
}

type Task = { id: string; user_id: string; agent_slug: string; mission_id: string | null; position: number; step_kind: string; payload: { prompt?: string; goal?: string } };

async function runTask(admin: ReturnType<typeof createClient>, t: Task, maxSteps: number) {
  const fail = async (code: string) => { await admin.rpc("agent_fail", { p_task: t.id, p_code: code }); };
  try {
    const { data: ag } = await admin.from("agents").select("slug,name,role").eq("slug", t.agent_slug).maybeSingle();
    if (!ag) return await fail("model_error");
    const { data: mem } = await admin.from("memories").select("content").eq("user_id", t.user_id).order("created_at", { ascending: false }).limit(10);
    const memories = (mem ?? []).map((m: { content: string }) => m.content);

    if (t.step_kind === "plan") {
      const { data: all } = await admin.from("agents").select("slug,name,role,allowed_tools");
      const usable = (all ?? []).filter((a: { allowed_tools: string[] }) => (a.allowed_tools ?? []).includes("gemini"));
      const out = await gemini(buildPlanSystem(usable, maxSteps, memories), buildUserPrompt(t, []), true);
      const steps = parsePlan(out.text, maxSteps);
      if (!steps) return await fail("bad_plan");
      const { data: res, error } = await admin.rpc("agent_plan_apply", { p_task: t.id, p_steps: steps, p_model: out.model });
      if (error) { console.error("plan_apply_error"); return; }
      if (res === "bad_plan") await fail("bad_plan");
      return;
    }

    let context: { position: number; agent: string; text: string }[] = [];
    if (t.mission_id) {
      const { data: prev } = await admin.from("tasks").select("position,agent_slug,result").eq("mission_id", t.mission_id).lt("position", t.position).gt("position", 0).eq("status", "done").order("position");
      context = (prev ?? []).map((p: { position: number; agent_slug: string; result: { text?: string } | null }) => ({ position: p.position, agent: p.agent_slug, text: String(p.result?.text ?? "") }));
    }
    const out = await gemini(buildSystem(ag, memories), buildUserPrompt(t, context), false);
    const { text: finalText, proposals } = extractProposals(out.text);
    const { error } = await admin.rpc("agent_complete", { p_task: t.id, p_text: finalText || "Action proposée : voir « Actions à valider ».", p_model: out.model });
    if (error) { console.error("complete_error"); return; }
    for (const p of proposals) {
      try {
        const { error: pe } = await admin.rpc("action_propose", { p_user: t.user_id, p_mission: t.mission_id, p_task: t.id, p_agent: t.agent_slug, p_connector: p.connector, p_summary: p.summary, p_params: p.params });
        if (pe) console.error("propose_error");
      } catch { console.error("propose_error"); }
    }
  } catch (e) {
    await fail(e instanceof GeminiError ? e.code : "transient").catch(() => {});
  }
}

declare const EdgeRuntime: { waitUntil?: (p: Promise<unknown>) => void } | undefined;

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST uniquement" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: cfg } = await admin.from("automation_config").select("tick_secret,enabled,max_steps").eq("id", 1).maybeSingle();
  if (!cfg || !sameSecret(req.headers.get("x-tick-secret") ?? "", cfg.tick_secret)) return json({ error: "unauthorized" }, 401);
  if (!cfg.enabled) return json({ ok: true, claimed: 0 });
  const { data: tasks, error } = await admin.rpc("agent_claim", { p_limit: 3, p_lease: 240 });
  if (error) return json({ error: "claim_failed" }, 500);
  const list = (tasks ?? []) as Task[];
  const work = Promise.all(list.map((t) => runTask(admin, t, cfg.max_steps)));
  if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) {
    EdgeRuntime.waitUntil(work);
    return json({ ok: true, claimed: list.length }, 202);
  }
  await work;
  return json({ ok: true, claimed: list.length });
});
