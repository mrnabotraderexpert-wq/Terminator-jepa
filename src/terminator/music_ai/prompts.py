"""Prompts musicaux et styles de départ pour le studio TERMINATOR."""
from dataclasses import dataclass

MUSIC_STYLES = {
    "afro_malien": "Afro-Malian instrumental, warm balafon, calabash percussion, djembe, ngoni-inspired plucked strings, modern bass groove",
    "balafon": "Traditional West African balafon melody, organic percussion, acoustic ensemble",
    "cinematic": "Cinematic instrumental soundtrack, evolving atmosphere, expressive melody",
    "ambient": "Calm ambient instrumental music, spacious textures, gentle rhythm",
    "advertising": "Uplifting modern African advertising instrumental, catchy rhythm, bright melodic hook",
}

@dataclass(frozen=True)
class MusicPrompt:
    prompt: str
    duration: int = 12
    model: str = "facebook/musicgen-small"

    def validate(self) -> None:
        if not self.prompt.strip():
            raise ValueError("La description musicale ne peut pas être vide.")
        if len(self.prompt) > 2000:
            raise ValueError("La description dépasse 2000 caractères.")
        if not isinstance(self.duration, int) or not 1 <= self.duration <= 30:
            raise ValueError("La durée doit être comprise entre 1 et 30 secondes.")
        if not self.model or len(self.model) > 200:
            raise ValueError("Identifiant du modèle invalide.")

def build_music_prompt(subject: str, style: str = "afro_malien", extra: str = "") -> MusicPrompt:
    subject = subject.strip()
    if not subject:
        raise ValueError("Décris la musique à créer.")
    style_text = MUSIC_STYLES.get(style, style.strip())
    if not style_text:
        style_text = MUSIC_STYLES["afro_malien"]
    parts = [subject, style_text]
    if extra.strip():
        parts.append(extra.strip())
    result = MusicPrompt(prompt=", ".join(parts))
    result.validate()
    return result
