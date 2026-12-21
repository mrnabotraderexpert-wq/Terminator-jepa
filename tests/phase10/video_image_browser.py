import json, re, struct, subprocess, sys, time, zlib
from playwright.sync_api import sync_playwright

PORT = 8771
BASE = f"http://localhost:{PORT}/index.html"
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--directory", "ui"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
JOB = "23463732-240f-4402-bb4e-1a10acaa861e"
def _chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
PNG = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", struct.pack(">IIBBBBB", 8, 8, 8, 2, 0, 0, 0)) + _chunk(b"IDAT", zlib.compress((b"\x00" + b"\x20\x80\xe0" * 8) * 8)) + _chunk(b"IEND", b"")
st = {"uploads": [], "deletes": [], "enq": [], "info": []}

def handle(route, request):
    url = request.url
    if "/auth/v1/health" in url: return route.fulfill(status=200, json={})
    if "/rpc/ai_studio_info" in url:
        b = json.loads(request.post_data); st["info"].append(b)
        return route.fulfill(status=200, json={"available": True, "name": "T-Jepa Vidéo (image)" if b.get("p_with_image") else "T-Jepa Vidéo", "credits": 10})
    if "/rpc/credit_overview" in url: return route.fulfill(status=200, json={"enabled": False, "balance": 0})
    if "/rpc/gen_enqueue" in url:
        st["enq"].append(json.loads(request.post_data))
        return route.fulfill(status=200, json={"id": JOB, "position": 1, "paid": True, "credits_charged": 0, "balance": None})
    if "/rpc/gen_poll" in url: return route.fulfill(status=200, json={"id": JOB, "status": "queued", "backend": "paid", "attempts": 1, "progress": 0})
    if "/functions/v1/gen-paid" in url: return route.fulfill(status=200, json={"ok": True})
    if "/storage/v1/object/creations/" in url and request.method == "POST":
        st["uploads"].append((url.split("/object/creations/")[1], request.headers.get("content-type"))); return route.fulfill(status=200, json={"Key": "x"})
    if "/storage/v1/object/creations" in url and request.method == "DELETE":
        st["deletes"].append(json.loads(request.post_data)); return route.fulfill(status=200, json=[])
    if "/rpc/" in url: return route.fulfill(status=200, json=None)
    return route.fulfill(status=200, json=[])

ok = True; errs = []
def check(c, m):
    global ok
    if not c: ok = False; print("ÉCHEC:", m)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(viewport={"width": 390, "height": 800})
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("**/*supabase.co/**", handle)
        pg.add_init_script("localStorage.setItem('terminator.session', JSON.stringify({access_token:'t',refresh_token:'r',expires_at:9999999999,email:'moi@exemple.org',uid:'11111111-1111-4111-8111-111111111111'}))")
        pg.goto(f"{BASE}#/video"); pg.wait_for_timeout(1500)
        check(pg.locator("button", has_text="+ Image de départ").is_visible(), "bouton + absent")
        check(pg.locator(".refthumb").is_hidden(), "aperçu visible sans image")
        check("T-Jepa Vidéo" in pg.inner_text("main") and "(image)" not in pg.inner_text("main"), "modèle texte attendu sans image")
        opts = pg.locator("select[aria-label='Format de la vidéo'] option")
        check(opts.count() == 4 and opts.nth(3).is_hidden(), "option « comme l'image » devrait être masquée sans image")

        pg.set_input_files("input[type=file]", files=[{"name": "a.pdf", "mimeType": "application/pdf", "buffer": b"%PDF"}]); pg.wait_for_timeout(300)
        check("Format non pris en charge" in pg.inner_text("main"), "PDF non refusé")
        check(not st["uploads"], "un PDF a été envoyé")

        pg.set_input_files("input[type=file]", files=[{"name": "a.png", "mimeType": "image/png", "buffer": PNG}]); pg.wait_for_timeout(1200)
        check(len(st["uploads"]) == 1, f"envoi attendu: {st['uploads']}")
        if st["uploads"]:
            path, ct = st["uploads"][0]
            check(re.fullmatch(r"11111111-1111-4111-8111-111111111111/ref/[0-9a-f-]{36}\.jpg", path) is not None, f"chemin inattendu {path}")
            check(ct == "image/jpeg", f"type {ct}")
        check(pg.locator(".refthumb").is_visible(), "aperçu absent")
        check(pg.locator("select[aria-label='Format de la vidéo']").input_value() == "auto", "format auto non sélectionné")
        check(pg.locator("button", has_text="Remplacer").is_visible() and pg.locator("button", has_text="Supprimer").is_visible(), "Remplacer/Supprimer absents")
        check("T-Jepa Vidéo (image)" in pg.inner_text("main"), "modèle image non affiché")
        check(any(i.get("p_with_image") for i in st["info"]), "prix avec image non demandé")

        pg.locator("button", has_text="Supprimer").click(); pg.wait_for_timeout(600)
        check(len(st["deletes"]) == 1, "fichier non supprimé")
        check(pg.locator(".refthumb").is_hidden() and pg.locator("select[aria-label='Format de la vidéo']").input_value() == "16:9", "retour à l'état sans image")

        pg.set_input_files("input[type=file]", files=[{"name": "a.png", "mimeType": "image/png", "buffer": PNG}]); pg.wait_for_timeout(1200)
        pg.locator("textarea").first.fill("un chameau qui marche dans le désert")
        pg.locator("button", has_text="Demander la vidéo").click(); pg.wait_for_timeout(1200)
        check(len(st["enq"]) == 1, "demande non envoyée")
        if st["enq"]:
            prm = st["enq"][0]["p_params"]
            check(prm.get("image_path") == st["uploads"][1][0] and prm.get("aspect_ratio") == "auto" and prm.get("seconds"), f"paramètres {prm}")
        check(pg.locator(".refthumb").is_hidden(), "image non réinitialisée après envoi")
        check(len(st["deletes"]) == 1, "l'image envoyée ne doit pas être supprimée après la demande")
        b.close()
except Exception as e:
    ok = False; print("EXCEPTION:", e)
finally:
    srv.terminate()
if errs: ok = False; print("ERREURS JS:", errs)
print("OK" if ok else "ÉCHEC"); sys.exit(0 if ok else 1)
