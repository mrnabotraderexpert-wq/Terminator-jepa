import base64
import io
import json
import os
import re
import unittest
import zipfile

ROOT = os.path.join(os.path.dirname(__file__), "..", "..")


class Notebook(unittest.TestCase):
    def test_code_integre_identique_aux_sources(self):
        nb = json.load(open(os.path.join(ROOT, "kaggle", "terminator-gpu-worker.ipynb"), encoding="utf-8"))
        src = "".join("".join(c["source"]) for c in nb["cells"] if c["cell_type"] == "code")
        b64 = re.search(r'B64 = "([A-Za-z0-9+/=]+)"', src).group(1)
        z = zipfile.ZipFile(io.BytesIO(base64.b64decode(b64)))
        names = z.namelist()
        self.assertIn("tj_gpu_worker/runner.py", names)
        for n in names:
            self.assertEqual(z.read(n), open(os.path.join(ROOT, "gpu-worker", n), "rb").read(), f"carnet périmé : relancer scripts/build_notebook.py ({n})")

    def test_aucun_jeton_en_clair(self):
        raw = open(os.path.join(ROOT, "kaggle", "terminator-gpu-worker.ipynb"), encoding="utf-8").read()
        self.assertIsNone(re.search(r"tjw_[0-9a-f]{64}", raw))


if __name__ == "__main__":
    unittest.main()
