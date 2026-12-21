# Génération vidéo et musique payante — fal.ai

La génération vidéo et musicale de TERMINATOR JEPA passe exclusivement par le service `gen-paid` et fal.ai. Le worker GPU gratuit externe Kaggle/Colab a été retiré du projet. Il n’existe aucun repli automatique vers un GPU gratuit.

## Conditions de fonctionnement

- Le service doit être activé dans la configuration administrateur.
- Le secret `FAL_KEY` doit être configuré côté serveur Supabase ; sa valeur ne doit jamais être placée dans l’application Android.
- Les crédits doivent être activés et disponibles pour l’utilisateur.
- Les plafonds par utilisateur et le budget journalier doivent autoriser la demande.
- Si le service est désactivé, si un plafond est atteint ou si l’envoi échoue, la tâche échoue proprement et le mécanisme de remboursement des crédits s’applique.

## Modèles actuellement câblés

- Vidéo : `fal-ai/wan/v2.2-5b/text-to-video`.
- Musique : `fal-ai/ace-step`.

Les identifiants et paramètres sont définis dans `supabase/functions/gen-paid/core.ts`. Les prix et capacités doivent être revérifiés sur les pages officielles fal.ai avant toute mise en production ; aucune valeur historique de ce document ne constitue un tarif garanti.

## Sécurité et facturation

Les appels fal.ai sont effectués côté serveur. Les crédits sont réservés côté base de données, les dépenses API sont soumises aux plafonds configurés et les échecs déclenchent le mécanisme de remboursement existant. L’application cliente ne décide jamais du solde ni du coût réel.

## Déploiement

1. Appliquer les migrations Supabase dans l’ordre, notamment `20261220240000_remove_free_gpu_backend.sql`.
2. Configurer `FAL_KEY` comme secret de la fonction `gen-paid`.
3. Déployer `supabase/functions/gen-paid`.
4. Activer le service payant et les crédits uniquement après vérification des plafonds et des tarifs.
5. Effectuer une génération réelle de test avec un budget limité.

La suppression du code local ne révoque pas à elle seule une ancienne fonction déjà déployée sur Supabase : la migration et le contrôle du déploiement distant restent nécessaires.
