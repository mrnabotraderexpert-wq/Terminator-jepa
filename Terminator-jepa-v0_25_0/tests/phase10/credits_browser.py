import json, subprocess, sys, time
from playwright.sync_api import sync_playwright

PORT = 8768
BASE = f"http://localhost:{PORT}/index.html"
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--directory", "ui"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
ORDER = "33333333-3333-4333-8333-333333333333"
state = {"enabled": True, "paid": False, "checks": 0, "buys": [], "balance": 22}

def overview():
    if not state["enabled"]:
        return {"enabled": False, "balance": 0}
    return {"enabled": True, "balance": state["balance"], "costs": {"video": 10, "music_30s": 1},
            "packs": [{"id": "decouverte", "label": "Découverte", "credits": 10, "price_fcfa": 500}, {"id": "standard", "label": "Standard", "credits": 22, "price_fcfa": 1000}],
            "history": [{"delta": 22, "reason": "purchase", "at": "2026-12-20T10:00:00Z"}, {"delta": -10, "reason": "generation", "at": "2026-12-20T10:30:00Z"}, {"delta": 10, "reason": "refund", "at": "2026-12-20T10:40:00Z"}],
            "order": None}

def handle(route, request):
    url = request.url
    if "/auth/v1/health" in url: return route.fulfill(status=200, json={})
    if "/rpc/credit_overview" in url: return route.fulfill(status=200, json=overview())
    if "/rpc/gen_queue_info" in url: return route.fulfill(status=200, json={"workers_online": 0, "video_online": 0, "music_online": 0, "queued": 0, "paid_active": True, "paid_mode": "fallback"})
    if "/functions/v1/credits" in url:
        body = json.loads(request.post_data)
        if body["action"] == "buy":
            state["buys"].append(body)
            return route.fulfill(status=200, json={"ok": True, "order_id": ORDER, "credits": 22, "amount_fcfa": 1000, "pay_url": "https://maya-pay.com/#/pay?i=mid1"})
        if body["action"] == "check":
            state["checks"] += 1
            if state["checks"] >= 2:
                state["balance"] = 44
                return route.fulfill(status=200, json={"ok": True, "state": "paid", "credits": 22, "balance": 44})
            return route.fulfill(status=200, json={"ok": True, "state": "pending"})
    if "/rpc/" in url: return route.fulfill(status=200, json=None)
    return route.fulfill(status=200, json=[])

ok = True; errs = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(viewport={"width": 390, "height": 800})
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/*supabase.co/**", handle)
        pg.add_init_script("localStorage.setItem('terminator.session', JSON.stringify({access_token:'t',refresh_token:'r',expires_at:9999999999,email:'moi@exemple.org',uid:'u'}))")

        pg.goto(f"{BASE}#/credits"); pg.wait_for_timeout(1800)
        txt = pg.inner_text("main")
        for needle in ["Solde", "22 crédits", "Vidéo : 10 crédits", "1 crédit par tranche de 30 secondes", "remboursés automatiquement", "Découverte — 10 crédits", "Standard — 22 crédits", "1000 FCFA", "Achat", "Création", "Remboursement", "+22", "−10"]:
            if needle not in txt: ok = False; print("MANQUE:", needle)
        for forbidden in ["credit_overview", "payment_unavailable", "undefined", "[object", "maya_key"]:
            if forbidden in txt: ok = False; print("TEXTE TECHNIQUE VISIBLE:", forbidden)

        pg.locator(".packs button", has_text="Standard").click(); pg.wait_for_timeout(600)
        if state["buys"] != [{"action": "buy", "pack_id": "standard"}]: ok = False; print("ACHAT: corps inattendu", state["buys"])
        link = pg.locator("a.btnlink")
        if link.count() != 1: ok = False; print("LIEN DE PAIEMENT ABSENT")
        else:
            if link.get_attribute("href") != "https://maya-pay.com/#/pay?i=mid1": ok = False; print("HREF", link.get_attribute("href"))
            if link.get_attribute("target") != "_blank" or "noopener" not in (link.get_attribute("rel") or ""): ok = False; print("LIEN NON SÉCURISÉ")
        txt = pg.inner_text("main")
        if "22 crédits — 1000 FCFA" not in txt or "En attente du paiement" not in txt: ok = False; print("CARTE DE COMMANDE INCOMPLÈTE", txt[:300])

        pg.wait_for_timeout(5200)
        txt = pg.inner_text("main")
        if "44 crédits" not in txt: ok = False; print("SOLDE NON MIS À JOUR APRÈS PAIEMENT", txt[:200])
        if pg.locator("a.btnlink").count() != 0 and "Paiement confirmé" not in txt: pass

        state["enabled"] = False
        pg.goto(f"{BASE}#/accueil"); pg.goto(f"{BASE}#/credits"); pg.wait_for_timeout(1200)
        txt = pg.inner_text("main")
        if "pas encore ouvert" not in txt or pg.locator(".packs").count() != 0: ok = False; print("ÉTAT DÉSACTIVÉ INCORRECT", txt[:200])

        state["enabled"] = True; state["balance"] = 22
        pg.goto(f"{BASE}#/accueil"); pg.goto(f"{BASE}#/musique"); pg.wait_for_timeout(1500)
        txt = pg.inner_text("main")
        if "Solde : 22 crédits." not in txt or "1 crédit pour cette demande" not in txt: ok = False; print("LIGNE DE SOLDE MUSIQUE", txt[:400])
        pg.locator("select[aria-label='Durée']").select_option("225"); pg.wait_for_timeout(200)
        if "8 crédits pour cette demande" not in pg.inner_text("main"): ok = False; print("COÛT 225 s NON MIS À JOUR")
        pg.goto(f"{BASE}#/accueil"); pg.goto(f"{BASE}#/video"); pg.wait_for_timeout(1500)
        if "10 crédits pour cette demande" not in pg.inner_text("main"): ok = False; print("COÛT VIDÉO")
        pg.goto(f"{BASE}#/plus"); pg.wait_for_timeout(500)
        if pg.locator("a.card", has_text="Crédits").count() != 1: ok = False; print("CARTE CRÉDITS ABSENTE DE « PLUS »")
        b.close()
finally:
    srv.terminate()
if errs: ok = False; print("ERREURS JS:", errs)
print("OK" if ok else "ÉCHEC"); sys.exit(0 if ok else 1)
