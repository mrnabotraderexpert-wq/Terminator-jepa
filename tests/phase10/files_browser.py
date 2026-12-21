import json, struct, subprocess, sys, time, zlib
from playwright.sync_api import sync_playwright

PORT = 8773
BASE = f"http://localhost:{PORT}/index.html"
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--directory", "ui"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
def _chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
PNG = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", struct.pack(">IIBBBBB", 8, 8, 8, 2, 0, 0, 0)) + _chunk(b"IDAT", zlib.compress((b"\x00" + b"\x20\x80\xe0" * 8) * 8)) + _chunk(b"IEND", b"")
ROWS = [
    {"id": "aaaaaaaa-1111-4111-8111-111111111111", "kind": "image", "prompt": "un lion au coucher du soleil", "title": None, "storage_path": "u/a.png", "created_at": "2026-12-21T10:00:00Z"},
    {"id": "bbbbbbbb-2222-4222-8222-222222222222", "kind": "music", "prompt": "afrobeat joyeux", "title": "Ma chanson", "storage_path": "u/b.mp3", "created_at": "2026-12-21T09:00:00Z"},
]
st = {"patch": [], "patch_empty": False, "deletes": []}

def handle(route, request):
    url = request.url
    if "/auth/v1/health" in url: return route.fulfill(status=200, json={})
    if "/storage/v1/object/sign/creations/" in url: return route.fulfill(status=200, json={"signedURL": "/object/sign/creations/x?token=t"})
    if "/storage/v1/object/sign/creations/" not in url and "/storage/v1/object/sign/" in url and request.method == "GET":
        return route.fulfill(status=200, body=PNG, headers={"content-type": "image/png", "access-control-allow-origin": "*"})
    if "/storage/v1/object/creations" in url and request.method == "DELETE":
        st["deletes"].append(json.loads(request.post_data)); return route.fulfill(status=200, json=[])
    if "/rest/v1/generations" in url and request.method == "PATCH":
        st["patch"].append((url, json.loads(request.post_data)))
        return route.fulfill(status=200, json=[] if st["patch_empty"] else [{"id": "x"}])
    if "/rest/v1/generations" in url and request.method == "DELETE": return route.fulfill(status=200, json=[])
    if "/rest/v1/generations" in url: return route.fulfill(status=200, json=ROWS)
    if "/rpc/" in url: return route.fulfill(status=200, json=None)
    return route.fulfill(status=200, json=[])

ok = True; errs = []
def check(c, m):
    global ok
    if not c: ok = False; print("ÉCHEC:", m)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 390, "height": 800}, accept_downloads=True); pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/*supabase.co/**", handle)
        pg.add_init_script("try{localStorage.setItem('terminator.session', JSON.stringify({access_token:'t',refresh_token:'r',expires_at:9999999999,email:'moi@exemple.org',uid:'11111111-1111-4111-8111-111111111111'}))}catch(e){}")
        pg.goto(f"{BASE}#/fichiers"); pg.wait_for_timeout(1500)
        txt = pg.inner_text("main")
        check("un lion au coucher du soleil" in txt, f"titre par défaut absent: {txt[:200]}")
        check("Ma chanson" in txt, "titre choisi absent")
        # filtre
        pg.locator("button.chip", has_text="Musiques").click(); pg.wait_for_timeout(600)
        t2 = pg.inner_text("main"); check("Ma chanson" in t2 and "un lion" not in t2, f"filtre musiques: {t2[:200]}")
        pg.locator("button.chip", has_text="Tout").click(); pg.wait_for_timeout(600)
        # téléchargement (image)
        with pg.expect_download() as d:
            pg.locator("button.abtn", has_text="Télécharger").first.click()
        name = d.value.suggested_filename
        check(name == "un-lion-au-coucher-du-soleil-aaaaaa.png", f"nom de fichier: {name}")
        # renommer
        pg.once("dialog", lambda dlg: dlg.accept("Lion royal"))
        pg.locator("button", has_text="Renommer").first.click(); pg.wait_for_timeout(600)
        check(len(st["patch"]) == 1 and st["patch"][0][1] == {"title": "Lion royal"} and "id=eq.aaaaaaaa" in st["patch"][0][0], f"patch: {st['patch']}")
        check("Lion royal" in pg.inner_text("main"), "nouveau nom non affiché")
        # nom vide : rien envoyé
        pg.once("dialog", lambda dlg: dlg.accept("   "))
        pg.locator("button", has_text="Renommer").first.click(); pg.wait_for_timeout(400)
        check(len(st["patch"]) == 1 and "vide" in pg.inner_text("main"), "nom vide doit être refusé sans appel")
        # renommage refusé par le serveur
        st["patch_empty"] = True
        pg.once("dialog", lambda dlg: dlg.accept("Autre"))
        pg.locator("button", has_text="Renommer").first.click(); pg.wait_for_timeout(600)
        check("refusé" in pg.inner_text("main") and "Autre" not in pg.locator("b").first.inner_text(), "refus serveur non signalé")
        # suppression : refus puis acceptation
        pg.once("dialog", lambda dlg: dlg.dismiss())
        pg.locator("button", has_text="Supprimer").first.click(); pg.wait_for_timeout(400)
        check(not st["deletes"], "suppression sans confirmation")
        pg.once("dialog", lambda dlg: dlg.accept())
        pg.locator("button", has_text="Supprimer").first.click(); pg.wait_for_timeout(600)
        check(st["deletes"] == [{"prefixes": ["u/a.png"]}], f"suppression: {st['deletes']}")
        b.close()
finally:
    srv.terminate()
check(not errs, f"erreurs JS: {errs}")
print("OK" if ok else "ÉCHEC"); sys.exit(0 if ok else 1)
