import json
import os
import tempfile
import threading
import time
import unittest
import urllib.error
from http.server import BaseHTTPRequestHandler, HTTPServer

from tj_gpu_worker import policy
from tj_gpu_worker.client import Client, Unauthorized, WorkerError
from tj_gpu_worker.errors import Cancelled, InvalidPrompt, ProviderQuota, Transient, classify
from tj_gpu_worker.generators import Result
from tj_gpu_worker.runner import MIME, process_job, run_loop

TOKEN = "tjw_" + "a" * 64
JOB = {"id": "23463732-240f-4402-bb4e-1a10acaa861e", "user_id": "u", "kind": "video", "prompt": "un chameau dans le désert", "params": {}, "attempt": 1, "max_attempts": 3}


class FakeClient:

    def __init__(self, jobs=(), cancel_after=None, complete_errors=(), unauthorized=False):
        self.jobs, self.calls, self.cancel_after = list(jobs), [], cancel_after
        self.complete_errors, self.unauthorized, self.hb = list(complete_errors), unauthorized, 0
        self.uploaded = []

    def ping(self):
        if self.unauthorized:
            raise Unauthorized(401, "unauthorized")
        self.calls.append("ping")
        return {"ok": True}

    def claim(self, kinds):
        self.calls.append(("claim", tuple(kinds)))
        return self.jobs.pop(0) if self.jobs else None

    def heartbeat(self, job_id, progress):
        self.hb += 1
        self.calls.append(("heartbeat", progress))
        return {"ok": True, "cancel": self.cancel_after is not None and self.hb >= self.cancel_after}

    def upload_url(self, job_id, ext):
        self.calls.append(("upload_url", ext))
        return {"url": "http://storage/x", "path": f"u/{job_id}.{ext}"}

    def upload_file(self, url, path, mime):
        with open(path, "rb") as f:
            self.uploaded.append((url, mime, f.read()))
        self.calls.append(("upload", mime))

    def complete(self, job_id, ext, model):
        self.calls.append(("complete", ext, model))
        if self.complete_errors:
            raise self.complete_errors.pop(0)
        return {"ok": True}

    def fail(self, job_id, code, retry_after=0):
        self.calls.append(("fail", code, retry_after))
        return {"ok": True}


class FakeGen:
    def __init__(self, ext="mp4", error=None, wait=0, steps=1):
        self.ext, self.error, self.wait, self.steps, self.seen = ext, error, wait, steps, []

    def generate(self, job, ctx, workdir):
        self.seen.append(job["prompt"])
        for i in range(self.steps):
            ctx.check()
            ctx.progress(10 + i)
            time.sleep(self.wait)
        if self.error:
            raise self.error
        path = os.path.join(workdir, "out." + self.ext)
        with open(path, "wb") as f:
            f.write(b"DATA")
        return Result(path, self.ext, "fake-model")


def names(c):
    return [x if isinstance(x, str) else x[0] for x in c.calls]


