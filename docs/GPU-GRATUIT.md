# Vidéo et musique IA sur GPU gratuits externes (v0.18.0)

Objectif : demander une vidéo ou une musique depuis TERMINATOR JEPA, la faire générer sur un GPU **gratuit** que tu ne possèdes pas, et récupérer le résultat automatiquement — sans serveur, sans carte bancaire, sans crédit payant.

## Ce qui a été vérifié (recherche)

| Option | Verdict |
|---|---|
| API Veo (vidéo) et Lyria (musique) de Google | **Pas de palier gratuit** dans l'API Gemini → exclues. |
| Hugging Face ZeroGPU / Spaces | Compte gratuit : environ 5 min de GPU par jour, résumé d'une comparaison tierce. Trop court pour une vidéo → non retenu. |
| Cloudflare Workers AI (déjà utilisé pour image et voix) | Pas de modèle vidéo ni musique adapté → non utilisé pour cela. |
| **Kaggle Notebooks** | **Retenu.** GPU T4×2 ou P100, environ 30 h par semaine, session de 12 h maximum, **aucune carte bancaire**, vérification du téléphone par SMS requise. Chiffres donnés par des guides tiers (novembre 2026) : ton propre quota est affiché dans Settings. |
| Google Colab gratuit | Secours : même carnet, mais GPU non garanti et sessions plus courtes. |

Crédits d'essai ≠ gratuité : aucune option à crédits d'essai n'est utilisée.

## Architecture

```
APK ──(connexion Supabase)──► gen_enqueue ──► file gen_jobs (Supabase)
                                                   ▲   │ réservation (bail de 5 min)
GPU gratuit (Kaggle) ── Edge Function gen-worker ──┘   ▼
   génère → envoie le fichier dans TON dossier « creations » → conclut
APK ◄── suivi (gen_poll) + lien signé 1 h ◄── aussi dans « Fichiers » / « Historique »
```

Sécurité : le GPU n'a **jamais** la clé service_role ni d'accès SQL. Il possède seulement un jeton `tjw_…` (stocké haché en base, révocable) qui lui permet de réserver une demande, signaler sa progression, envoyer le fichier **dans le dossier du propriétaire de la demande**, et conclure.

## Files d'attente, quotas, délais, pannes (déjà en base, testés)

- Limites par utilisateur et par 24 h : vidéo 3, musique 6 ; 2 demandes actives maximum par type (table `gen_limits`, modifiable).
- Une demande attend **24 h au plus** un GPU, puis passe en « expirée » avec un message clair.
- Bail de 5 min renouvelé par le GPU : si le GPU disparaît, la demande revient en file (3 tentatives).
- Quota gratuit du GPU épuisé : la demande est **remise en file** pour plus tard (jamais de passage payant).
- Annulation depuis l'application : le GPU l'apprend au battement suivant et s'arrête.
- Hors ligne : la demande est gardée sur l'appareil puis envoyée au retour du réseau.
- L'application reprend le suivi des demandes en cours après fermeture ; le résultat arrive aussi dans Fichiers.

## Mise en route (une seule fois)

1. Crée un compte Kaggle et **vérifie ton téléphone** (sinon pas de GPU ni d'Internet dans les carnets).
2. Nouveau carnet → **File → Import** → `kaggle/terminator-gpu-worker.ipynb`.
3. Réglages du carnet : **Accelerator = GPU**, **Internet = On**.
4. **Add-ons → Secrets** : crée `TJW_TOKEN` = ton jeton `tjw_…` (le jeton fourni dans la conversation). Ne le colle jamais dans une cellule.
5. **Run All**. Le journal affiche les demandes traitées. Le worker s'arrête seul après 30 min sans demande (économie du quota) ou avant la fin de session.

Jeton compromis ou perdu : dans l'éditeur SQL Supabase, `update public.gen_workers set revoked_at = now() where name = 'kaggle-1';` puis `select public.create_gen_worker_token('kaggle-2');`.

## Limites à connaître (sans détour)

- **Ce n'est pas instantané.** Les demandes attendent qu'un GPU soit connecté. Le GPU ne tourne que pendant que le carnet Kaggle est lancé : tu dois le démarrer (ou le planifier si Kaggle te l'offre) ; sinon la demande expire après 24 h.
- **Lent.** Compte 20 à 40 min par vidéo de 6 s sur un T4 et quelques minutes par musique ; les files s'additionnent.
- **Quota hebdomadaire** : environ 30 h de GPU, partagées entre toutes les demandes. Quota épuisé = plus de génération jusqu'à la réinitialisation.
- **Licences** : MusicGen (poids CC-BY-NC 4.0) → **usage non commercial uniquement**. CogVideoX-2b : Apache-2.0. Pour un usage commercial, remplace le modèle musique (variable `TJ_MUSIC_MODEL`) par un modèle à licence permissive.
- **Qualité** : vidéo courte 720×480 sans son, musique 5–30 s. Loin de Veo ou Lyria.
- **Fichiers** : 50 Mo maximum par fichier sur l'offre gratuite Supabase (largement suffisant ici). Résultat conservé dans ton espace jusqu'à suppression dans Fichiers.
- **Modération** : seul un garde-fou minimal est appliqué avant génération (`policy.py`). Les modèles open source n'ont pas de filtre fiable ; ne donne l'accès qu'à des personnes de confiance.
- **Non testé en réel** : les modèles (CogVideoX-2b, MusicGen small) n'ont jamais tourné ici (aucun GPU dans l'environnement de développement) ; l'Edge Function `gen-worker` et l'envoi du fichier n'ont pas été appelés par Internet. Les tests couvrent la base, la file, le client HTTP (serveur local simulé), la boucle du worker et l'interface. **Le premier vrai essai sur Kaggle est la dernière vérification** ; si la mémoire GPU manque, baisse `TJ_VIDEO_STEPS` ou change `TJ_VIDEO_MODEL`.
- Si Kaggle devient indisponible pour toi : même carnet sur Colab (secret `TJW_TOKEN` dans l'icône clé) ; sans GPU du tout, la vidéo reste possible par le Montage (images + audio) déjà intégré, mais ce n'est pas de la vidéo IA.

## Réglages (variables d'environnement du carnet)

`TJ_VIDEO_MODEL` (défaut `THUDM/CogVideoX-2b`), `TJ_VIDEO_STEPS` (défaut 30), `TJ_MUSIC_MODEL` (défaut `facebook/musicgen-small`).

## Tests

`bash scripts/test_all.sh` : 26 tests Python du worker (dont serveur HTTP local), 91 tests Node dont 6 pour la file côté application. Le carnet est vérifié identique au code source ; après modification de `gpu-worker/`, relancer `python3 scripts/build_notebook.py`.
