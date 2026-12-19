"""Génération musicale locale pour TERMINATOR."""
from .prompts import MusicPrompt, build_music_prompt
from .engine import MusicEngine, MusicGenerationError

__all__ = ["MusicPrompt", "build_music_prompt", "MusicEngine", "MusicGenerationError"]
