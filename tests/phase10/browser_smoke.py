"""Test réel dans Chromium (facultatif). Usage : python3 -m http.server 8765 --directory ui &  puis  python3 tests/phase10/browser_smoke.py"""
from playwright.sync_api import sync_playwright
BASE = "http://localhost:8765/index.html"; ok = True
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 390, "height": 800}); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(BASE); pg.wait_for_timeout(1500)
    ok &= pg.locator(".tile").count() == 9
    for r in ("studio", "plus", "tableau", "fichiers", "agents", "image", "chat", "montage"):
        pg.goto(f"{BASE}#/{r}"); pg.wait_for_timeout(400); ok &= pg.locator("h1").count() == 1
    print("OK" if ok and not errs else f"ÉCHEC {errs}"); b.close()