class ProcessJob(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.log = []

    def run_job(self, client, gen, job=JOB, hb=0.05):
        return process_job(client, {"video": gen, "music": FakeGen("wav")}, job, self.tmp.name, hb_interval=hb, log=self.log.append)

    def test_succes_envoie_et_conclut(self):
        c = FakeClient()
        self.assertEqual(self.run_job(c, FakeGen()), "done")
        self.assertEqual(names(c), ["upload_url", "upload", "complete"])
        self.assertEqual(c.uploaded[0][1:], ("video/mp4", b"DATA"))
        self.assertEqual(os.listdir(self.tmp.name), [])

    def test_heartbeat_envoye_pendant_une_generation_longue(self):
        c = FakeClient()
        self.run_job(c, FakeGen(wait=0.06, steps=5))
        self.assertGreaterEqual(c.hb, 2)

    def test_annulation_par_l_utilisateur_n_envoie_rien(self):
        c = FakeClient(cancel_after=1)
        self.assertEqual(self.run_job(c, FakeGen(wait=0.06, steps=20)), "cancelled")
        self.assertNotIn("complete", names(c))
        self.assertNotIn("fail", names(c))
        self.assertNotIn("upload", names(c))

    def test_quota_fournisseur_remet_en_file_avec_delai(self):
        c = FakeClient()
        self.assertEqual(self.run_job(c, FakeGen(error=ProviderQuota(retry_after=7200))), "failed")
        self.assertIn(("fail", "provider_quota", 7200), c.calls)

    def test_erreur_reseau_est_transitoire_et_memoire_pleine_definitive(self):
        c = FakeClient()
        self.run_job(c, FakeGen(error=ConnectionError("réseau")))
        self.assertIn(("fail", "transient", 0), c.calls)
        c2 = FakeClient()
        self.run_job(c2, FakeGen(error=type("OutOfMemoryError", (RuntimeError,), {})("CUDA out of memory")))
        self.assertIn(("fail", "model_error", 0), c2.calls)

    def test_prompt_interdit_refuse_avant_generation(self):
        c, g = FakeClient(), FakeGen()
        job = {**JOB, "prompt": "naked child on a beach"}
        self.assertEqual(self.run_job(c, g, job), "failed")
        self.assertEqual(g.seen, [])
        self.assertIn(("fail", "invalid_prompt", 0), c.calls)

    def test_type_non_gere(self):
        c = FakeClient()
        self.assertEqual(process_job(c, {}, JOB, self.tmp.name, log=self.log.append), "failed")
        self.assertIn(("fail", "unsupported", 0), c.calls)

    def test_fichier_non_vu_cote_serveur_un_seul_nouvel_envoi(self):
        c = FakeClient(complete_errors=[WorkerError(409, "upload_missing")])
        self.assertEqual(self.run_job(c, FakeGen()), "done")
        self.assertEqual(names(c).count("upload"), 2)
        c2 = FakeClient(complete_errors=[WorkerError(409, "upload_missing")] * 2)
        self.assertEqual(self.run_job(c2, FakeGen()), "failed")
        self.assertIn(("fail", "transient", 0), c2.calls)

    def test_demande_reattribuee_pas_d_echec_signale(self):
        c = FakeClient(complete_errors=[WorkerError(409, "complete_refused")])
        self.assertEqual(self.run_job(c, FakeGen()), "lost")
        self.assertNotIn("fail", names(c))

    def test_mime_de_chaque_extension(self):
        self.assertEqual(MIME["wav"], "audio/wav")
        self.assertEqual(set(MIME), {"mp4", "webm", "mp3", "wav", "ogg"})


class Loop(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.t = [0.0]
        self.clock = lambda: self.t[0]

    def sleep(self, s):
        self.t[0] += s

    def loop(self, c, **kw):
        args = dict(kinds=["video", "music"], workdir=self.tmp.name, max_runtime=10000, idle_exit=100, poll_interval=20,
                    hb_interval=60, clock=self.clock, sleep=self.sleep, log=lambda m: None)
        args.update(kw)
        return run_loop(c, {"video": FakeGen(), "music": FakeGen("wav")}, **args)

    def test_arret_apres_inactivite_pour_economiser_le_quota(self):
        c = FakeClient()
        self.assertEqual(self.loop(c), "idle")
        self.assertGreaterEqual(names(c).count("claim"), 5)

    def test_traite_les_demandes_puis_s_arrete(self):
        jobs = [dict(JOB), dict(JOB, id="11111111-1111-1111-1111-111111111111", kind="music")]
        c = FakeClient(jobs)
        self.assertEqual(self.loop(c), "idle")
        self.assertEqual(names(c).count("complete"), 2)

    def test_jeton_refuse(self):
        self.assertEqual(self.loop(FakeClient(unauthorized=True)), "unauthorized")

    def test_ne_demarre_pas_une_video_si_la_session_va_finir(self):
        c2 = FakeClient([dict(JOB)])
        self.assertEqual(self.loop(c2, max_runtime=700), "idle")
        self.assertEqual(c2.calls[1], ("claim", ("music",)))
        c3 = FakeClient([dict(JOB)])
        self.assertEqual(self.loop(c3, max_runtime=300), "max_runtime")
        self.assertNotIn("complete", names(c3))


class Policy(unittest.TestCase):
    def test_refus_et_acceptation(self):
        for bad in ["nude teenager", "scène sexuelle avec une fillette", "x"]:
            with self.assertRaises(InvalidPrompt):
                policy.check_prompt(bad)
        self.assertEqual(policy.check_prompt("  un chat qui dort au soleil  "), "un chat qui dort au soleil")
        self.assertTrue(policy.check_prompt("a child playing football in a park"))

    def test_classify(self):
        self.assertEqual(classify(ProviderQuota(retry_after=5)), ("provider_quota", 5))
        self.assertEqual(classify(Transient("x")), ("transient", 0))
        self.assertEqual(classify(TimeoutError()), ("transient", 0))
        self.assertEqual(classify(RuntimeError("HTTP 429 rate limit")), ("provider_quota", 3600))
        self.assertEqual(classify(ValueError("autre")), ("model_error", 0))


class Handler(BaseHTTPRequestHandler):
    log = []
    responses = []

    def _send(self, status, body):
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(n) or b"{}")
        Handler.log.append(("POST", self.headers.get("Authorization"), body))
        status, resp = Handler.responses.pop(0) if Handler.responses else (200, {"ok": True})
        self._send(status, resp)

    def do_PUT(self):
        n = int(self.headers.get("Content-Length", 0))
        Handler.log.append(("PUT", self.headers.get("Content-Type"), self.rfile.read(n), self.headers.get("x-upsert")))
        self._send(200, {"Key": "ok"})

    def log_message(self, *a):
        pass


class HttpClient(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), Handler)
        cls.url = f"http://127.0.0.1:{cls.srv.server_port}/"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def setUp(self):
        Handler.log, Handler.responses = [], []
        self.c = Client(self.url, TOKEN, provider="kaggle", timeout=5, retries=2, sleep=lambda s: None)

    def test_jeton_invalide_refuse_localement(self):
        with self.assertRaises(ValueError):
            Client(self.url, "sb_secret_xxx")

    def test_requetes_authentifiees_et_corps(self):
        Handler.responses = [(200, {"job": {"id": "j"}})]
        self.assertEqual(self.c.claim(["video"]), {"id": "j"})
        m, auth, body = Handler.log[0]
        self.assertEqual(auth, f"Bearer {TOKEN}")
        self.assertEqual(body, {"action": "claim", "kinds": ["video"], "provider": "kaggle"})

    def test_aucune_demande(self):
        Handler.responses = [(200, {"job": None})]
        self.assertIsNone(self.c.claim(["music"]))

    def test_401_leve_unauthorized_sans_reessai(self):
        Handler.responses = [(401, {"error": "unauthorized"})]
        with self.assertRaises(Unauthorized):
            self.c.ping()
        self.assertEqual(len(Handler.log), 1)

    def test_erreur_serveur_reessayee_puis_reussie(self):
        Handler.responses = [(500, {"error": "claim_failed"}), (200, {"ok": True, "kinds": ["video"]})]
        self.assertEqual(self.c.ping()["ok"], True)
        self.assertEqual(len(Handler.log), 2)

    def test_erreur_client_non_reessayee_avec_code(self):
        Handler.responses = [(409, {"error": "upload_missing"})]
        with self.assertRaises(WorkerError) as cm:
            self.c.complete("j", "mp4", "m")
        self.assertEqual((cm.exception.status, cm.exception.code), (409, "upload_missing"))
        self.assertEqual(len(Handler.log), 1)

    def test_televersement_put_avec_type_et_upsert(self):
        with tempfile.NamedTemporaryFile(delete=False, suffix=".mp4") as f:
            f.write(b"VIDEO")
        self.addCleanup(os.remove, f.name)
        self.c.upload_file(self.url + "upload", f.name, "video/mp4")
        self.assertEqual(Handler.log[0], ("PUT", "video/mp4", b"VIDEO", "true"))

    def test_reseau_coupe_apres_les_essais(self):
        c = Client("http://127.0.0.1:1/", TOKEN, timeout=1, retries=1, sleep=lambda s: None)
        with self.assertRaises(OSError):
            c.ping()


if __name__ == "__main__":
    unittest.main()
