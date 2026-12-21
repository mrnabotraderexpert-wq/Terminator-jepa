import json, re, struct, subprocess, sys, time, zlib
from playwright.sync_api import sync_playwright

PORT = 8772
BASE = f"http://localhost:{PORT}/index.html"
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--directory", "ui"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
JOB = "23463732-240f-4402-bb4e-1a10acaa861e"
def _chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
PNG = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", struct.pack(">IIBBBBB", 8, 8, 8, 2, 0, 0, 0)) + _chunk(b"IDAT", zlib.compress((b"\x00" + b"\x20\x80\xe0" * 8) * 8)) + _chunk(b"IEND", b"")
st = {"enq": [], "info": [], "available": True, "uploads": [], "deletes": [], "fail_at": None, "dialogs": []}

def handle(route, request):
    url = request.url
    if "/auth/v1/health" in url: return route.fulfill(status=200, json={})
    if "/rpc/ai_studio_info" in url:
        b = json.loads(request.post_data); st["info"].append(b)
        if not st["available"]: return route.fulfill(status=200, json={"available": False, "reason": "price_not_set"})
        return route.fulfill(status=200, json={"available": True, "name": "T-Jepa Image (référence)", "credits": 8} if b.get("p_with_image") else {"available": True, "name": "T-Jepa Image", "credits": 3})
    if "/storage/v1/object/creations/" in url and request.method == "POST":
        st["uploads"].append(url.split("/object/creations/")[1]); return route.fulfill(status=200, json={"Key": "x"})
    if "/storage/v1/object/creations" in url and request.method == "DELETE":
        st["deletes"].append(json.loads(request.post_data)); return route.fulfill(status=200, json=[])
    if "/rpc/credit_overview" in url: return route.fulfill(status=200, json={"enabled": False, "balance": 0})
    if "/rpc/gen_enqueue" in url:
        st["enq"].append(json.loads(request.post_data))
        if st["fail_at"] is not None and len(st["enq"]) == st["fail_at"]:
            return route.fulfill(status=400, json={"message": "insufficient_credits", "code": "P0001"})
        return route.fulfill(status=200, json={"id": JOB, "position": 1, "paid": True, "credits_charged": 3, "balance": 17})
    if "/rpc/gen_poll" in url: return route.fulfill(status=200, json={"id": JOB, "status": "queued", "backend": "paid", "attempts": 1, "progress": 0})
    if "/functions/v1/gen-paid" in url: return route.fulfill(status=200, json={"ok": True})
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
        pg.add_init_script("try{localStorage.setItem('terminator.session', JSON.stringify({access_token:'t',refresh_token:'r',expires_at:9999999999,email:'moi@exemple.org',uid:'11111111-1111-4111-8111-111111111111'}))}catch(e){}")
        pg.goto(f"{BASE}#/image"); pg.wait_for_timeout(1500)
        txt = pg.inner_text("main")
        check("T-Jepa Image" in txt and "3 crédits" in txt, f"nom/prix absents: {txt[:200]}")
        check(pg.locator("select[aria-label='Style de l’image']").is_visible(), "style absent")
        check(pg.locator("select[aria-label='Format de l’image'] option").count() == 3, "3 formats attendus")
        check(not pg.locator("input[type=number]").is_visible(), "la durée ne doit pas s'afficher pour une image")
        check(any(i.get("p_kind") == "image" and i.get("p_seconds") is None for i in st["info"]), f"info image {st['info']}")
        pg.locator("textarea").first.fill("un lion au coucher du soleil")
        pg.select_option("select[aria-label='Style de l’image']", "photo")
        pg.select_option("select[aria-label='Format de l’image']", "9:16")
        pg.locator("button", has_text="Demander l’image").click(); pg.wait_for_timeout(1000)
        check(len(st["enq"]) == 1, "demande non envoyée")
        if st["enq"]:
            e = st["enq"][0]
            check(e["p_kind"] == "image" and e["p_params"] == {"aspect_ratio": "9:16"}, f"paramètres {e['p_params']}")
            check(e["p_prompt"].startswith("un lion au coucher du soleil, photographie réaliste"), f"prompt {e['p_prompt']}")
        # image de référence : bouton +, aperçu, prix, remplacer/supprimer, paramètres
        check(pg.locator("button", has_text="+ Image de référence").is_visible(), "bouton + référence absent")
        check(pg.locator(".refthumb").is_hidden(), "aperçu visible sans image")
        pg.set_input_files("input[type=file]", files=[{"name": "a.pdf", "mimeType": "application/pdf", "buffer": b"%PDF"}]); pg.wait_for_timeout(300)
        check("Format non pris en charge" in pg.inner_text("main") and not st["uploads"], "PDF non refusé")
        pg.set_input_files("input[type=file]", files=[{"name": "a.png", "mimeType": "image/png", "buffer": PNG}]); pg.wait_for_timeout(1200)
        check(len(st["uploads"]) == 1 and re.fullmatch(r"11111111-1111-4111-8111-111111111111/ref/[0-9a-f-]{36}\.jpg", st["uploads"][0]) is not None, f"envoi {st['uploads']}")
        check(pg.locator(".refthumb").is_visible(), "aperçu absent")
        check("T-Jepa Image (référence)" in pg.inner_text("main") and "8 crédits" in pg.inner_text("main"), "prix référence absent")
        check(pg.locator("button", has_text="Remplacer").is_visible() and pg.locator("button", has_text="Supprimer").is_visible(), "Remplacer/Supprimer absents")
        pg.locator("button", has_text="Supprimer").click(); pg.wait_for_timeout(600)
        check(len(st["deletes"]) == 1 and pg.locator(".refthumb").is_hidden() and "3 crédits" in pg.inner_text("main"), "suppression/retour au prix texte")
        pg.set_input_files("input[type=file]", files=[{"name": "a.png", "mimeType": "image/png", "buffer": PNG}]); pg.wait_for_timeout(1200)
        pg.locator("textarea").first.fill("transforme cette photo en aquarelle")
        pg.locator("button", has_text="Demander l’image").click(); pg.wait_for_timeout(1000)
        check(len(st["enq"]) == 2, "2e demande non envoyée")
        if len(st["enq"]) == 2:
            prm = st["enq"][1]["p_params"]
            check(prm.get("image_path") == st["uploads"][1] and prm.get("aspect_ratio") == "9:16" and "seconds" not in prm, f"paramètres {prm}")
        check(pg.locator(".refthumb").is_hidden(), "référence non réinitialisée après envoi")
        # variantes : confirmation du coût total, une tâche par image, échec partiel annoncé
        def on_dialog(d):
            st["dialogs"].append(d.message); d.accept() if st["accept"] else d.dismiss()
        st["accept"] = False; pg.on("dialog", on_dialog)
        n0 = len(st["enq"])
        pg.locator("textarea").first.fill("un chat noir sur un toit")
        pg.select_option("select[aria-label='Nombre d’images']", "3")
        pg.locator("button", has_text="Demander l’image").click(); pg.wait_for_timeout(600)
        check(len(st["dialogs"]) == 1 and "3 images" in st["dialogs"][0] and "9 crédits" in st["dialogs"][0], f"confirmation {st['dialogs']}")
        check(len(st["enq"]) == n0, "demande envoyée malgré le refus")
        check("un chat noir" in pg.locator("textarea").first.input_value(), "texte effacé après refus")
        st["accept"] = True; st["fail_at"] = n0 + 3
        pg.locator("button", has_text="Demander l’image").click(); pg.wait_for_timeout(1500)
        check(len(st["enq"]) == n0 + 3, f"3 demandes attendues, {len(st['enq']) - n0}")
        check("2 images sur 3 lancées" in pg.inner_text("main"), f"échec partiel non annoncé: {pg.inner_text('main')[-300:]}")
        st["fail_at"] = None
        pg.select_option("select[aria-label='Nombre d’images']", "1"); pg.locator("textarea").first.fill("un chien blanc")
        n1 = len(st["enq"]); pg.locator("button", has_text="Demander l’image").click(); pg.wait_for_timeout(800)
        check(len(st["enq"]) == n1 + 1 and len(st["dialogs"]) == 2, "1 image : pas de confirmation attendue")
        # prix non configuré : bouton bloqué
        st["available"] = False
        pg.goto("about:blank"); pg.goto(f"{BASE}#/image"); pg.wait_for_timeout(1500)
        check("pas disponible" in pg.inner_text("main"), "message d'indisponibilité absent")
        check(pg.locator("button", has_text="Demander l’image").is_disabled(), "bouton non désactivé sans prix")
        b.close()
except Exception as e:
    ok = False; print("EXCEPTION:", e)
finally:
    srv.terminate()
check(not errs, f"erreurs page: {errs}")
print("OK" if ok else "ÉCHEC"); sys.exit(0 if ok else 1)
