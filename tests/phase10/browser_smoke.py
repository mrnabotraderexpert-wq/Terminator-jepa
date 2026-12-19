"""Test réel dans Chromium (facultatif). Usage : python3 -m http.server 8765 --directory ui &  puis  python3 tests/phase10/browser_smoke.py"""
import sys
from playwright.sync_api import sync_playwright
BASE = "http://localhost:8765/index.html"
NONBLANK = "(()=>{const c=document.querySelector('canvas.viz');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i])n++;return n})()"
ok = True
def check(label, cond, extra=""):
    global ok; ok = ok and bool(cond); print(("OK  " if cond else "ÉCHEC"), label, extra)
with sync_playwright() as p:
    b = p.chromium.launch(); errs = []
    def page(**ctx):
        c = b.new_context(viewport={"width": 390, "height": 800}, **ctx); pg = c.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type in ("error", "warning") and "willReadFrequently" not in m.text else None)  # ce avertissement vient de la lecture de pixels par le test lui-même
        return c, pg
    c, pg = page(); pg.goto(BASE); pg.wait_for_timeout(1400)
    check("démarrage : cartes affichées, splash retiré", pg.locator(".card").count() == 17 and pg.locator("#splash").count() == 0)
    for hid in ("jepa", "agents"):
        pg.goto(f"{BASE}#/{hid}"); pg.wait_for_timeout(500)
        check(f"{hid} : badge démo visible", "DÉMONSTRATION" in pg.locator(".demo-badge").inner_text())
        check(f"{hid} : canvas dessiné (pixels non vides)", pg.evaluate(NONBLANK) > 200, str(pg.evaluate(NONBLANK)))
    pg.goto(f"{BASE}#/jepa"); pg.wait_for_timeout(300); t0 = pg.locator(".note").first.inner_text(); pg.wait_for_timeout(2600); t1 = pg.locator(".note").first.inner_text()
    check("jepa : l'animation avance toute seule", t0 != t1, f"{t0[:22]} -> {t1[:22]}")
    pg.get_by_role("button", name="Pause", exact=True).click(); a = pg.locator(".note").first.inner_text(); pg.wait_for_timeout(2000)
    check("jepa : Pause arrête l'animation", a == pg.locator(".note").first.inner_text())
    pg.get_by_role("button", name="Étape suivante", exact=True).click(); check("jepa : Étape suivante fonctionne en pause", a != pg.locator(".note").first.inner_text())
    pg.goto(f"{BASE}#/agents"); pg.wait_for_timeout(600)
    for _ in range(14):
        if pg.get_by_role("button", name="Approuver", exact=True).count(): break
        pg.get_by_role("button", name="Étape suivante", exact=True).click(); pg.wait_for_timeout(50)
    check("agents : demande de validation affichée", pg.get_by_role("button", name="Approuver", exact=True).count() > 0)
    if pg.get_by_role("button", name="Approuver", exact=True).count():
        pg.get_by_role("button", name="Approuver", exact=True).first.click(); check("agents : décision marquée comme démo sans action réelle", "aucune action réelle" in pg.locator(".list").inner_text())
    pg.goto(f"{BASE}#/<script>"); check("URL piégée => tableau de bord", pg.locator("h1").inner_text() == "Tableau de bord")
    pg.screenshot(path="/tmp/shot_agents.png"); pg.goto(f"{BASE}#/jepa"); pg.wait_for_timeout(2000); pg.screenshot(path="/tmp/shot_jepa.png"); c.close()
    c2, pg2 = page(reduced_motion="reduce"); pg2.goto(f"{BASE}#/jepa"); pg2.wait_for_timeout(600)
    t0 = pg2.locator(".note").first.inner_text(); pg2.wait_for_timeout(2200)
    check("« reduce » : profil off et AUCUNE animation automatique", pg2.get_attribute("html", "data-motion") == "off" and t0 == pg2.locator(".note").first.inner_text())
    pg2.get_by_role("button", name="Étape suivante", exact=True).click(); check("« reduce » : l'étape manuelle reste possible", t0 != pg2.locator(".note").first.inner_text()); c2.close()
    check("aucune erreur ni violation CSP dans la console", not errs, str(errs[:3])); b.close()
sys.exit(0 if ok else 1)
