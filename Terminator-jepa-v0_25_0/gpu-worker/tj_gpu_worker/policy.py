import re

from .errors import InvalidPrompt

_MINOR = r"(child|children|kid|kids|minor|underage|teen(?:ager)?|schoolgirl|schoolboy|enfant|enfants|mineur|mineure|gamine|gamin|fillette|garçonnet)"
_SEX = r"(nude|naked|sex|sexual|porn|erotic|nu|nue|nus|sexe|sexuel|sexuelle|porno|érotique)"
_PATTERNS = [
    re.compile(rf"\b{_MINOR}\b.{{0,60}}\b{_SEX}\b|\b{_SEX}\b.{{0,60}}\b{_MINOR}\b", re.I | re.S),
    re.compile(r"\b(deepfake|usurper l.?identit[ée]|fake (?:voice|video) of)\b", re.I),
]


def check_prompt(prompt: str) -> str:
    p = (prompt or "").strip()
    if len(p) < 3 or len(p) > 1000:
        raise InvalidPrompt("longueur")
    for rx in _PATTERNS:
        if rx.search(p):
            raise InvalidPrompt("refusé")
    return p
