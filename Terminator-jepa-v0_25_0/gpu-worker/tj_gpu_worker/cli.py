import argparse
import os
import tempfile

from .client import Client
from .generators import build_generators
from .runner import run_loop

DEFAULT_URL = "https://echpzhveriistjhmwmba.supabase.co/functions/v1/gen-worker"


def resolve_token(env=os.environ):
    if env.get("TJW_TOKEN"):
        return env["TJW_TOKEN"].strip()
    try:
        from kaggle_secrets import UserSecretsClient
        return UserSecretsClient().get_secret("TJW_TOKEN").strip()
    except Exception:
        pass
    try:
        from google.colab import userdata
        return userdata.get("TJW_TOKEN").strip()
    except Exception:
        pass
    raise SystemExit("Jeton introuvable : crée le secret TJW_TOKEN (Kaggle : Add-ons → Secrets ; Colab : icône clé).")


def detect_provider():
    if os.path.exists("/kaggle"):
        return "kaggle"
    if "COLAB_GPU" in os.environ or os.path.exists("/content"):
        return "colab"
    return "autre"


def main(argv=None):
    ap = argparse.ArgumentParser(prog="tj_gpu_worker")
    ap.add_argument("--url", default=os.environ.get("TJ_URL", DEFAULT_URL))
    ap.add_argument("--kinds", default="video,music")
    ap.add_argument("--max-runtime", type=int, default=41000, help="secondes ; Kaggle coupe une session GPU vers 12 h")
    ap.add_argument("--idle-exit", type=int, default=1800, help="arrêt après N s sans demande (économise le quota gratuit)")
    ap.add_argument("--poll", type=int, default=20)
    args = ap.parse_args(argv)
    kinds = [k for k in args.kinds.split(",") if k]
    client = Client(args.url, resolve_token(), provider=detect_provider())
    gens = build_generators(kinds)
    with tempfile.TemporaryDirectory() as wd:
        reason = run_loop(client, gens, kinds=kinds, workdir=wd, max_runtime=args.max_runtime,
                          idle_exit=args.idle_exit, poll_interval=args.poll)
    print(f"Worker arrêté : {reason}")
    return reason
