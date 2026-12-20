# TERMINATOR JEPA — Refonte visuelle 0.25.1

## Modifications intégrées
- Nouvelle identité graphique sombre et plus sobre, avec accents violet/bleu et surfaces moins chargées.
- Nouvel écran de démarrage cinématique : symbole T, orbites lumineuses, balayage et apparition progressive du logo.
- Respect des préférences de réduction des animations du système et du réglage Motion de l'application.
- Navigation principale simplifiée en quatre entrées : Accueil, Créer, Bibliothèque et Profil.
- Accueil réorganisé autour d'un message d'accueil, de quatre accès rapides et d'un raccourci bibliothèque.
- Écran Créer réorganisé en liste simple des studios réellement présents dans le projet : Image, Vidéo, Musique, Voix et Montage vidéo. Les outils avancés restent accessibles dans Plus.
- Nouveau symbole T et déclinaisons d'icônes Android/PWA aux dimensions attendues.
- Ressources natives de splash Android harmonisées avec la nouvelle identité.
- Cache du Service Worker actualisé et versionné.

## Vérifications
- `node --check ui/app.js` : réussi.
- `node --check ui/screens.js` : réussi.
- `node --test tests/phase10/ui.test.mjs` : 10/10 réussis.
- Suite Node du projet : 159/159 réussis.

## Limites de cette livraison
- Il s'agit du projet source ZIP, pas d'un APK compilé.
- Aucune publication ou modification distante de Supabase/Cloudflare n'a été effectuée.
- Les studios non implémentés ne sont pas présentés comme fonctionnels ; les outils avancés déjà présents restent dans la rubrique Plus.
