# Connecteurs : envois sur validation

Principe : un agent (ou toi) prépare une action, elle apparaît dans **Automatisation → Actions à valider** avec son contenu exact, et ne part qu'après ton approbation. Les clés restent dans les secrets Supabase ; l'application n'en contient aucune.

## Fonctionnement
1. L'agent termine sa tâche et, si la consigne demande explicitement un envoi, ajoute un bloc d'action. Le bloc est retiré du texte du résultat et devient une ligne « À valider ». Tu peux aussi en créer une toi-même (« Préparer un envoi »).
2. **Approuver et envoyer** : la base enregistre l'approbation (`action_decide`), puis l'application appelle la fonction `connector-run`. Elle refuse toute action qui n'est pas au statut « approuvée ».
3. Envoi au plus une fois : une action n'est jamais réessayée automatiquement. En cas d'échec, il faut en créer une nouvelle.
4. Une demande non validée expire après 3 jours.

## Limites (par utilisateur)
10 actions en attente ; 30 demandes par 24 h ; 10 e-mails et 30 messages Telegram ou Slack envoyés par 24 h.

## Secrets à créer (Supabase → Edge Functions → Secrets)
| Connecteur | Secrets | Remarque |
|---|---|---|
| E-mail (Resend) | `RESEND_API_KEY`, `EMAIL_FROM` | Vérifie sur le site du fournisseur les conditions de l'offre gratuite (souvent : domaine à valider pour écrire à des tiers). Non vérifié ici. |
| Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Bot créé avec @BotFather ; l'identifiant du chat est numérique. Le chat est fixé par le secret : un agent ne peut pas en choisir un autre. |
| Slack | `SLACK_WEBHOOK_URL` | URL de « Incoming Webhook » (`https://hooks.slack.com/services/...`). Toute autre adresse est refusée. |

Tant qu'un connecteur n'a pas ses secrets, l'approbation reste enregistrée et l'application affiche « Ce connecteur n'est pas encore activé » ; l'action peut être envoyée plus tard avec « Envoyer maintenant ».

## Sécurité
- L'agent ne fournit que le contenu. Telegram et Slack : destination imposée par les secrets. E-mail : le destinataire est choisi par l'agent mais visible avant approbation ; texte brut uniquement (pas de HTML).
- Les consignes des agents leur interdisent d'inventer une adresse e-mail. Le résultat d'un agent peut néanmoins contenir une erreur : relis toujours le destinataire.
- Les droits d'exécution des fonctions sensibles (`action_propose`, `action_claim`, `action_finish`) sont réservés au rôle `service_role` ; l'application ne peut écrire dans `agent_actions` que par `action_create`, `action_decide` et `action_cancel`.
- Les journaux ne contiennent que le nom du connecteur et le code HTTP, jamais l'adresse du fournisseur ni le contenu.

## Non branché, et pourquoi
- **Recherche web** : le résultat devrait revenir dans la boucle de l'agent, ce qui demande une conception à part ; une clé d'un service de recherche est aussi nécessaire.
- **Agenda / Google Drive** : exige une connexion OAuth Google (écran de consentement, jetons par utilisateur).
- **Réseaux sociaux** : chaque plateforme impose sa validation officielle.
- **WhatsApp** : API Business soumise à validation et à tarification ; incompatible avec la règle zéro FCFA.
- **Webhook libre** : une adresse choisie par un agent permettrait d'exfiltrer des données ; non retenu.

## Tests
- Base : scénarios exécutés sur le projet réel dans une transaction annulée (création, validation du contenu, double décision, doublon de claim, rejet, expiration, annulation, autre utilisateur, plafond, droits).
- Code : `tests/connector-run`, `tests/agent-tick`, `tests/phase10/automation.test.mjs`, `tests/phase10/actions_browser.py` (Chromium).
- **Non testé en réel** : aucun envoi vers Resend, Telegram ou Slack (pas de secrets), et le modèle n'a pas encore été observé en train de produire un bloc d'action.
