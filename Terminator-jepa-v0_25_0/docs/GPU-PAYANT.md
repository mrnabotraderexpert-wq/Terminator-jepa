# GPU payant à l'usage (v0.19.0) — prêt, mais ÉTEINT

Objectif : pouvoir vendre de la vidéo et de la musique IA avec des délais courts, sans dépendre d'un GPU gratuit qui doit être lancé à la main. Le GPU payant se branche **derrière la même file d'attente, les mêmes quotas et la même application** que les GPU gratuits : seul le GPU derrière change.

**État livré : désactivé** (`gen_paid_config.enabled = false`). Tant que tu ne l'actives pas, rien n'est envoyé au service payant et rien n'est dépensé. Il faut en plus ton propre compte fal.ai et sa clé (le secret `FAL_KEY`) : sans clé, même activé, aucune dépense n'est possible.

## Ce qui a été choisi (et pourquoi)

| | Modèle (fal.ai) | Prix relevé sur la page du modèle | Licence |
|---|---|---|---|
| Vidéo | `fal-ai/wan/v2.2-5b/text-to-video` (Wan 2.2 5B) — 5 s, 720p, 24 i/s | 0,15 $ par vidéo | Page fal : **non indiquée**. Wan 2.2 est publié sous Apache-2.0 en amont, à **revérifier avant le lancement commercial**. |
| Musique | `fal-ai/ace-step` (ACE-Step) — instrumental, 5 à 60 s (l'app propose 10/20/30) | 0,0002 $ par seconde (30 s ≈ 0,006 $) | Page fal : **non indiquée**. ACE-Step est publié sous Apache-2.0 en amont, à **revérifier**. |

- Les deux modèles sont **permissifs en amont**, contrairement à MusicGen (CC-BY-NC, usage non commercial) utilisé par le GPU gratuit. Le filtre de sécurité de fal est **activé** (entrée et sortie pour la vidéo).
- Les prix sont ceux des pages fal consultées en décembre 2026 : ils peuvent changer, vérifie-les avant d'activer. Un changement de modèle demande une modification de `supabase/functions/gen-paid/core.ts` (constante `MODELS`) puis un redéploiement : ce n'est volontairement pas un réglage libre.

## Comment ça marche

```
App ──► gen_enqueue ──┬─ GPU gratuit disponible (ou interrupteur éteint) ─► file gratuite (comme avant)
                      └─ GPU payant autorisé ─► gen-paid « submit » ─► réservation du coût (plafonds) ─► fal.ai
fal.ai ── webhook ──► gen-paid : RELIT le résultat chez fal (le contenu du webhook n'est jamais cru) ─► copie dans TON dossier « creations » ─► terminé
App ── « check » toutes les 10 s ──► même vérification (filet si le webhook se perd)
```

Deux modes (`gen_paid_config.mode`) :
- **`fallback`** (recommandé au départ) : le payant n'est utilisé que si aucun GPU gratuit n'est connecté. Plafond atteint ou envoi impossible → la demande repasse dans la file gratuite, sans perte.
- **`always`** : tout passe par le payant (usage commercial). Plafond atteint → la demande échoue proprement avec un message clair (« réessaie demain »), jamais de repli caché.

Protections de dépense (appliquées **dans la base**, pas dans l'app) :
- `daily_budget_cents` : budget total par 24 h glissantes. **Valeur livrée : 0** → même activé, rien ne part tant que tu n'as pas fixé un budget.
- `user_daily_video` / `user_daily_music` : plafond par utilisateur et par 24 h (livré : 2 et 4).
- Le coût est **réservé avant l'envoi** (estimation volontairement large : 50 c la vidéo, 5 c la musique, au lieu de ~15 c et ~0,6 c réels). Envoi raté → coût annulé. Une demande bloquée côté fal échoue après 90 min.
- Annulation par l'utilisateur : annulée aussi chez fal tant que c'est possible.

## Activation (à faire par toi, dans cet ordre)

1. Crée un compte sur fal.ai, ajoute un moyen de paiement **avec une limite basse**, crée une clé API.
2. Supabase → Edge Functions → Secrets : crée `FAL_KEY` (la clé ne passe jamais par ce chat ni par l'application).
3. **Premier essai à très bas coût** — éditeur SQL Supabase :
   ```sql
   update public.gen_paid_config
      set enabled = true, mode = 'fallback', daily_budget_cents = 100   -- 1 $ par jour au maximum
    where id = 1;
   ```
   Puis demande une **musique de 10 secondes** dans l'application (coût réel ≈ 0,002 $). Elle doit arriver dans Fichiers en 1 à 2 minutes. Ensuite une vidéo (≈ 0,15 $).
4. Commercial : `mode = 'always'`, budget et plafonds utilisateur adaptés à ton prix de vente.

Arrêt d'urgence (immédiat, aucune demande perdue) : `update public.gen_paid_config set enabled = false where id = 1;`

Suivi de la dépense (estimation) :
```sql
select date_trunc('day', created_at) as jour, kind, count(*) as demandes, sum(est_cents) / 100.0 as dollars_estimes
from public.gen_paid_log group by 1, 2 order by 1 desc;
```
Le vrai montant est celui de ta facture fal : compare les deux la première semaine, puis ajuste `video_cents` / `music_cents`.

Secret du webhook compromis : `update public.gen_paid_config set webhook_secret = encode(gen_random_bytes(24), 'hex') where id = 1;` (les demandes en cours seront récupérées par la vérification « check » de l'app).

## Sécurité

- `gen-paid` est déployée sans vérification JWT automatique (le webhook de fal n'en a pas) : l'utilisateur est vérifié **dans le code**, le webhook par un secret stocké en base (jamais lisible par l'application). Le contenu d'un webhook est ignoré : même forgé, il ne peut que déclencher une relecture chez fal.
- La clé `FAL_KEY` n'est envoyée qu'à `queue.fal.run` ; les fichiers générés sont téléchargés **sans** clé. Taille limitée à 50 Mo. Le chemin de stockage est imposé par le serveur (toujours le dossier du propriétaire de la demande).
- Droits Supabase resserrés par les migrations `gen_paid_hardening_and_queue_info` et `gen_revoke_legacy_queue_rpcs` (deux anciennes fonctions de file, inutilisées, ne sont plus appelables) : les rôles `anon` et `authenticated` n'ont plus aucun droit sur `gen_paid_config`, `gen_paid_log`, `gen_workers`, `gen_limits` (ils avaient par défaut TRUNCATE/REFERENCES/TRIGGER).
- L'utilisateur ne voit ni fournisseur, ni modèle, ni prix, ni budget.

## Ce qui est vérifié, et ce qui ne l'est pas

Vérifié :
- 10 tests de la fonction `gen-paid` (Supabase et fal simulés) : envoi, plafonds, panne de fal, webhook forgé, rejeu, concurrence webhook/vérification, vidéo et musique, annulation, adresses de confiance.
- 4 tests côté application ; suite complète verte (`bash scripts/test_all.sh`).
- **Logique d'argent testée sur la vraie base** (transaction annulée automatiquement, aucune trace) : interrupteur éteint, budget dépassé → repli gratuit, double réservation refusée, annulation du coût, mode `always` + plafond utilisateur → échec propre, bail expiré → échec, `gen_complete` par le worker payant.

**Non vérifié en réel** (aucune clé fal ni accès réseau depuis l'environnement de développement) : appel réel à fal.ai, réception réelle du webhook, format exact des réponses (`video.url`, `audio.url` lus dans la documentation fal), téléchargement et copie du fichier. **Le premier essai à 1 $ ci-dessus est cette vérification.**

## Pas encore construit (la suite logique)

Facturation de tes clients : crédits ou abonnement, paiement (Orange Money / Moov / carte), solde par utilisateur, reçus, conditions d'utilisation et modération renforcée. Aujourd'hui le GPU payant est financé par toi, borné par les plafonds ci-dessus.

## Musique longue (0.22.0)

Les morceaux de plus de 30 secondes (jusqu'à 3 min 45 s) passent obligatoirement par la génération payante : le GPU gratuit est limité à 30 secondes. Tant que le mode payant est éteint, l'application refuse ces durées. Coût indicatif : 0,0002 $ par seconde, soit environ 4,5 cents pour 225 s ; la réserve `music_cents` (5) la couvre. Un morceau long n'est jamais renvoyé vers le GPU gratuit si le budget du jour ou la limite par utilisateur est atteint : il échoue avec un message clair.
