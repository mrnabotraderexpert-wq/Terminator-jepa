# Phase 08 — MUSIC AI

## Livré
- Générateur de prompts musicaux.
- Styles de départ : afro-malien, balafon, cinématique, ambient et publicité.
- Adaptateur optionnel AudioCraft/MusicGen.
- Génération WAV locale, durée limitée à 30 secondes par requête.
- Mode offline forcé pour les bibliothèques Hugging Face.
- CLI et tests unitaires.

## Licence : point de vigilance
Les poids MusicGen standards publiés par Meta sont généralement sous CC-BY-NC 4.0, qui restreint l'usage commercial. Ne pas utiliser ces poids pour une activité commerciale sans vérifier et obtenir les droits nécessaires. Le projet doit choisir un modèle alternatif compatible avec l'usage prévu si la musique est destinée à une publicité ou à une exploitation commerciale.

## Limites
- AudioCraft, PyTorch et les poids ne sont pas inclus dans le ZIP.
- Les tests vérifient les validations, pas la génération audio réelle.
- Le modèle doit déjà être disponible localement ; le module active le mode offline.
- L'exécution Android n'est pas garantie et dépend du matériel.
- Aucun service ou calcul payant n'est requis.
