# État de préparation à la production (v0.10.0)

Règle : rien n'est marqué « fait » sans preuve de test. Distinction entre test réel et test simulé.

## Fait et vérifié
- Tests automatiques : 8 + 7 Python (phases 08, 09), 29 Node (phase 10). Commande : `bash scripts/test_all.sh`.
- Test réel dans Chromium (écran 390×800) : navigation, rendu des canvas, pause/pas à pas, validation de démonstration, URL piégée neutralisée, réglage système « reduce » respecté, aucune erreur de console ni violation CSP.
- Rendu FFmpeg réel (titre animé + fondu) vérifié pour la phase 09.
- Sécurité de l'interface : CSP stricte, pas de script/style en ligne, données externes validées avant affichage, pas de dépendance distante.
- Hors ligne : le service worker met en cache tous les fichiers de l'interface (vérifié par test de complétude).
- Accessibilité : option « réduire les animations » (système + manuelle), pause de l'animation, pas à pas, focus géré, cibles tactiles ≥ 48 px, alternative texte des canvas.

## Livré mais NON testé ici
- `.github/workflows/apk-debug.yml` : construction d'un APK de **débogage** avec Capacitor. Écrit sans accès réseau, jamais exécuté. À lancer à la main (bouton « Run workflow ») ; des ajustements sont possibles (versions de Java/Gradle).
- `capacitor.config.json` : l'identifiant `com.terminator.jepa` est un **choix provisoire** à valider (non modifiable après publication sur un store).

## À faire par toi (je ne peux pas le faire à ta place)
1. Tester sur un vrai téléphone Android : fluidité, installation PWA, rendu. Envoie-moi une capture ou un message si quelque chose cloche.
2. Choisir la **licence** du dépôt (aucune n'est imposée ici). Sans licence, personne n'a le droit de réutiliser le code.
3. Pour une version publiable (APK signé) : créer ta clé de signature toi-même et la garder **hors** de GitHub (secrets du dépôt). Rien de tel n'est fourni.
4. Vérifier les licences avant tout usage commercial : MusicGen (poids généralement CC-BY-NC), FFmpeg (selon les options de compilation), polices utilisées pour les titres.

## Pas encore existant (ne pas annoncer comme terminé)
Phases 01 à 07 (fondations, prototype JEPA, mémoire, raisonnement/agents, image, vidéo, voix), Terminator Core, superviseur de sécurité réel, gestionnaire de modèles, rendu 3D (autorisé par le profil « rich » mais non implémenté). Les écrans correspondants affichent « Non branché » ou « Données de démonstration ».

## v0.11.0 — Branchement Supabase (projet « Terminator jepa »)
- Base : 15 tables avec RLS, 11 agents, stockage privé (vérifié : aucun avertissement de sécurité Supabase).
- Edge Functions `gemini-chat` et `hf-image` : déployées, **jamais appelées en réel** (test à faire avec un utilisateur connecté).
- Interface : connexion, Chat, Image. État « À tester » tant que ce test réel n'a pas réussi.
- Reste à tester : build APK (workflow jamais exécuté), JSON import (`with { type: 'json' }`) sur l'Android WebView du téléphone.
