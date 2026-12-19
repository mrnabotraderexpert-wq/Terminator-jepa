# TERMINATOR — Phase 08 : MUSIC AI

Module de création musicale local pour TERMINATOR, avec adaptateur optionnel vers **Meta AudioCraft / MusicGen**. Aucun service commercial distant, aucune API payante et aucun abonnement ne sont requis.

## Capacités
- Génération d'extraits musicaux à partir d'une description.
- Prompts guidés : afro-malien, balafon, percussions, ambiance traditionnelle, cinématique, instrumental.
- Export WAV.
- Paramètres de durée et modèle configurables.
- Mode strictement local/offline : le moteur exige que les poids soient déjà présents dans le cache local.

## Installation / fusion
Extraire le ZIP et fusionner `src`, `tests`, `docs` et `config` avec les dossiers du dépôt TERMINATOR. Ne pas supprimer les phases précédentes.

## Utilisation
```bash
python -m terminator.music_ai.cli prompt "Instrumental afro-malien avec balafon et calebasse"
python -m terminator.music_ai.cli generate \
  --prompt "Afro-malien moderne, balafon chaleureux, percussions traditionnelles, basse douce" \
  --output data/music/afro_malien.wav \
  --duration 12
```

Le module vérifie le cache Hugging Face en mode offline (`HF_HUB_OFFLINE=1`). Les dépendances AudioCraft/PyTorch et les poids du modèle doivent être installés/téléchargés séparément avant l'utilisation. Aucun téléchargement automatique n'est déclenché par le module.

## Licence et usage commercial
Attention : les poids MusicGen publiés par Meta sont soumis à des conditions de licence qui peuvent limiter l'usage commercial (notamment les poids MusicGen standards sous CC-BY-NC 4.0). Vérifier la licence exacte du modèle choisi avant tout usage commercial. Le code d'intégration de cette phase ne garantit pas que les poids soient libres pour un usage commercial. Prévoir un autre modèle dont la licence autorise l'usage envisagé si nécessaire.

## Android et ressources
La génération musicale peut demander beaucoup de RAM, de stockage et de puissance GPU. Le code est une brique Python ; l'exécution native sur Android n'est pas garantie. Aucun cloud payant n'est requis. Les sessions de calcul gratuites externes, si utilisées plus tard, restent optionnelles et non garanties.
