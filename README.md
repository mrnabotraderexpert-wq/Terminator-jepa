# TERMINATOR JEPA

Laboratoire d'IA modulaire, expérimental, **développé depuis Android**, budget **0 FCFA**, autonomie **supervisée** (aucune action sensible sans validation humaine). Ce n'est **pas** une AGI.

Version : voir `VERSION`. Journal des changements : `CHANGELOG.md`. État de préparation à la production : `docs/PRODUCTION.md`.

## Contenu réel de ce dépôt
| Phase | Contenu | État |
|---|---|---|
| 08 | Music AI (prompts, adaptateur MusicGen local hors ligne) | Code + tests de validation. Génération audio non testée (AudioCraft/PyTorch absents). |
| 09 | Media Studio + titres animés/fondus FFmpeg | Code + tests ; rendu FFmpeg réel vérifié ; bug d'affichage des erreurs du CLI corrigé. |
| 10 | Motion Design global + interface mobile (PWA) + visualisations JEPA et agents | Code + 28 tests Node + test réel Chromium. Visualisations alimentées par des **données de démonstration étiquetées**. |
| 17 | Worker Cloudflare (API gratuite : image, voix, vision, passerelle Gemini/agents), mode strictement gratuit | Code + 32 tests à upstreams simulés ; **non déployé/testé en réel** (`docs/CLOUDFLARE.md`). |
| 01–07 | Fondations, JEPA, mémoire, agents, image, vidéo, voix | **Absentes** de ce dépôt (non fournies). Les écrans correspondants sont des emplacements « Non branché ». |

Audit complet et état réel : `docs/AUDIT.md`. Déploiement Cloudflare : `docs/CLOUDFLARE.md`.

## Tester
```bash
bash scripts/test_all.sh          # Python (phases 08, 09) + Node (phase 10)
```
Test réel navigateur (facultatif, nécessite Playwright) : voir l'en-tête de `tests/phase10/browser_smoke.py`.

## Essayer l'interface
Servir le dossier `ui/` avec n'importe quel serveur statique (HTTPS requis pour l'installation PWA sur Android, sauf localhost), puis « Ajouter à l'écran d'accueil ».

## Fusion des futures phases
Chaque phase garde son dossier : `src/terminator/<module>/`, `tests/phaseN/`, `docs/PHASE-NN.md`. Ne rien supprimer ; ajouter les tests de la phase à `scripts/test_all.sh`.


## Génération vidéo et musique
La génération vidéo et musicale utilise exclusivement le backend payant fal.ai (`gen-paid`), sous réserve de son activation, de crédits disponibles et des plafonds configurés. Aucun worker GPU gratuit externe (Kaggle/Colab) n’est inclus.
Configuration du service fal.ai : `docs/GPU-PAYANT.md` — génération payante avec budget et plafonds.
