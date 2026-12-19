# Changelog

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
