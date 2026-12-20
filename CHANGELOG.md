# Changelog

## 0.17.0
- **Backend Cloudflare Worker** (`worker/`, `wrangler.jsonc`) devant le site statique inchangé : routes `/api/*` avec authentification Supabase, validation d'entrée, limitation de débit, quota quotidien (échec fermé), CORS restreint, journaux sans données sensibles, mode strictement gratuit.
- **Image et voix sur Workers AI** (quota gratuit Cloudflare) ; `/api/vision` (questions sur une image). Passerelle vers `gemini-chat`, `agent-run`, `marketing` (inchangées).
- **Hugging Face désactivé** : plus aucun crédit gratuit (402) et risque de facturation ; musique/vidéo n'envoient plus rien. Voir `docs/AUDIT.md`.
- Code des 4 Edge Functions archivé dans `supabase/functions/` (il n'existait que dans Supabase).
- 32 tests Worker/routage (upstreams **simulés**) ; 37 tests UI inchangés.
- Non testé en réel : Worker déployé, Workers AI, Gemini. Non fait : vidéo, musique, STT, tâches asynchrones, orchestration d'agents.

## 0.16.0
- Montage réel dans l'app : images + audio de tes Fichiers -> vidéo (fondu, titre, 16:9 ou 9:16), enregistrée dans l'appareil (MediaRecorder), téléchargeable. Testé dans Chromium avec audio.
- Mode hors ligne : les générations demandées sans réseau sont gardées sur l'appareil (20 max) et envoyées automatiquement au retour de la connexion.
- Toujours non fait : clonage vocal (aucun modèle gratuit testé), publication réseaux sociaux (API officielles et validations requises), timeline multipiste.

## 0.15.0
- Mise en page : barre d'application collante avec bouton Retour sur chaque écran, « Se déconnecter » déplacé dans Paramètres > Compte, navigation flottante, panneaux HUD, écran « Plus » classé par groupes, saisie du chat fixée en bas.

## 0.14.0
- Interface refaite d'après la maquette : démarrage (barre de progression liée à de vraies étapes), accueil avec cerveau et 9 tuiles, Studios créatifs, Tableau de bord (tâches, quota, activité des agents, récents : données réelles), Fichiers (miniatures, téléchargement, partage, suppression), navigation Accueil / Historique / Fichiers / Paramètres.
- Chat : bouton « Créer une image » (image affichée dans la conversation). Studio image : styles. Recherche : ouvre l'agent chercheur.
- Non fait : montage vidéo, image vers image, micro dans le chat, avatars photo.

## 0.13.1
- Correction : la liste « Exécutions récentes » ne se rafraîchissait pas après le lancement d'un agent.
- Centre des agents : état et progression lus dans les exécutions réelles (agent_runs) ; plus de données de démonstration sur cet écran.

## 0.13.0
- Design : centre de commande holographique sur tous les écrans (panneaux de verre, néon cyan/violet, flux animé). Cerveau holographique 3D dont l'état suit les opérations réelles (veille, écoute, réflexion, collaboration, génération, planification, recherche, vérification, erreur). Profils « lite » et « off » respectés.

## 0.12.0
- Correction : les Edge Functions écrivaient dans des tables en lecture seule pour l'utilisateur (quotas, générations) ; elles passent maintenant par un accès serveur après vérification de l'utilisateur.
- Nouvelles Edge Functions : agent-run (11 agents, texte seulement), marketing (brouillon, validation humaine, rapport réel ; publication refusée tant qu'aucune intégration officielle n'existe). hf-image gère image, voix (TTS), musique, vidéo selon les secrets HF_*_MODEL.
- Quota quotidien par utilisateur (DAILY_LIMIT_PER_USER, 100 par défaut).
- Interface : voix (profils avec consentement, échantillon privé, suppression), mémoire, agents, historique, modèles (vérification des secrets), marketing. Tous « À tester ».
- Non fait : clonage vocal (synthèse), publication réseaux sociaux, montage dans l'app, file d'attente hors ligne, tâches asynchrones.

## 0.11.0
- Interface branchée sur Supabase (projet « Terminator jepa ») : connexion, Chat (Edge Function gemini-chat), Image (hf-image). Écrans en état « À tester » tant qu'aucun test réel n'a réussi.
- CSP limitée à l'origine Supabase du projet ; pas de cache service worker pour l'API.
- Aucune clé secrète dans l'APK (seule la clé publique « publishable » Supabase).
## 0.10.0
- Phase 10 : noyau de motion design adaptatif (profils off/lite/standard/rich, gouverneur de fluidité, « réduire les animations »).
- Interface mobile PWA : 18 écrans (4 fonctionnels, 2 de démonstration étiquetée, 12 « non branchés »), hors-ligne, CSP stricte.
- Contrat de données JEPA/agents avec validation, source de démonstration et source « live » qui refuse les données non réelles.
- Phase 09 : correction de l'affichage des erreurs du CLI (« \n » littéral) avec test de non-régression ; fichiers README/requirements corrigés.
- CI de tests (GitHub Actions) ; workflow APK de débogage manuel (non testé).
- Dépôt unifié des phases 08, 09 et 10.
