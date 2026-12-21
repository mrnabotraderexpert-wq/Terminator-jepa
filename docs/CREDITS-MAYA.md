# Crédits payés avec MAYA-PAY (v0.24.0) — prêt, mais ÉTEINT

Les clients achètent des **crédits** (Orange Money / Moov Money, confirmation automatique par SMS via MAYA-PAY) et les dépensent sur la génération vidéo et musicale via `gen-paid`. Le backend GPU gratuit externe Kaggle/Colab est retiré.

## Principe

```
App ─ « buy » (pack_id seulement) ─► Edge Function `credits`
        │  la base fixe montant, nom et numéro marchand ; la fonction crée le lien chez MAYA-PAY
        ◄─ adresse de paiement maya-pay.com  ─► le client paie (USSD) sur MAYA-PAY
App ─ « check » toutes les 4 s ─► `credits` ─► mayapay_sms_result(id)
        « confirmed » ─► credit_order_settle : crédits ajoutés UNE seule fois (index unique en base)
```

- Le lien est **toujours créé côté serveur** : un client ne peut pas payer 1 FCFA et réclamer un gros pack, ni un lien vers son propre numéro.
- Seul `confirmed` crédite. `check` (payé mais non vérifiable seul) → commande « à vérifier », **crédit manuel** (voir plus bas). `rejected` ou rien → on attend.
- Un paiement tardif sur une commande expirée est quand même crédité (re-vérification possible 7 jours).
- La clé privée du lien (`maya_key`) reste en base, jamais envoyée à l'application.

## Dépense et remboursement (dans la base)

- Débit au moment de la demande (`gen_enqueue`), **uniquement pour une demande envoyée au service fal.ai payant**. Vidéo : `video_credits` ; musique : `music_credits_per_30s` × tranches de 30 s (225 s = 8 tranches).
- Remboursement **automatique et unique** (déclencheur sur `gen_jobs`) si la demande échoue, est annulée, expire, ou échoue avant la génération.
- Le mode est exclusivement payant : si le solde est insuffisant, la demande est refusée avant génération. Aucun repli gratuit n’existe.
- Tant que `credit_config.enabled = false`, les nouvelles générations vidéo et musique sont refusées ; aucun service gratuit de remplacement n’est utilisé.

## Activation (à faire par toi)

1. Appliquer les migrations dans l’ordre, notamment `20261220160000_credits_maya.sql`, `20261220170000_admin_console.sql` et `20261220240000_remove_free_gpu_backend.sql`, puis déployer les fonctions `credits` et `gen-paid`.
2. Ton compte vendeur MAYA-PAY doit pouvoir créer des liens (sinon `license_required`, affiché « paiement indisponible »). Le téléphone qui lit les SMS (application MAYA-PAY) doit être allumé et connecté.
3. Connecte-toi à l'application avec le compte administrateur (`oumarmahamanenabo@gmail.com`, e-mail confirmé) : l'écran **Gestion payante** (lien en bas de l'écran Crédits) permet, sans SQL, de :
   - activer / couper la génération payante (budget du jour, limites par utilisateur ; le mode est toujours payant) ;
   - activer les crédits, saisir tes numéros Orange / Moov, fixer les coûts (activation refusée sans numéro) ;
   - créer, modifier, masquer les packs ;
   - approuver les paiements « à vérifier » ;
   - offrir ou retirer des crédits à un compte par e-mail.
   Les prix de départ sont des **exemples** (1 crédit ≈ 50 FCFA) : adapte-les à ton coût réel fal.ai.
4. **Premier essai réel à petit montant** : crée un pack à 100 FCFA, achète-le avec un autre compte, vérifie l'arrivée des crédits.
5. Pour vendre : génération payante activée, budget > 0, `mode = toujours payant`. Relève les limites par utilisateur pour les clients payants.

Sécurité : le droit d'administrateur est vérifié **dans la base** (table `app_admins`, e-mail confirmé obligatoire), jamais dans l'application ; un autre compte reçoit « Accès réservé ». Pour ajouter un administrateur : `insert into public.app_admins values ('e-mail en minuscules');`.

## Opérations

```sql
-- commandes à vérifier à la main (SMS « check ») :
select id, user_id, credits, amount_fcfa, created_at from public.credit_orders where status = 'to_check';
-- après contrôle de ton solde Mobile Money :
select public.credit_order_approve('ID_COMMANDE');
-- geste commercial / correction (négatif = retrait) :
select public.credit_admin_grant('ID_UTILISATEUR', 10, 'bonus');
-- soldes et mouvements :
select * from public.credit_wallets; select * from public.credit_ledger order by id desc limit 50;
```

Arrêt immédiat de la vente : `update public.credit_config set enabled = false where id = 1;` (les soldes sont conservés).

## Vérifié / non vérifié

Vérifié : logique d'argent sur la **vraie base** (transaction annulée) : achat idempotent, débit, remboursements uniques (annulation, échec, échec fournisseur), insuffisance de crédits, mode désactivé refusé, droits (`anon`/`authenticated` sans accès aux tables ni aux fonctions sensibles) ; 13 tests de la fonction `credits` (MAYA simulé), 10 tests du module client, test Chromium de l'écran.

**Non vérifié en réel** : aucun appel à MAYA-PAY (ni création de lien, ni lecture de `mayapay_sms_result`), donc la forme exacte des réponses suit le kit fourni ; ouverture du lien de paiement depuis l'APK (Android peut exiger l'application MAYA-PAY) ; la fonction n'est pas encore déployée.
