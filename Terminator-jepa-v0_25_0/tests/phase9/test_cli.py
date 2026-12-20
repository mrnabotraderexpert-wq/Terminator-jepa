import os, subprocess, sys, unittest
from pathlib import Path
SRC = str(Path(__file__).resolve().parents[2] / "src")

class CliErrors(unittest.TestCase):
    def test_source_manquante_code_2_message_propre(self):
        env = dict(os.environ, PYTHONPATH=SRC)
        r = subprocess.run([sys.executable, "-m", "terminator.media_studio.cli", "probe", "/inexistant/x.mp4"],
                           capture_output=True, text=True, env=env)
        self.assertEqual(r.returncode, 2)
        self.assertTrue(r.stderr.startswith("Erreur:"))
        self.assertNotIn("\\n", r.stderr)
        self.assertTrue(r.stderr.endswith("\n"))

if __name__ == "__main__":
    unittest.main()
