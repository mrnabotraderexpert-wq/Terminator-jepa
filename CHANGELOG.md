## 0.36.0 — Images offertes (Worker)
- 4 images par 24 h sur /api/image, décompte en base ; déploiement du Worker requis.

## 0.35.0 — Bonus musique quotidien
- Décompte côté serveur, plafond global 0,50 $/jour, carte sur l’accueil.

## 0.34.0 — Accueil et administration rangés
- Globe recentré sous le titre ; réglages admin obsolètes retirés ; sections repliables.

## 0.33.0 — Studio Avatar
- Portrait + audio (30 s max) vers vidéo parlante, Kling AI Avatar v2 Standard (0,0562 $/s), payé en crédits.
- Migration 20261221070000 non testée sur PostgreSQL ; aucun appel fal.ai réel.

## 0.32.0 — Studio Voix payant (fal.ai, MiniMax Speech-02 HD)
- Le Studio Voix n'utilise plus Hugging Face : il passe par la file payante existante (crédits, réservation, remboursement idempotent, plafonds du jour). Aucun second système de portefeuille.
- Modèle : `fal-ai/minimax/speech-02-hd`, 0,10 $ par 1 000 caractères (fiche fal.ai, 21/12/2026 ; une page tierce indique 0,05 $, non retenu). Prix calculé par tranche de 1 000 caractères entamée (prudent), coût confirmé avant l'envoi.
- Réglages proposés = ceux documentés par fal.ai : 17 voix, vitesse 0,5–2, émotion, langue (dont le français). Texte limité à 5 000 caractères. Le nombre de caractères est mesuré par le serveur, jamais lu depuis le client.
- Migration `20261221060000_voice_studio.sql` : type « voice » (gen_jobs, gen_limits, gen_paid_log, generations), `gen_enqueue`, `gen_paid_reserve`, `credit_cost`, `ai_studio_info` (nouveau paramètre `p_chars`). La contrainte de longueur de prompt de gen_jobs/generations est remplacée par ≤ 5 000.
- NON proposé : bambara et sonrhai/songhaï (aucune confirmation chez fal.ai), clonage vocal (profil + consentement conservés ; synthèse clonée toujours « non disponible » faute de modèle vérifié par un essai réel).
- NON vérifié par un appel réel : le français et l'émotion sur ce modèle (présents dans le schéma fal.ai), la durée de génération, la taille réelle des fichiers. Migration à appliquer sur Supabase et gen-paid à redéployer avant usage.
- Tests : 181 automatiques (dont 3 nouveaux UI/adaptateur) + tests/sql/voice_studio.sql rejoué sur PostgreSQL 16 avec schéma minimal reconstitué.

## 0.31.1 — Diagnostic de l’envoi à fal.ai (gen-paid v9, déployée le 2026-12-21)
- gen-paid : un échec d'envoi à fal.ai est désormais noté dans les journaux serveur avec un code court (fal_401, fal_not_configured…), sans clé ni contenu. Aucun changement de comportement pour l'utilisateur.
- Déployée en production (verify_jwt inchangé : désactivé, comme la v8).

## 0.31.0 — Phase 7 : Télécharger, Partager et bibliothèque (Renommer, Supprimer, filtres)
- Télécharger : le fichier est récupéré puis enregistré avec un vrai nom et la bonne extension (png, mp4, mp3…), au lieu d'un simple lien qui expire en 1 h.
- Partager : envoie le fichier lui-même quand l'appareil le permet ; sinon un message l'indique (plus de lien temporaire partagé).
- Page Fichiers : filtres Tout / Images / Vidéos / Musiques / Voix, nom affiché (titre choisi, sinon début de la description), Renommer, Supprimer avec confirmation.
- Base : migration 20261221050000_generations_rename (colonne title ≤ 80 caractères ; seule cette colonne est modifiable, sur ses propres lignes).
- Tests : library.test.mjs (6) + files_browser.py (filtre, téléchargement, renommer, refus, suppression).

