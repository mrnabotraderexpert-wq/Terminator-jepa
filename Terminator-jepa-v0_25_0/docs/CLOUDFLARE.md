# Worker Cloudflare — déploiement et API

Le Worker `terminator-jepa` sert **le site statique existant** (`ui/`, inchangé) et l'API `/api/*`. Rien n'est remplacé : seules les routes `/api/*` passent d'abord par le Worker (`run_worker_first`).

## Coût : 0 FCFA
- Plan **Workers Free** (pas de carte requise). Workers AI : 10 000 neurons/jour, au-delà les appels échouent (aucune facturation sur ce plan).
- `STRICT_FREE=true` par défaut. Hugging Face, vidéo et musique sont marqués payants/indisponibles et **jamais appelés**.
- Ne passe pas le compte en « Workers Paid » sans le vouloir : ce serait la seule façon de dépasser le quota gratuit.

## Routes
| Route | Auth | Rôle |
|---|---|---|
| `GET /api/health` | non | `{ok:true}` uniquement (aucune info d'infrastructure) |
| `GET /api/status` | oui | fonctionnalités disponibles (booléens), sans fournisseur ni modèle |
| `GET /api/admin/status` | **admin** | services, coût, disponibilité, limites, présence des secrets. Les non-admins reçoivent 404 |
| `POST /api/chat` | oui | → Edge Function `gemini-chat` (inchangée) |
| `POST /api/agent-run` | oui | → `agent-run` |
| `POST /api/marketing` | oui | → `marketing` (la publication reste refusée) |
| `POST /api/image` | oui | FLUX.1-schnell (Workers AI) → bucket `creations` → URL signée |
| `POST /api/vision` | oui | question sur une image (data URL png/jpeg/webp ≤ 3 Mo) |
| `POST /api/tts` | oui | synthèse vocale MeloTTS → bucket `creations` |
| `POST /api/translate` | oui | traduction (15 langues déclarées dans le code ; **la prise en charge réelle par le modèle n'est pas vérifiée**) |
| `POST /api/stt` | oui | transcription d'un audio (data URL, ≤ 2,5 Mo, mp3/wav/ogg/webm/m4a/flac, contrôle par octets) |

Authentification : en-tête `Authorization: Bearer <jeton Supabase de l'utilisateur>`, vérifié auprès de Supabase Auth. Les écritures de fichiers se font avec le jeton de l'utilisateur (RLS/Storage respectés).

## Variables (publiques, dans `wrangler.jsonc`)
`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `STRICT_FREE`, `ALLOWED_ORIGINS`, `DAILY_LIMIT_PER_USER`, `RATE_LIMIT_PER_MINUTE`, `AI_IMAGE_MODEL`, `AI_VISION_MODEL`, `AI_TTS_MODEL`, `AI_STT_MODEL`, `AI_TRANSLATE_MODEL`.

## Secrets (jamais dans GitHub ni en conversation)
| Où | Nom | Obligatoire | Rôle |
|---|---|---|---|
| Cloudflare (Worker) | `SUPABASE_SERVICE_ROLE_KEY` | non (recommandé) | enregistrer quota (`api_usage`) et historique (`generations`). Sans lui : tout fonctionne, `usage_recorded:false`, et les créations n'apparaissent pas dans Fichiers/Historique |
| Cloudflare (Worker) | `ADMIN_USER_IDS` | non | identifiants Supabase des administrateurs (séparés par des virgules). **Vide = personne n'est admin.** Identifiant : tableau de bord Supabase → Authentication → Users |
| Supabase (Edge Functions) | `GEMINI_API_KEY` | oui pour le chat | clé AI Studio d'un projet **sans facturation** |
| Supabase | `GEMINI_MODEL`, `DAILY_LIMIT_PER_USER` | non | réglages |
| Supabase | `HF_*` | **non — ne pas en ajouter** | HF est payant |

```bash
# Cloudflare (saisie masquée, rien dans l'historique ni dans git)
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
# Supabase : voir les NOMS des secrets (pas les valeurs)
supabase secrets list --project-ref echpzhveriistjhmwmba
```

## Déploiement
1. `npm test` (ou `bash scripts/test_all.sh`) doit être vert.
2. `npx wrangler login` puis `npx wrangler deploy` — ou, si le site est relié à GitHub (Workers Builds), pousse sur la branche suivie ; vérifie que la commande de déploiement est `npx wrangler deploy` et que le nom du Worker est `terminator-jepa` (sinon un second Worker est créé).
3. Vérifier : `curl https://terminator-jepa.mrnabotraderexpert.workers.dev/api/health` → `{"ok":true,...}` et que l'interface charge toujours.
4. Au premier appel image, confirmer les identifiants `@cf/...` dans le catalogue Workers AI (`AI_IMAGE_MODEL`, etc.). Pour la vision, accepter la licence du modèle une fois.
5. Test réel à faire (non fait ici) : se connecter dans l'app → Image → vérifier l'image, la ligne dans Fichiers, `usage_recorded:true`.

## Limites connues (honnêtes)
- Limitation de débit : fenêtre en mémoire **par instance** (meilleur effort). Pour une limite globale, ajouter un binding Rate Limiting `RATE_LIMITER` (le code l'utilise s'il existe) ; non ajouté car non testé.
- Image : seuls `prompt` et `steps` (1–8) sont exposés ; pas de choix de format avec FLUX.1-schnell sur Workers AI.
- `/api/vision` et `/api/tts` : format d'entrée/sortie conforme à la documentation connue mais **jamais exécutés contre le vrai service**.
- Génération asynchrone, vidéo, musique, STT, mémoire contrôlée et orchestration d'agents côté Worker : **non faits** (voir `CHANGELOG.md`).

## Masquage des informations techniques (0.17.1)
- Le Worker ne renvoie que des messages publics (« Veuillez réessayer dans quelques instants. », « Service temporairement indisponible. », etc.). Le texte renvoyé par Gemini, Postgres ou Workers AI n'est jamais relayé ; les codes d'erreur sont neutres. Un test parcourt 10 scénarios d'erreur et refuse tout terme d'infrastructure.
- L'interface convertit aussi toute erreur contenant un terme technique en « Une erreur est survenue. Veuillez réessayer. » (les erreurs réseau sont conservées pour la file hors ligne).
- Le contrôle d'accès admin est **côté serveur** (`ADMIN_USER_IDS`) ; l'écran « Administration » de l'app n'est qu'un affichage.
- Limites : les écrans qui lisent Supabase directement (PostgREST/Storage) sont masqués par l'interface mais pas par le serveur ; la table `model_registry` reste lisible par tout utilisateur connecté (ses lignes ne contiennent pas de secret) ; l'écran Administration est atteignable par tous mais ne montre rien sans droit admin.
