"""Adaptateur MusicGen local ; n'autorise pas le téléchargement des poids."""
from __future__ import annotations
import os
from pathlib import Path

class MusicGenerationError(RuntimeError):
    pass

class MusicEngine:
    def __init__(self, model: str = "facebook/musicgen-small", device: str = "cpu"):
        if not model or len(model) > 200:
            raise ValueError("Identifiant du modèle invalide.")
        if device not in {"cpu", "cuda", "mps"}:
            raise ValueError("Périphérique autorisé : cpu, cuda ou mps.")
        self.model_name = model
        self.device = device
        self._model = None
        self._sample_rate = None

    def _load(self):
        if self._model is not None:
            return
        # Force les bibliothèques Hugging Face à fonctionner sans accès réseau.
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
        try:
            from audiocraft.models import MusicGen
        except ImportError as exc:
            raise MusicGenerationError(
                "AudioCraft/PyTorch absent. Installe les dépendances compatibles et les poids localement."
            ) from exc
        try:
            model = MusicGen.get_pretrained(self.model_name, device=self.device)
        except Exception as exc:
            raise MusicGenerationError(
                "Impossible de charger le modèle depuis le cache local. Aucun téléchargement distant n'est autorisé."
            ) from exc
        self._model = model
        self._sample_rate = model.sample_rate

    def generate(self, prompt: str, output: str | Path, duration: int = 12) -> Path:
        if not prompt or not prompt.strip():
            raise ValueError("Le prompt musical ne peut pas être vide.")
        if len(prompt) > 2000:
            raise ValueError("Le prompt dépasse 2000 caractères.")
        if not isinstance(duration, int) or not 1 <= duration <= 30:
            raise ValueError("La durée doit être comprise entre 1 et 30 secondes.")
        destination = Path(output).expanduser()
        if destination.suffix.lower() != ".wav":
            raise ValueError("Le fichier de sortie doit être au format WAV.")
        destination.parent.mkdir(parents=True, exist_ok=True)
        self._load()
        try:
            from audiocraft.data.audio import audio_write
            self._model.set_generation_params(duration=duration)
            wav = self._model.generate([prompt])
            audio_write(str(destination.with_suffix("")), wav[0].cpu(), self._sample_rate,
                        strategy="loudness")
        except Exception as exc:
            raise MusicGenerationError(f"Échec de la génération musicale : {exc}") from exc
        if not destination.is_file() or destination.stat().st_size == 0:
            raise MusicGenerationError("Le moteur n'a pas produit de fichier WAV.")
        return destination.resolve()
