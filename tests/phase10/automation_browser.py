import json, subprocess, sys, time
from playwright.sync_api import sync_playwright

PORT = 8766
BASE = f"http://localhost:{PORT}/index.html"
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--directory", "ui"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
calls = []
now = "2026-12-20T10:00:00Z"
AGENTS = [{"slug": "principal", "name": "Agent principal", "role": "chef", "allowed_tools": ["gemini"]},
          {"slug": "video", "name": "Agent vidéo", "role": "vidéo", "allowed_tools": ["huggingface"]}]
MISSIONS = [{"id": "11111111-1111-1111-1111-111111111111", "goal": "Plan de lancement", "status": "waiting_validation", "result": "Réponse finale prête", "error_code": None, "origin": "manual", "created_at": now},
            {"id": "22222222-2222-2222-2222-222222222222", "goal": "Veille", "status": "running", "result": None, "error_code": None, "origin": "schedule", "created_at": now}]
SCHEDULES = [{"id": "33333333-3333-3333-3333-333333333333", "name": "Veille quotidienne", "agent_slug": None, "prompt": "Résume l’actualité", "every_minutes": 1440, "enabled": False, "next_run_at": now, "last_status": "failed", "failures": 3, "run_count": 2}]
STEPS = [{"position": 0, "agent_slug": "principal", "step_kind": "plan", "status": "done", "result": {"steps": []}},
         {"position": 1, "agent_slug": "principal", "step_kind": "work", "status": "done", "result": {"text": "Analyse terminée"}}]

def handle(route, request):
    url = request.url; m = request.method
    if "/auth/v1/health" in url: return route.fulfill(status=200, json={})
    if "/rpc/agent_automation_info" in url: return route.fulfill(status=200, json={"enabled": True, "daily_cap": 30, "used_24h": 4, "waiting": 1, "max_schedules": 10, "schedules": 1, "max_steps": 4})
    if "/rpc/" in url:
        calls.append((url.split("/rpc/")[1], request.post_data))
        if "agent_mission_create" in url: return route.fulfill(status=400, json={"message": "too_many_waiting"})
        return route.fulfill(status=200, json=None)
    if "/rest/v1/agents" in url: return route.fulfill(status=200, json=AGENTS)
    if "/rest/v1/agent_missions" in url: return route.fulfill(status=200, json=MISSIONS)
    if "/rest/v1/agent_schedules" in url: return route.fulfill(status=200, json=SCHEDULES)
    if "/rest/v1/tasks" in url and "mission_id=eq." in url: return route.fulfill(status=200, json=STEPS)
    if "/rest/v1/tasks" in url: return route.fulfill(status=200, json=[])
    return route.fulfill(status=200, json=[])

ok = True; errs = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(viewport={"width": 390, "height": 800})
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/*supabase.co/**", handle)
        pg.add_init_script("localStorage.setItem('terminator.session', JSON.stringify({access_token:'t',refresh_token:'r',expires_at:9999999999,email:'a@b.c',uid:'u'}))")
        pg.goto(f"{BASE}#/automatisation"); pg.wait_for_timeout(1800)
        txt = pg.inner_text("main")
        if "automatisation" not in txt.lower(): ok = False; print("TITRE ABSENT")
        for needle in ["Tâches des 24 h : 4 / 30", "Plan de lancement", "En cours", "Veille quotidienne", "Suspendue après 3 échecs", "Approuver", "Rejeter", "Annuler"]:
            if needle not in txt: ok = False; print("MANQUE:", needle)
        opts = pg.locator("select[aria-label='Agent'] option").evaluate_all("els => els.map((e) => e.textContent)")
        if len(opts) != 1 or "principal" not in opts[0]: ok = False; print("AGENTS:", opts)
        pg.locator("button", has_text="Approuver").first.click(); pg.wait_for_timeout(500)
        if not any(c[0] == "agent_mission_decide" and '"p_approve":true' in (c[1] or "") for c in calls): ok = False; print("APPROBATION NON ENVOYÉE", calls)
        pg.locator("summary", has_text="Étapes").first.click(); pg.wait_for_timeout(500)
        if "Analyse terminée" not in pg.inner_text("main"): ok = False; print("ÉTAPES ABSENTES")
        pg.locator("textarea[aria-label='Objectif de la mission']").fill("Un objectif valide"); pg.locator("button", has_text="Lancer la mission").click(); pg.wait_for_timeout(500)
        if "Trop de résultats attendent ta validation" not in pg.inner_text("main"): ok = False; print("ERREUR NON TRADUITE")
        pg.screenshot(path="/tmp/auto.png", full_page=False)
        pg.goto(f"{BASE}#/agents"); pg.wait_for_timeout(600)
        if pg.locator("button", has_text="Automatisation").count() != 1: ok = False; print("BOUTON AGENTS ABSENT")
        pg.goto(f"{BASE}#/plus"); pg.wait_for_timeout(500)
        if "automatisation" not in pg.inner_text("main").lower(): ok = False; print("PLUS ABSENT")
        b.close()
finally:
    srv.terminate()
print("OK" if ok and not errs else f"ÉCHEC {errs}")
sys.exit(0 if ok and not errs else 1)
