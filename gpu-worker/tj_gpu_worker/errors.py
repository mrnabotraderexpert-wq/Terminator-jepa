

class Cancelled(Exception):
    pass


class JobError(Exception):
    code = "model_error"
    retry_after = 0


class InvalidPrompt(JobError):
    code = "invalid_prompt"


class Unsupported(JobError):
    code = "unsupported"


class ProviderQuota(JobError):
    code = "provider_quota"

    def __init__(self, message="quota", retry_after=3600):
        super().__init__(message)
        self.retry_after = retry_after


class Transient(JobError):
    code = "transient"


def classify(exc):
    if isinstance(exc, JobError):
        return exc.code, exc.retry_after
    name = type(exc).__name__
    text = str(exc).lower()
    if name == "OutOfMemoryError" or "out of memory" in text:
        return "model_error", 0
    if isinstance(exc, (ConnectionError, TimeoutError, OSError)) or name in ("URLError", "HTTPError", "ReadTimeout", "ConnectTimeout"):
        return "transient", 0
    if "429" in text or "rate limit" in text or "quota" in text:
        return "provider_quota", 3600
    return "model_error", 0
