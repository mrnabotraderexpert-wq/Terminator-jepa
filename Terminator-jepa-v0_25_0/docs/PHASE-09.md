# Phase 09 — MEDIA STUDIO + MOTION DESIGN

Moteur local/hors ligne avec FFmpeg et ffprobe installés séparément.

## Montage
- Inspection média, découpage vidéo, extraction audio, ajout d'une piste musicale avec volume réglable.

## Motion design
- Titres animés : apparition progressive, déplacement vertical, disparition progressive.
- Fondus d'entrée et de sortie vidéo.
- Couleur, taille et police personnalisables.
- Fondations pour logos animés, lower thirds, génériques, transitions, templates publicitaires et formats sociaux.

## Commandes
```bash
PYTHONPATH=src python -m terminator.media_studio.cli probe video.mp4
PYTHONPATH=src python -m terminator.media_studio.cli trim source.mp4 extrait.mp4 --start 3 --duration 12
PYTHONPATH=src python -m terminator.media_studio.cli extract-audio source.mp4 son.wav
PYTHONPATH=src python -m terminator.media_studio.cli mix-audio video.mp4 musique.wav final.mp4 --volume 0.2
PYTHONPATH=src python -m terminator.media_studio.cli motion-title video.mp4 titre.mp4 --text TERMINATOR --start 1 --duration 4 --color '#FFFFFF' --size 60
PYTHONPATH=src python -m terminator.media_studio.cli fade video.mp4 fondu.mp4 --total 20 --in-duration 1 --out-duration 1
```

## Contraintes
0 FCFA obligatoire : aucune API, aucun cloud ni abonnement. FFmpeg/ffprobe ne sont pas inclus. Une installation Termux peut être tentée, sans garantie de compatibilité sur chaque Android. Les tests simulent le binaire externe ; aucun rendu réel n'est certifié par ces tests. Le filtre drawtext et une police utilisable sont requis pour les titres. Pas encore de timeline graphique ni de keyframes multicouches avancées. Vérifier les licences FFmpeg, codecs et polices avant commercialisation.
