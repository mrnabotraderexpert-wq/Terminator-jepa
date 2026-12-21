# Suppression du backend GPU gratuit externe — v0.25.2

## Changements dans le dépôt

- Retirés : `gpu-worker/`, notebook Kaggle, dossier `kaggle/`, Edge Function `supabase/functions/gen-worker/`, tests Python dédiés, documentation et script de génération du notebook.
- L’interface ne présente plus de disponibilité ou de file d’attente GPU gratuit.
- Les demandes vidéo et musique sont créées avec `backend = 'paid'` uniquement.
- Si fal.ai est désactivé, si les crédits sont désactivés/insuffisants ou si les plafonds sont atteints, la demande est refusée ou échoue avec le mécanisme de remboursement existant ; aucun repli gratuit n’est déclenché.
- Le worker fal-paid, la file `gen_jobs`, les crédits, les remboursements, le stockage et le worker Cloudflare générique restent conservés.

## Migration distante obligatoire

La migration `supabase/migrations/20261220240000_remove_free_gpu_backend.sql` :

1. révoque les workers externes historiques, en conservant l’entrée `fal-paid` ;
2. termine les tâches gratuites encore en attente/en cours ;
3. impose le mode `always` ;
4. remplace `gen_enqueue` pour créer uniquement des tâches payantes et exiger les crédits ;
5. supprime tout repli gratuit dans `gen_paid_reserve` et `gen_paid_release` ;
6. simplifie `gen_queue_info` pour ne publier que l’état du service payant.

**Cette migration n’a pas été appliquée à Supabase dans cette livraison.** Aucun projet Supabase n’était accessible depuis la connexion disponible. La fonction distante `gen-worker`, si elle est encore déployée, doit aussi être supprimée manuellement après application de la migration et vérification que `gen-paid` fonctionne.

## Validation locale

- Tests Python phase 8 : 7 réussis.
- Tests Python phase 9 : 8 réussis.
- Tests Node : 154 réussis (81 + 41 + 10 + 9 + 13) ; suite complète lancée via `scripts/test_all.sh`.
- Contrôles d’archive : ZIP testé, chemins supprimés absents.
- Aucun test de génération fal.ai réelle ni test Android sur appareil n’a été réalisé.
