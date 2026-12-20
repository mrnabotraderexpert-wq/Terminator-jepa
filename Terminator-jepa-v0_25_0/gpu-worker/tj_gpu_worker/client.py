import json
import time
import urllib.error
import urllib.request


class WorkerError(Exception):
    def __init__(self, status, code):
        super().__init__(f"{status} {code}")
        self.status = status
        self.code = code


class Unauthorized(WorkerError):
    pass


class Client:
    def __init__(self, url, token, provider="kaggle", timeout=60, retries=3, sleep=time.sleep):
        if not str(token).startswith("tjw_"):
            raise ValueError("jeton worker invalide (il doit commencer par tjw_)")
        self.url, self.token, self.provider = url, token, provider
        self.timeout, self.retries, self._sleep = timeout, retries, sleep

    def _request(self, req, parse=True):
        last = None
        for attempt in range(self.retries + 1):
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as r:
                    raw = r.read()
                    return json.loads(raw or b"{}") if parse else raw
            except urllib.error.HTTPError as e:
                try:
                    code = json.loads(e.read() or b"{}").get("error", "http_error")
                except Exception:
                    code = "http_error"
                if e.code == 401:
                    raise Unauthorized(401, code)
                if e.code < 500 and e.code != 429:
                    raise WorkerError(e.code, code)
                last = WorkerError(e.code, code)
            except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
                last = e
            if attempt < self.retries:
                self._sleep(min(2 ** attempt * 2, 20))
        raise last

    def _post(self, action, **body):
        body.update(action=action, provider=self.provider)
        req = urllib.request.Request(
            self.url, data=json.dumps(body).encode(), method="POST",
            headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"})
        return self._request(req)

    def ping(self):
        return self._post("ping")

    def claim(self, kinds):
        return self._post("claim", kinds=list(kinds)).get("job")

    def heartbeat(self, job_id, progress):
        return self._post("heartbeat", job_id=job_id, progress=progress)

    def upload_url(self, job_id, ext):
        return self._post("upload_url", job_id=job_id, ext=ext)

    def upload_file(self, url, path, mime):
        with open(path, "rb") as f:
            data = f.read()
        req = urllib.request.Request(url, data=data, method="PUT",
                                     headers={"Content-Type": mime, "x-upsert": "true", "cache-control": "max-age=3600"})
        return self._request(req)

    def complete(self, job_id, ext, model):
        return self._post("complete", job_id=job_id, ext=ext, model=model)

    def fail(self, job_id, code, retry_after=0):
        return self._post("fail", job_id=job_id, code=code, retry_after=retry_after)
