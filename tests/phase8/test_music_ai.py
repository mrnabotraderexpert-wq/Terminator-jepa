import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from terminator.music_ai.prompts import MusicPrompt, build_music_prompt, MUSIC_STYLES
from terminator.music_ai.engine import MusicEngine

class MusicPromptTests(unittest.TestCase):
    def test_afro_malian_style(self):
        prompt = build_music_prompt("Musique de publicité", "afro_malien")
        self.assertIn("balafon", prompt.prompt.lower())
    def test_empty_prompt_rejected(self):
        with self.assertRaises(ValueError):
            build_music_prompt(" ")
    def test_duration_limit(self):
        with self.assertRaises(ValueError):
            MusicPrompt("test", duration=31).validate()
    def test_known_styles_exist(self):
        self.assertIn("advertising", MUSIC_STYLES)

class MusicEngineTests(unittest.TestCase):
    def test_device_validation(self):
        with self.assertRaises(ValueError):
            MusicEngine(device="remote")
    def test_output_must_be_wav(self):
        engine = MusicEngine()
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                engine.generate("test", Path(tmp) / "audio.mp3")
    def test_prompt_required(self):
        engine = MusicEngine()
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                engine.generate(" ", Path(tmp) / "audio.wav")

if __name__ == "__main__":
    unittest.main()