## 0.30.0 — Phase 6 : variantes multiples dans le Studio Image

- Studio Image : choix du **nombre d'images** (1 à 4 variantes). Pour 2 variantes ou plus, l'application affiche le **coût total en crédits** (prix unitaire affiché × nombre) et demande une confirmation avant tout envoi ; refus = rien n'est lancé, le texte reste en place.
- Une variante = une tâche indépendante (débit, remboursement en cas d'échec, suivi et quotas comme une image seule) ; aucun nouveau calcul de prix côté application. Si une variante est refusée (crédits insuffisants, limite du jour), l'application l'annonce (« 2 images sur 3 lancées ») et les images déjà lancées continuent. Hors connexion, les variantes restantes sont gardées sur l'appareil.
- Les variantes utilisent la même image de référence si elle est choisie. Chaque génération tire sa propre graine : les résultats diffèrent. Aucune graine n'est forcée.
- Base : migration `image_variants_limits` appliquée (vérifiée en lecture) : limites par défaut du Studio Image portées à **20 images par jour et par utilisateur, 4 en cours** (valeurs ajustables, à valider). La limite de dépense du jour (budget) reste celle de « Gestion payante ».
- Aucune modification de la fonction `gen-paid` (toujours version 8).
- Tests : 177 Node, `tests/phase10/image_browser.py` (variantes : confirmation, refus, échec partiel) et `video_image_browser.py` passent. Anciens tests navigateur (`browser_smoke`, `credits_browser`, `montage_browser`, `gestion_browser`) : même état qu'avant, non relancés cette fois.
- Non testé en réel : aucun appel à fal.ai.

## 0.29.0 — Phase 5 : image de référence dans le Studio Image (image vers image)

- Studio Image : bouton **« + Image de référence »** (JPEG, PNG ou WebP, 10 Mo max, réduite à 1280 px sur l'appareil), avec aperçu, **Remplacer** et **Supprimer**. Avec une image, la description devient une consigne de transformation (« transforme en aquarelle »). Le format 1:1, 16:9 ou 9:16 reste choisi par l'utilisateur. Une seule image de référence : le modèle n'en accepte pas plusieurs.
- Nouveau modèle fal.ai FLUX.1 Kontext [dev] (`fal-ai/flux-kontext/dev`), affiché « T-Jepa Image (référence) ». Tarif relevé sur la page du fournisseur le 21/12/2026 : **0,025 $ par mégapixel de sortie** (soit 8 fois le texte vers image). Paramètres : `prompt`, `image_url`, `resolution_mode` (ratio fixé), `num_inference_steps` 28, `guidance_scale` 2,5, 1 image, JPEG, contrôle de sécurité actif.
- Le modèle est choisi par le serveur selon la présence de l'image (comme pour la vidéo) ; même règle de sécurité : chemin `<id utilisateur>/ref/<uuid>.jpg|png|webp` existant, lien signé de 1 h pour fal.ai.
- **Prix en crédits non inventé** : nouveau champ « Coût d'une image avec image de référence » dans « Gestion payante ». Vide = référence indisponible (le Studio Image texte reste utilisable si son prix est saisi). Si les règles de prix (taux, valeur du crédit, marge) sont remplies, le prix est calculé depuis le tarif.
- Base : migration `image_reference` (colonnes `credit_config.image_ref_credits` et `gen_paid_config.image_ref_cents`, modèle et tarif, `ai_pick_model`, `credit_cost`, `gen_enqueue`, `gen_paid_reserve`, `ai_studio_info`, `admin_set_credits`, `admin_overview`), testée sur la vraie base dans une transaction annulée puis **appliquée**. Réserve de dépense par image de référence : 5 centimes (2 mégapixels, par prudence).
- Fonction `gen-paid` **déployée (version 8)**, relue après déploiement : identique au dépôt.
- Tests : 177 Node + `tests/phase10/image_browser.py` (texte et référence) + `video_image_browser.py` (Chromium, réseau simulé). Python : 15 réussis (`PYTHONPATH=src`).
- **Non vérifié** : la taille réelle de sortie avec `resolution_mode` fixé (si elle dépasse 1 mégapixel, le coût réel serait plus haut que le tarif enregistré) ; aucun appel réel à fal.ai ; la licence du modèle Kontext [dev] n'est pas précisée sur la page du fournisseur (seule la mention « Commercial use » apparaît) : à confirmer avant commercialisation.
- Pas encore : plusieurs images de référence, variantes multiples, choix entre plusieurs modèles, résolution et qualité, instructions négatives.

## 0.28.0 — Phase 4 : Studio Image (texte vers image)

- Studio Image : texte vers image avec **style** (libre, photo, illustration, affiche, logo) et **format** (1:1, 16:9, 9:16). Une image par demande. Le nom « T-Jepa Image » et le prix en crédits s'affichent avant le lancement ; le bouton est bloqué tant que le prix n'est pas configuré.
- Modèle fal.ai FLUX.1 schnell, 0,003 $ par mégapixel (tarif relevé sur la page du fournisseur le 21/12/2026). Les trois formats font au plus 1 mégapixel, soit 0,003 $ par image.
- **Prix en crédits non inventé** : champ « Coût d'une image » dans « Gestion payante » ; vide = Studio Image indisponible (erreur `price_not_set`). À saisir par l'administrateur, comme le taux dollar/FCFA, la valeur d'un crédit et la marge.
- Base : migrations `image_studio` et `admin_image_credits` (archivées dans `supabase/migrations/`), testées sur la vraie base dans une transaction annulée puis **appliquées**. Limites par défaut ajoutées (à valider) : 10 images/jour/utilisateur, 2 en cours, réserve de 1 centime par image.
- Fonction `gen-paid` **déployée (version 7)** ; le code du dépôt est identique au code déployé.
- Tests : 175 Node + `tests/phase10/image_browser.py` (Chromium, réseau simulé) + `video_image_browser.py`. Python : 15 réussis (avec `PYTHONPATH=src`).
- Connus : `browser_smoke`, `credits_browser`, `montage_browser` (délai dépassé) et `gestion_browser` (échec) échouent de la même façon sur le zip 0.27.0 d'origine — ils ne viennent pas de cette version.
- Non testé en réel : aucun appel à fal.ai avec une vraie clé pour générer une image. Pas encore : images de référence (+), image vers image, variantes multiples, choix entre plusieurs modèles.
- Reconstruction : le code client de cette version a été refait au-dessus de 0.27.0 après la perte de l'espace de travail précédent ; la base et la fonction déployées n'ont pas été touchées.

## 0.27.0 — Phase 3 : image de départ pour la vidéo

- Studio Vidéo : bouton **« + Image de départ »** (JPEG, PNG ou WebP, 10 Mo max, réduite à 1280 px sur l'appareil), avec aperçu, **Remplacer** et **Supprimer**. L'image est envoyée dans le dossier privé de l'utilisateur (`creations/<id>/ref/`) ; le format « Comme l'image de départ » apparaît seulement quand une image est choisie.
- Nouveau modèle fal.ai « image vers vidéo » (Wan 2.2 5B, 0,15 $ par vidéo, tarif et paramètres relevés sur la page du fournisseur le 21/12/2026), affiché « T-Jepa Vidéo (image) ». Le modèle est choisi par le serveur selon la présence de l'image ; prix en crédits et coût enregistré viennent du même calcul que le débit.
- Sécurité : le serveur n'accepte qu'un chemin de la forme `<id de l'utilisateur>/ref/<uuid>.jpg|png|webp` qui existe réellement ; la fonction `gen-paid` crée un lien signé de 1 h pour fal.ai (clé jamais côté Android). Musique : image refusée.
- Base : migration `video_start_image` (colonne `ai_models.input_kind`, fonction `ai_pick_model`, `ai_studio_info(…, p_with_image)`, `credit_cost` et `gen_enqueue` adaptés), testée sur la vraie base dans une transaction annulée puis **appliquée**.
- Fonction `gen-paid` modifiée et **déployée (version 6)**. Tests : 165 Node + 5 Python + `tests/phase10/video_image_browser.py` (Chromium, réseau simulé).
- Non testé en réel : aucun appel à fal.ai avec une vraie image.

## 0.26.0 — Phase 2 : formulaires des studios Musique et Vidéo

- Studio Musique : choix **Instrumental / avec paroles** (champ paroles, 1 000 caractères max), transmis au modèle (paramètre `lyrics`, vérifié sur la page du fournisseur le 21/12/2026).
- Studio Vidéo : choix du **format** 16:9, 9:16 ou 1:1 (déjà géré côté serveur, désormais accessible).
- Les deux formulaires affichent le **nom commercial du modèle** (ex. « T-Jepa Musique ») et le **prix exact en crédits** qui sera débité (nouvelle fonction `ai_studio_info`, même calcul que le débit). Aucun nom de fournisseur ni tarif en dollars n'est exposé.
- Migration `studio_info` appliquée et testée sur la vraie base (utilisateur simulé, transaction annulée).
- Fonction `gen-paid` modifiée (paroles) : **à redéployer**. Tests : suite complète.
- Pas encore fait : choix entre plusieurs modèles (un seul modèle actif par studio aujourd'hui), image de départ, images/voix/avatar/retouche/3D, Réalisateur IA.

## Phase 1 — Catalogue de modèles, tarifs et marge

- Migration `ai_catalog` : tables `ai_providers`, `ai_models`, `ai_model_pricing`, `ai_pricing_config`, `generation_costs`. Deux modèles fal.ai déjà utilisés : ACE-Step (0,0002 $ par seconde) et Wan 2.2 5B texte vers vidéo (0,15 $ par vidéo), tarifs relevés sur les pages du fournisseur le 21/12/2026.
- Prix en crédits calculé depuis le tarif réel, le taux dollar/FCFA, la valeur d'un crédit et la marge : **aucune valeur inventée**, ces trois règles restent vides tant que l'administrateur ne les saisit pas ; les coûts en crédits actuels restent utilisés d'ici là.
- Refus si le modèle est désactivé ou si la marge minimale n'est pas respectée. Coût estimé, revenu et marge enregistrés pour chaque création.
- Écran « Gestion payante » : section « Modèles et tarifs » (activer un modèle, changer un tarif avec sa source, règles de prix, bilan sur 7 jours).
- Limite connue : le coût réel facturé par le fournisseur n'est pas relu ; le coût enregistré est une estimation à partir du tarif.
- **Migration non appliquée** tant que l'administrateur ne l'a pas demandé.

## 0.25.1 — Refonte visuelle TERMINATOR JEPA

- Identité visuelle plus sobre et professionnelle, avec palette nuit violet/bleu.
- Écran d’accueil simplifié et accès rapide aux studios existants.
- Navigation inférieure ramenée à quatre rubriques : Accueil, Créer, Bibliothèque et Profil.
- Nouvel écran de sélection des studios, sans exposer de fonctions non implémentées.
- Nouveau logo T, icônes Android/PWA et animation de démarrage en CSS, avec respect des préférences de réduction des animations.
- Cache hors ligne versionné et mis à jour pour les nouveaux fichiers d’interface.

## 0.25.0
- **Écran « Gestion payante »** réservé à l'administrateur (`oumarmahamanenabo@gmail.com`) : activer le mode payant, les crédits et MAYA-PAY, régler budgets, limites, coûts et packs, approuver les paiements à vérifier, offrir/retirer des crédits. Droit vérifié dans la base (`app_admins`, `is_admin()`, fonctions `admin_*`) ; migration `admin_console` testée sur la vraie base dans une transaction annulée (compte réel reconnu, tous les autres refusés). **Pas encore appliquée.**
- Tests : 159 Node + 3 tests Chromium (crédits, gestion).

## 0.24.0
- **Crédits payés avec MAYA-PAY** (`docs/CREDITS-MAYA.md`), **éteints par défaut** : achat de packs par Orange Money / Moov Money (lien créé côté serveur, confirmation par SMS lue chez MAYA-PAY), solde par utilisateur, historique, écran « Crédits », ligne de solde et coût sur les écrans Vidéo et Musique.
- Base : migration `credits_maya` (config, packs, portefeuilles, commandes, journal ; `gen_enqueue` débite les demandes payantes ; remboursement automatique unique par déclencheur). Testée sur la vraie base dans une transaction annulée ; **pas encore appliquée**.
- Nouvelle Edge Function `credits` (`buy`, `check`) ; **pas encore déployée**. Commande « à vérifier » : crédit manuel via `credit_order_approve`.
- Tests : 152 Node (13 + 10 nouveaux) + `tests/phase10/credits_browser.py`. **Non testé en réel : aucun appel à MAYA-PAY.**

## 0.23.0
- **Connecteurs sur validation** (e-mail, Telegram, Slack) : nouvelle section « Actions à valider » dans l'écran Automatisation, avec le contenu exact avant approbation, et formulaire « Préparer un envoi ». Un agent peut demander une action (bloc extrait par `agent-tick`, redéployé en version 2) ; rien ne part sans approbation. Clés uniquement dans les secrets Supabase. Voir `docs/CONNECTEURS.md`.
- Base : migration `agent_actions` appliquée sur le projet (table en lecture seule pour l'application, fonctions `action_create`, `action_decide`, `action_cancel`, et `action_propose`, `action_claim`, `action_finish` réservées à `service_role`). Testée sur la vraie base dans une transaction annulée.
- Nouvelle Edge Function `connector-run` (déployée) : n'exécute que les actions approuvées, une seule fois, quotas par connecteur, journaux sans contenu ni adresse de fournisseur.
- Migration `knowledge_library` (extension `vector`, tables `knowledge_docs` et `knowledge_chunks`, fonction `match_chunks`) appliquée sur le projet et archivée ici. **Aucune route Worker ni écran ne l'utilise encore** : la bibliothèque de connaissances n'est pas construite.
- Tests : 129 Node + `tests/phase10/actions_browser.py` (Chromium). **Non testé en réel : aucun envoi vers un fournisseur (aucun secret créé), ni le modèle produisant un bloc d'action.**

## 0.22.0
- **Musique jusqu'à 3 min 45 s** (10 s, 30 s, 1, 2, 3 min, 3 min 45 s). Jusqu'à 30 s : GPU gratuit comme avant. Au-delà : obligatoirement la génération payante à l'usage (le GPU gratuit est limité à 30 s par son modèle), jamais de repli silencieux vers le gratuit. Si le payant est éteint, l'application refuse clairement les durées > 30 s. Migration `music_long_duration` appliquée et testée sur la base (transaction annulée) ; Edge Function `gen-paid` redéployée avec le plafond à 225 s.
- Coût : environ 4,5 cents pour 225 s au tarif public du modèle ; la réserve de 5 cents par morceau la couvre. **Le mode payant reste éteint par défaut** (budget à 0) et n'a jamais été testé avec un vrai appel au fournisseur.

## 0.21.0
- **Écran Automatisation** (`#/automatisation`, aussi accessible depuis « Centre des agents » et « Plus ») : lancer une mission (l'agent principal planifie, les agents travaillent, réponse finale), confier une tâche à un agent précis, planifier des tâches récurrentes (toutes les heures à chaque semaine), voir les étapes de chaque mission, approuver / rejeter les résultats, annuler, suspendre, lancer maintenant ou supprimer une planification. Quotas et validations affichés, rafraîchissement automatique toutes les 10 s.
- **Correction critique de l'automatisation** : le cron appelait `agent-tick` chaque minute mais `service_role` n'avait pas le droit d'exécuter `agent_claim`, `agent_complete`, `agent_plan_apply` et `agent_fail` (erreur `claim_failed`, aucune tâche ne démarrait). Migration `agent_service_role_execute_grants` appliquée sur le projet. Vérifié en réel : plan, étapes des agents créatif et analyste, réponse finale, puis attente de validation humaine.
- **Icône de l'APK** : nouveau logo (T + JEPA) en icônes Android à toutes les densités (carrée arrondie, ronde, couche adaptative), écrans de démarrage, icônes web (192, 512, maskable, Apple). Le workflow APK copie désormais `android-res/` dans le projet Android (étape qui manquait : l'icône n'était jamais appliquée) et vérifie la copie.
- Tests : 116 Node (dont les tests `agent-tick`, jusque-là hors de `npm test`) + test Chromium `tests/phase10/automation_browser.py`. **Non testé en réel : la compilation de l'APK** (le workflow n'a pas encore été exécuté sur GitHub).

## 0.20.0
- Robot 3D animé en WebGL (démarrage et accueil), repli automatique sans WebGL.
- Retrait des données de démonstration et des écrans non reliés.
- Code livré sans commentaires.

# Changelog

## 0.19.0
- **GPU payant à l'usage, prêt mais ÉTEINT par défaut** (`docs/GPU-PAYANT.md`) : nouvelle Edge Function `gen-paid` (fal.ai : Wan 2.2 5B pour la vidéo, ACE-Step pour la musique, modèles permissifs en amont) branchée derrière la même file `gen_jobs`. Modes `fallback` (payant seulement si aucun GPU gratuit) et `always` ; budget par 24 h, plafonds par utilisateur, coût réservé avant l'envoi puis annulé en cas d'échec ; webhook relu chez fal (contenu jamais cru) + vérification « check » de l'app comme filet ; annulation répercutée chez fal.
- Application : `ui/gen.js` envoie, vérifie et annule côté payant ; textes sans fournisseur ni prix ; barre de progression indéterminée quand le GPU payant ne donne pas de progression.
- Base : migration `gen_paid_hardening_and_queue_info` (droits `anon`/`authenticated` retirés sur les tables payantes et workers ; `gen_queue_info` expose `paid_mode`). Moteur d'argent (`gen_paid_*`, `gen_enqueue`, `gen_reap`) testé sur la vraie base dans une transaction annulée. Instantané de la migration précédente : `supabase/migrations/`.
- Code des Edge Functions `gen-worker` (déployée en 0.18.0 mais non archivée) et `gen-paid` ajouté à `supabase/functions/`.
- Tests : 10 nouveaux (fonction `gen-paid`), 4 nouveaux (application). **Non testé en réel : aucun appel à fal.ai** (voir le premier essai à 1 $ dans la doc). Non construit : crédits / abonnements clients.

## 0.18.0
- **Vidéo et musique IA sur GPU gratuits externes** (Kaggle, Colab), sans serveur personnel ni paiement : file d'attente Supabase (`gen_jobs`, `gen_workers`, `gen_limits`), fonctions `gen_enqueue` / `gen_poll` / `gen_cancel` (nouvelles), Edge Function `gen-worker` réservée aux GPU (jeton haché, aucun accès SQL ni clé service_role).
- Application : les écrans Vidéo et Musique envoient dans la file, affichent position, progression, annulation, quotas et disponibilité des GPU, reprennent le suivi après fermeture ; résultat dans Fichiers. Nouveau module `ui/gen.js` (+ `rpc` dans `api.js`). `cancelGen` et les autres actions renvoient toujours une promesse rejetée (jamais une exception synchrone).
- Worker Python `gpu-worker/` (CogVideoX-2b, MusicGen small) et carnet autonome `kaggle/terminator-gpu-worker.ipynb` ; arrêt automatique sans demande pour préserver le quota gratuit.
- Documentation : `docs/GPU-GRATUIT.md` (options vérifiées, mise en route, limites). 26 tests Python worker + 6 tests Node file ; suite complète verte.
- **Non testé en réel** : modèles sur GPU, appel Internet de `gen-worker`, envoi du fichier (premier essai Kaggle à faire).

## 0.17.2
- Écran Chat : la zone de saisie ne recouvre plus les images (défilement automatique vers le dernier message, y compris après chargement de l'image, et à l'ouverture du clavier).
- Boutons du chat sur une seule ligne (« Image » remplace « Créer une image », libellé d'accessibilité conservé).
- Image du chat limitée à 55 % de la hauteur d'écran ; marge sous l'en-tête au défilement.
- **Voix dans le chat** : bouton micro (dictée → `/api/stt`), « Écouter » sur chaque réponse (`/api/tts`, français), « Traduire… » (`/api/translate`). Aucun de ces trois appels n'a été testé en réel (modèles Workers AI non vérifiés).
- **Image et PDF dans le chat** (bouton « 📎 Fichier ») : nouvelle route Worker `/api/ask` (routeur hybride) → Edge Function `gemini-multimodal` (Gemini, clé côté Supabase, déployée sur le projet « Terminator jepa »). Images : secours automatique vers Workers AI si Gemini échoue ; PDF : aucun secours. Avertissement avant chaque PDF (service gratuit pouvant réutiliser les données). Le fichier n'est pas conservé, seulement la question et la réponse. 4 nouveaux tests Worker (82 au total). **Aucun appel réel Gemini n'a été fait** (Supabase et Gemini simulés dans les tests).
- **Étape 2 — Historique et mémoire** : l'Historique liste désormais les conversations (recherche par titre et contenu, « Reprendre » une conversation dans le chat, suppression avec confirmation) en plus des créations ; bouton « Retenir » sur les messages du chat (enregistre dans la mémoire, 500 caractères max) ; note sur la limite des 15 mémoires récentes utilisées par le chat ; l'erreur brute d'une création échouée n'est plus affichée. Aucune migration : les règles RLS existantes suffisent. Recherche par mots-clés uniquement (la recherche sémantique viendra avec les embeddings, étape 3). 85 tests.
- Non testé sur Android : à vérifier avec une nouvelle capture.

## 0.17.1
- **Masquage des détails techniques** : messages publics uniquement (Worker et interface), codes d'erreur neutres, texte amont jamais relayé ; `/api/health` réduit à `{ok:true}` ; `/api/status` sans fournisseur ni modèle.
- **Administration côté serveur** : `/api/admin/status` réservé aux identifiants de `ADMIN_USER_IDS` (404 sinon) ; l'écran « Gestion des modèles » devient « Administration » et n'utilise plus `hf-image` ni les secrets en clair.
- Nouvelles routes Worker : `/api/translate`, `/api/stt` (modèles non testés en réel). **Pas encore d'écran dans l'app** pour ces routes ni pour `/api/vision`.
- Tests : 38 UI + 37 Worker/routage. Comportement modifié volontairement : l'erreur serveur n'est plus affichée brute.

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


## v0.25.2 — Suppression du GPU gratuit externe

- Suppression du worker Python Kaggle/Colab, du notebook, de l’Edge Function `gen-worker`, de ses tests et de sa documentation dédiée.
- Les nouvelles générations vidéo et musique sont routées exclusivement vers `gen-paid` ; aucun repli gratuit n’est prévu.
- Ajout de la migration `20261220240000_remove_free_gpu_backend.sql` pour révoquer les workers externes historiques, arrêter les anciennes tâches gratuites et imposer le mode payant.
- Conservation du worker fal-paid, de la file de génération, des crédits, des remboursements et du worker Cloudflare générique.
- La migration Supabase doit encore être appliquée sur le projet distant et `gen-paid` doit être déployée/validée avant toute mise en production.
