# Audit TERMINATOR JEPA — v0.16.0 → v0.17.0 (19–20 décembre 2026)

Règle : rien n'est « opérationnel » sans preuve. **Réel** = vérifié contre le service réel. **Simulé** = test avec upstream simulé (logique seulement).

## 1. Méthode et limites de l'audit
- Dépôt GitHub non cloné directement : audit fait sur l'archive `Terminator-v0_16_0-a-plat.zip` (77 fichiers).
- Supabase (projet « Terminator jepa », réf. `echpzhveriistjhmwmba`) : audit **en lecture seule** via le connecteur (tables, RLS, buckets, conseillers de sécurité, code des Edge Functions).
- **Non vérifiable depuis cette session** : valeur/présence des secrets (`GEMINI_API_KEY`, `HF_TOKEN`…, par construction on ne lit pas les valeurs), réponses réelles de Gemini, du Worker déployé et de Workers AI (aucun jeton Cloudflare ni compte utilisateur de test, pas d'accès réseau sortant). Pour les secrets : `supabase secrets list` (noms seulement) ou le bouton « Modèles » de l'app (action `health`).

## 2. Inventaire
| Domaine | État | Preuve |
|---|---|---|
| Interface PWA/Capacitor (18 écrans, motion, hors-ligne) | Opérationnelle (UI) | 37 tests Node + test Chromium (phase 10, documenté) |
| Connexion Supabase Auth, Chat Gemini, agents, marketing (brouillon/validation) | **Déployé, jamais prouvé en réel** | Code relu ; `docs/PRODUCTION.md` le dit déjà (« jamais appelées en réel ») |
| Edge Functions `gemini-chat`, `agent-run`, `marketing`, `hf-image` | Actives (v3, v2, v2, v2), `verify_jwt=true` | Liste Supabase. **Code absent du dépôt avant 0.17.0** → archivé dans `supabase/functions/` |
| Image (génération) | **Cassée en pratique** via HF (payant) → remplacée par Workers AI | voir §4 |
| Voix (TTS) | Idem → Workers AI (MeloTTS), non testé en réel | |
| Musique, vidéo | **Absentes** (aucun moteur gratuit vérifié). Plus de requêtes vers HF | |
| Musique locale MusicGen (phase 08) | Code seul ; génération audio non testée (PyTorch/AudioCraft absents) | README |
| Media Studio FFmpeg (phase 09), montage navigateur | Opérationnels (tests + rendu FFmpeg réel) | tests existants |
| Analyse d'image | Absente avant 0.17.0 → route `/api/vision` ajoutée, **non testée en réel** | |
| Reconnaissance vocale (STT) | **Absente** | |
| Clonage vocal, publication réseaux sociaux | Absents / refusés explicitement (501) | |
| Phases 01–07 (JEPA réel, mémoire, planificateur…) | **Absentes** ; écrans « Non branché » / démonstration étiquetée | README |
| Visualisations JEPA | Données de **démonstration** étiquetées | |

## 3. Supabase (lecture seule)
- 15 tables publiques, **RLS activée sur toutes** ; 11 agents ; buckets privés `creations` et `voice-samples`.
- `api_usage`, `generations`, `agent_runs`, `tasks` : lecture propre seulement → écritures **uniquement via service_role** (cohérent avec 0.12.0). Conséquence : le Worker ne peut enregistrer quota/historique que s'il reçoit le secret `SUPABASE_SERVICE_ROLE_KEY` (facultatif, côté serveur uniquement).
- Conseiller de sécurité : 1 avertissement — *protection contre les mots de passe compromis désactivée* (réglage Auth du tableau de bord, gratuit à activer ; je ne l'ai pas modifié).
- **Constat** : les buckets n'ont ni limite de taille ni liste de types MIME. À restreindre (par ex. 10 Mo, image/audio/vidéo) — non modifié sans ton accord.
- Aucune migration, aucun secret, aucune fonction Supabase n'a été modifié.
- Constat Edge Functions : la clé `service_role` n'est utilisée que côté serveur (correct) ; CORS `*` (acceptable car jeton requis) ; quota par comptage (bon) mais sans limite de débit ; les erreurs Gemini sont renvoyées avec le message amont.

## 4. Hugging Face — conclusion (vérifiée dans la doc le 19/12/2026)
- **Plus aucun crédit gratuit** pour les comptes gratuits : les appels renvoient HTTP 402 tant que des crédits ne sont pas achetés (PRO : 2 $/mois inclus). Au-delà, paiement à l'usage.
- `hf-inference` est surtout du CPU (classification, embeddings…) ; FLUX.1-schnell y figure mais en paiement. Aucun des trois modèles candidats (`FLUX.1-schnell`, `Kokoro-82M`, `musicgen-small`) n'est utilisable gratuitement via l'API.
- Seule voie gratuite : ZeroGPU Spaces (5 min/jour), non automatisable proprement ici.
- **Décision** : HF désactivé (`cost: paid` dans le registre du Worker, jamais appelé). La fonction `hf-image` est conservée mais l'interface ne l'appelle plus. Ne jamais acheter de crédits : si tu en achetais un jour, `hf-image` les consommerait.

## 5. Gemini
- `gemini-3.5-flash-lite` figure parmi les modèles gratuits de l'offre gratuite selon la source consultée (28/11/2026) ; Google ne publie pas de limites exactes ici (voir la console AI Studio).
- **Condition** : la clé doit venir d'un projet Google **sans facturation activée**, sinon l'usage devient payant. Non vérifiable depuis le Worker : marqué `conditional` dans `/api/status`.
- Offre gratuite : les données peuvent servir à l'amélioration des produits Google (à vérifier dans leurs conditions) — évite d'y mettre des données sensibles.
- Aucun basculement automatique vers un fournisseur payant n'existe dans le code.

## 6. Cloudflare Workers AI (nouvelle voie gratuite)
- Plan Workers Free : 10 000 neurons/jour ; au-delà « les opérations échouent » (pas de facturation sur ce plan). Passer au plan payant est une décision manuelle.
- Coût indicatif : FLUX.1-schnell ≈ 4,8 neurons par tuile 512×512 et 9,6 par étape (doc officielle).
- Pas de modèle de **musique** ni de **vidéo** au catalogue.
- Les identifiants `@cf/...` des modèles ne figurent pas sur les pages consultées : ils sont dans `wrangler.jsonc` (variables) et **à confirmer dans le catalogue au déploiement**. Le modèle de vision exige d'accepter une licence une fois.

## 7. Problèmes de sécurité relevés
| Gravité | Constat | Traitement |
|---|---|---|
| Moyenne | Code des Edge Functions hors dépôt (non reproductible) | Archivé dans `supabase/functions/` |
| Moyenne | `hf-image` peut consommer des crédits HF achetés | UI ne l'appelle plus ; à désactiver côté Supabase si tu veux (non fait) |
| Moyenne | Buckets sans limite de taille/type | Recommandation, non modifié |
| Faible | Mots de passe compromis non bloqués (Auth) | À activer dans le tableau de bord |
| Faible | Pas de limitation de débit sur les Edge Functions | Le Worker en ajoute une (par instance) |
| Info | Clé `sb_publishable_...` dans `ui/config.js` | Publique par conception ; la sécurité repose sur Auth + RLS |

## 8. Tests
| Suite | Avant | Après | Nature |
|---|---|---|---|
| Python phases 08–09 | OK | OK | réels (FFmpeg) |
| Node phase 10 (UI) | 37/37 | 37/37 | réels pour la logique, navigateur dans une exécution séparée documentée |
| Node Worker + routage UI | — | 32/32 | **simulés** (Supabase, Workers AI) — pas une validation de production |
| Contrôle de sécurité du dépôt (aucun JWT service_role / clé privée dans `ui/`) | — | OK, vérifié par mutation | réel (analyse de fichiers) |
| Compatibilité Android réelle, APK | — | **non testés** | |

## 9. Addendum du 20/12/2026 — preuves tirées du projet réel (lecture seule)
- **Chat Gemini : fonctionne.** `api_usage` : 6 appels `gemini-3.5-flash-lite` réussis (19/12, 21:08→22:21 UTC) et 1 échec antérieur ; journaux : `gemini-chat` POST 200.
- **Génération d'images : aucune trace de réussite.** Tables `generations` et `api_usage` (HF) : 0 ligne. Journaux des Edge Functions : `hf-image` POST **500** les 20/12 à 00:22 et 00:36 UTC ; un seul POST 200 (19/12, 22:20), probablement l'action `health` (aucune génération enregistrée). Le 500 correspond, dans le code, à un secret HF absent, un échec d'insertion ou un échec de stockage. Si l'image fonctionnait ailleurs (autre Worker, autre projet), ce n'est pas visible ici : merci de me dire où.
- Un seul utilisateur (`auth.users` = 1) ; 8 messages, 4 conversations, 2 exécutions d'agents.
- `profiles` n'a pas de colonne de rôle : l'administration repose donc sur `ADMIN_USER_IDS` (Worker).
