import json, subprocess, sys, time
from playwright.sync_api import sync_playwright

PORT = 8769
BASE = f"http://localhost:{PORT}/index.html"
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--directory", "ui"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
S = {"admin": True, "rpcs": []}
OV = {"paid": {"enabled": False, "mode": "fallback", "daily_budget_cents": 0, "user_daily_video": 2, "user_daily_music": 4}, "spent_24h_cents": 125,
      "credits": {"enabled": False, "merchant_name": "TERMINATOR JEPA", "merchant_orange": None, "merchant_moov": None, "video_credits": 10, "music_credits_per_30s": 1, "order_hours": 24},
      "packs": [{"id": "standard", "label": "Standard", "credits": 22, "price_fcfa": 1000, "active": True, "sort": 2}, {"id": "vieux", "label": "Ancien", "credits": 5, "price_fcfa": 300, "active": False, "sort": 9}],
      "to_check": [{"id": "33333333-3333-4333-8333-333333333333", "email": "client@exemple.org", "credits": 22, "amount_fcfa": 1000, "at": "2026-12-20T10:00:00Z"}], "sales_7d_fcfa": 4500}

def handle(route, request):
    url = request.url
    if "/auth/v1/health" in url: return route.fulfill(status=200, json={})
    if "/rpc/is_admin" in url: return route.fulfill(status=200, json=S["admin"])
    if "/rpc/admin_overview" in url: return route.fulfill(status=200, json=OV)
    if "/rpc/credit_overview" in url: return route.fulfill(status=200, json={"enabled": False, "balance": 0})
    if "/rpc/admin_" in url:
        name = url.split("/rpc/")[1]; S["rpcs"].append((name, json.loads(request.post_data)))
        return route.fulfill(status=200, json={"ok": True, "balance": 5})
    if "/rpc/" in url: return route.fulfill(status=200, json=None)
    return route.fulfill(status=200, json=[])

ok = True; errs = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(viewport={"width": 390, "height": 900})
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("dialog", lambda d: d.accept())
        pg.route("**/*supabase.co/**", handle)
        pg.add_init_script("localStorage.setItem('terminator.session', JSON.stringify({access_token:'t',refresh_token:'r',expires_at:9999999999,email:'moi@exemple.org',uid:'u'}))")

        S["admin"] = False
        pg.goto(f"{BASE}#/gestion"); pg.wait_for_timeout(1500)
        txt = pg.inner_text("main")
        if "accès réservé" not in txt.lower() or "budget" in txt.lower() or pg.locator("button", has_text="Enregistrer").count() != 0: ok = False; print("NON-ADMIN: PAGE OUVERTE", txt[:200])
        pg.goto(f"{BASE}#/credits"); pg.wait_for_timeout(1000)
        if pg.locator("a", has_text="Gestion payante").count() != 0: ok = False; print("LIEN ADMIN VISIBLE POUR UN NON-ADMIN")

        S["admin"] = True
        pg.goto(f"{BASE}#/accueil"); pg.goto(f"{BASE}#/credits"); pg.wait_for_timeout(1200)
        if pg.locator("a", has_text="Gestion payante").count() != 1: ok = False; print("LIEN ADMIN ABSENT", pg.inner_text("main")[:300])
        pg.goto(f"{BASE}#/gestion"); pg.wait_for_timeout(1500)
        txt = pg.inner_text("main")
        for needle in ["Génération rapide (payante)", "1.25 $", "Crédits et MAYA-PAY", "4500 FCFA", "Standard — 22 crédits", "Ancien — 5 crédits", "(masqué)", "client@exemple.org — 22 crédits", "Offrir ou retirer"]:
            if needle.lower() not in txt.lower(): ok = False; print("MANQUE:", needle)

        pg.locator("label", has_text="Crédits et paiement MAYA-PAY activés").locator("input").check()
        pg.locator("button", has_text="Enregistrer").nth(1).click(); pg.wait_for_timeout(400)
        if "numéro Orange ou Moov" not in pg.inner_text("main") or S["rpcs"]: ok = False; print("ACTIVATION SANS NUMÉRO ACCEPTÉE", S["rpcs"])
        pg.locator("label.fld", has_text="Ton numéro Orange Money").locator("input").fill("+223 70 00 00 00")
        pg.locator("button", has_text="Enregistrer").nth(1).click(); pg.wait_for_timeout(500)
        if not S["rpcs"] or S["rpcs"][-1][0] != "admin_set_credits": ok = False; print("CRÉDITS NON ENVOYÉS", S["rpcs"])
        else:
            pt = S["rpcs"][-1][1]["p_patch"]
            if pt["enabled"] is not True or pt["merchant_orange"] != "+223 70 00 00 00" or pt["video_credits"] != 10: ok = False; print("CORRECTIF CRÉDITS", pt)

        S["rpcs"].clear()
        pg.locator("label", has_text="Génération rapide payante activée").locator("input").check()
        pg.locator("select[aria-label='Mode']").select_option("always")
        pg.locator("label.fld", has_text="Budget par jour").locator("input").fill("100")
        pg.locator("button", has_text="Enregistrer").nth(0).click(); pg.wait_for_timeout(500)
        if not S["rpcs"] or S["rpcs"][-1] != ("admin_set_paid", {"p_patch": {"enabled": True, "mode": "always", "daily_budget_cents": 100, "user_daily_video": 2, "user_daily_music": 4}}): ok = False; print("PAYANT NON ENVOYÉ", S["rpcs"])

        S["rpcs"].clear()
        pg.locator("button.packrow", has_text="Ancien").click()
        if pg.locator("label.fld", has_text="Identifiant").locator("input").input_value() != "vieux": ok = False; print("PACK NON PRÉ-REMPLI")
        pg.locator("button", has_text="Enregistrer le pack").click(); pg.wait_for_timeout(400)
        if not S["rpcs"] or S["rpcs"][-1][0] != "admin_pack_save" or S["rpcs"][-1][1]["p_active"] is not False: ok = False; print("PACK", S["rpcs"])

        S["rpcs"].clear()
        pg.locator("button", has_text="Approuver").click(); pg.wait_for_timeout(400)
        if not S["rpcs"] or S["rpcs"][-1] != ("admin_order_approve", {"p_order": "33333333-3333-4333-8333-333333333333"}): ok = False; print("APPROBATION", S["rpcs"])

        S["rpcs"].clear()
        pg.locator("label.fld", has_text="E-mail du compte").locator("input").fill("client@exemple.org")
        pg.locator("label.fld", has_text="Montant").locator("input").fill("10")
        pg.locator("button", has_text="Valider").click(); pg.wait_for_timeout(400)
        if not S["rpcs"] or S["rpcs"][-1][0] != "admin_grant_by_email" or "Nouveau solde : 5" not in pg.inner_text("main"): ok = False; print("OFFRE", S["rpcs"])
        txt = pg.inner_text("main")
        for bad in ["forbidden", "undefined", "[object", "admin_set"]:
            if bad in txt: ok = False; print("TEXTE TECHNIQUE VISIBLE:", bad)
        b.close()
finally:
    srv.terminate()
if errs: ok = False; print("ERREURS JS:", errs)
print("OK" if ok else "ÉCHEC"); sys.exit(0 if ok else 1)
