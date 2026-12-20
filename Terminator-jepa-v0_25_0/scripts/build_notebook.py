import base64, io, json, os, zipfile

ROOT = os.path.join(os.path.dirname(__file__), "..")


def build():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        d = os.path.join(ROOT, "gpu-worker", "tj_gpu_worker")
        for f in sorted(os.listdir(d)):
            if f.endswith(".py"):
                z.write(os.path.join(d, f), f"tj_gpu_worker/{f}")
    b64 = base64.b64encode(buf.getvalue()).decode()
    md = lambda t: {"cell_type": "markdown", "metadata": {}, "source": t.splitlines(True)}
    code = lambda t: {"cell_type": "code", "execution_count": None, "metadata": {}, "outputs": [], "source": t.splitlines(True)}
    cells = [
        md("# TERMINATOR JEPA — GPU gratuit\n\nAvant de lancer : (1) Settings → Accelerator : **GPU** ; (2) Internet : **On** (vérification du téléphone requise par Kaggle) ; (3) Add-ons → Secrets : créer le secret **TJW_TOKEN** (jeton `tjw_…`). Aucune carte bancaire. Le worker s'arrête seul après 30 min sans demande pour économiser ton quota hebdomadaire."),
        code("!pip -q install diffusers transformers accelerate imageio imageio-ffmpeg sentencepiece scipy 2>&1 | tail -1"),
        code("# Code du worker (intégré à ce carnet : rien d'autre à téléverser)\nimport base64, io, os, sys, zipfile\nB64 = \"" + b64 + "\"\nDEST = '/kaggle/working/tj' if os.path.exists('/kaggle') else '/content/tj'\nzipfile.ZipFile(io.BytesIO(base64.b64decode(B64))).extractall(DEST)\nsys.path.insert(0, DEST)\nimport torch; print('GPU :', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'AUCUN — active le GPU dans les réglages')"),
        code("from tj_gpu_worker.cli import main\nmain(['--kinds', 'video,music', '--idle-exit', '1800'])"),
    ]
    return {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}


if __name__ == "__main__":
    out = os.path.join(ROOT, "kaggle", "terminator-gpu-worker.ipynb")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(build(), f, ensure_ascii=False, indent=1)
    print("écrit :", out)
