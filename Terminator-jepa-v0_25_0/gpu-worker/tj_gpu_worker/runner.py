import os
import threading
import time

from . import policy
from .client import Unauthorized, WorkerError
from .errors import Cancelled, JobError, Transient, Unsupported, classify

MIME = {"mp4": "video/mp4", "webm": "video/webm", "mp3": "audio/mpeg", "wav": "audio/wav", "ogg": "audio/ogg"}
RESERVE = {"video": 2700, "music": 600}


class Context:

    def __init__(self):
        self.progress_value = 0
        self.cancelled = threading.Event()
        self.lost = threading.Event()

    def progress(self, pct):
        self.progress_value = max(self.progress_value, min(int(pct), 98))

    def check(self):
        if self.cancelled.is_set() or self.lost.is_set():
            raise Cancelled()


class Heartbeat(threading.Thread):
    def __init__(self, client, job_id, ctx, interval, log):
        super().__init__(daemon=True)
        self.client, self.job_id, self.ctx, self.interval, self.log = client, job_id, ctx, interval, log
        self.stop_event = threading.Event()
        self.sent = 0

    def run(self):
        while not self.stop_event.wait(self.interval):
            try:
                r = self.client.heartbeat(self.job_id, self.ctx.progress_value)
                self.sent += 1
                if r.get("cancel"):
                    self.ctx.cancelled.set()
                elif not r.get("ok"):
                    self.ctx.lost.set()
            except Unauthorized:
                self.ctx.lost.set()
            except Exception as e:
                self.log(f"heartbeat ignoré : {type(e).__name__}")

    def stop(self):
        self.stop_event.set()
        self.join(timeout=5)


def _fail(client, job_id, code, retry_after, log):
    try:
        client.fail(job_id, code, retry_after)
    except Exception as e:
        log(f"échec non signalé ({type(e).__name__}) : le bail expirera et la demande sera remise en file")


def process_job(client, generators, job, workdir, hb_interval=60, log=print):
    job_id, kind = job["id"], job["kind"]
    gen = generators.get(kind)
    if gen is None:
        _fail(client, job_id, Unsupported.code, 0, log)
        return "failed"
    try:
        prompt = policy.check_prompt(job.get("prompt"))
    except JobError as e:
        _fail(client, job_id, e.code, 0, log)
        return "failed"
    ctx = Context()
    hb = Heartbeat(client, job_id, ctx, hb_interval, log)
    hb.start()
    result = None
    try:
        result = gen.generate({**job, "prompt": prompt}, ctx, workdir)
        ctx.check()
        ctx.progress(97)
        status = _deliver(client, job_id, result, ctx, log)
    except Cancelled:
        log(f"demande {job_id} annulée ou réattribuée : rien n'est envoyé")
        status = "lost" if ctx.lost.is_set() else "cancelled"
    except WorkerError as e:
        if e.code in ("job_not_running", "complete_refused"):
            log(f"demande {job_id} déjà conclue ou réattribuée ({e.code})")
            status = "lost"
        else:
            log(f"échec {job_id} : réponse serveur {e.code}")
            _fail(client, job_id, "transient", 0, log)
            status = "failed"
    except Exception as e:
        code, retry = classify(e)
        log(f"échec {job_id} : {type(e).__name__} → {code}")
        _fail(client, job_id, code, retry, log)
        status = "failed"
    finally:
        hb.stop()
        if result and os.path.exists(result.path):
            try:
                os.remove(result.path)
            except OSError:
                pass
    return status


def _deliver(client, job_id, result, ctx, log):
    for attempt in (1, 2):
        up = client.upload_url(job_id, result.ext)
        client.upload_file(up["url"], result.path, MIME[result.ext])
        try:
            client.complete(job_id, result.ext, result.model)
            return "done"
        except WorkerError as e:
            if e.code == "upload_missing" and attempt == 1:
                log("fichier non vu côté serveur : nouvel envoi")
                continue
            if e.code in ("complete_refused", "job_not_running"):
                log(f"demande {job_id} déjà conclue ou réattribuée ({e.code})")
                return "lost"
            raise Transient(e.code)
    raise Transient("upload_missing")


def run_loop(client, generators, *, kinds, workdir, max_runtime=41000, idle_exit=1800, poll_interval=20,
             hb_interval=60, clock=time.monotonic, sleep=time.sleep, log=print):
    try:
        client.ping()
    except Unauthorized:
        log("jeton refusé ou révoqué")
        return "unauthorized"
    start = last_job = clock()
    while True:
        now = clock()
        remaining = max_runtime - (now - start)
        can = [k for k in kinds if k in generators and remaining >= RESERVE.get(k, 600)]
        if not can:
            log("durée de session presque épuisée : arrêt propre")
            return "max_runtime"
        try:
            job = client.claim(can)
        except Unauthorized:
            return "unauthorized"
        except Exception as e:
            log(f"réservation impossible ({type(e).__name__}) : nouvel essai")
            job = None
        if job:
            log(f"demande {job['id']} ({job['kind']}) tentative {job.get('attempt')}/{job.get('max_attempts')}")
            process_job(client, generators, job, workdir, hb_interval, log)
            last_job = clock()
            continue
        if clock() - last_job >= idle_exit:
            log("aucune demande : arrêt pour économiser le quota GPU gratuit")
            return "idle"
        sleep(poll_interval)
