import json, subprocess, sys, time
from playwright.sync_api import sync_playwright

PORT = 8767
BASE = f"http://localhost:{PORT}/index.html"
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--directory", "ui"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
calls = []
fn_calls = []
soon = "2027-01-01T00:00:00Z"
ACTIONS = [
    {"id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "connector": "email", "origin": "agent", "agent_slug": "principal", "summary": "Envoyer le rapport", "params": {"to": "client@exemple.org", "subject": "Rapport hebdo", "body": "Bonjour, voici le rapport."}, "status": "pending_approval", "error_code": None, "created_at": "2026-12-20T10:00:00Z", "expires_at": soon},
    {"id": "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "connector": "telegram", "origin": "user", "agent_slug": None, "summary": "Message Telegram", "params": {"text": "Salut équipe"}, "status": "approved", "error_code": None, "created_at": "2026-12-20T09:00:00Z", "expires_at": soon},
    {"id": "cccccccc-cccc-cccc-cccc-cccccccccccc", "connector": "slack", "origin": "user", "agent_slug": None, "summary": "Message Slack", "params": {"text": "Test"}, "status": "failed", "error_code": "provider_quota", "created_at": "2026-12-20T08:00:00Z", "expires_at": soon},
    {"id": "dddddddd-dddd-dddd-dddd-dddddddddddd", "connector": "slack", "origin": "agent", "agent_slug": "principal", "summary": "Trop tard", "params": {"text": "Ancien"}, "status": "pending_approval", "error_code": None, "created_at": "2026-12-10T08:00:00Z", "expires_at": "2026-12-13T08:00:00Z"},
]

def handle(route, request):
    url = request.url
    if "/auth/v1/health" in url: return route.fulfill(status=200, json={})
    if "/rpc/agent_automation_info" in url: return route.fulfill(status=200, json={"enabled": True, "daily_cap": 30, "used_24h": 0, "waiting": 0, "max_schedules": 10, "schedules": 0, "max_steps": 4})
    if "/rpc/action_decide" in url:
        calls.append(("action_decide", request.post_data)); return route.fulfill(status=200, json="approved")
    if "/rpc/" in url:
        calls.append((url.split("/rpc/")[1], request.post_data)); return route.fulfill(status=200, json=None)
    if "/functions/v1/connector-run" in url:
        fn_calls.append(request.post_data); return route.fulfill(status=503, json={"error": "not_configured"})
    if "/rest/v1/agents" in url: return route.fulfill(status=200, json=[{"slug": "principal", "name": "Agent principal", "role": "chef", "allowed_tools": ["gemini"]}])
    if "/rest/v1/agent_actions" in url: return route.fulfill(status=200, json=ACTIONS)
    return route.fulfill(status=200, json=[])

ok = True; errs = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(viewport={"width": 390, "height": 800})
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/*supabase.co/**", handle)
        pg.add_init_script("localStorage.setItem('terminator.session', JSON.stringify({access_token:'t',refresh_token:'r',expires_at:9999999999,email:'moi@exemple.org',uid:'u'}))")
        pg.goto(f"{BASE}#/automatisation"); pg.wait_for_timeout(1800)
        txt = pg.inner_text("main")
        for needle in ["Actions à valider", "À : client@exemple.org", "Objet : Rapport hebdo", "Bonjour, voici le rapport.", "demandée par Agent principal", "À valider", "Approuvée, envoi en attente", "Envoyer maintenant", "Limite du service d’envoi atteinte", "Expirée"]:
            if needle not in txt: ok = False; print("MANQUE:", needle)
        for forbidden in ["provider_quota", "not_configured", "Resend", "Slack API", "webhook"]:
            if forbidden.lower() in txt.lower() and forbidden in ("provider_quota", "not_configured"): ok = False; print("CODE BRUT VISIBLE:", forbidden)
        expired = pg.locator(".auto-item", has_text="Trop tard")
        if expired.locator("button", has_text="Approuver").count() != 0: ok = False; print("EXPIREE APPROUVABLE")
        first = pg.locator(".auto-item", has_text="Envoyer le rapport")
        first.locator("button", has_text="Approuver et envoyer").click(); pg.wait_for_timeout(800)
        if not calls or calls[0][0] != "action_decide" or '"p_approve":true' not in (calls[0][1] or ""): ok = False; print("DECISION NON ENVOYÉE", calls)
        if len(fn_calls) != 1 or "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" not in fn_calls[0]: ok = False; print("ENVOI NON DEMANDÉ APRÈS APPROBATION", fn_calls)
        if "Ce connecteur n’est pas encore activé." not in pg.inner_text("main"): ok = False; print("MESSAGE NON TRADUIT")
        calls.clear(); fn_calls.clear()
        first.locator("button", has_text="Rejeter").click(); pg.wait_for_timeout(500)
        if not calls or '"p_approve":false' not in (calls[0][1] or "") or fn_calls: ok = False; print("REJET INCORRECT", calls, fn_calls)
        calls.clear()
        pg.locator("summary", has_text="Préparer un envoi").click()
        pg.locator("select[aria-label='Connecteur']").select_option("telegram")
        if pg.locator("input[aria-label='Destinataire']").is_visible(): ok = False; print("DESTINATAIRE VISIBLE POUR TELEGRAM")
        pg.locator("textarea[aria-label='Message']").fill("Bonjour le monde")
        pg.locator("button", has_text="Préparer l’action").click(); pg.wait_for_timeout(500)
        created = [c for c in calls if c[0] == "action_create"]
        if len(created) != 1: ok = False; print("CRÉATION ABSENTE", calls)
        else:
            body = json.loads(created[0][1])
            if body["p_connector"] != "telegram" or body["p_params"] != {"text": "Bonjour le monde"}: ok = False; print("PARAMS INCORRECTS", body)
        if fn_calls: ok = False; print("ENVOI SANS APPROBATION")
        pg.screenshot(path="/tmp/actions.png", full_page=False)
        b.close()
finally:
    srv.terminate()
print("OK" if ok and not errs else f"ÉCHEC {errs}")
sys.exit(0 if ok and not errs else 1)
