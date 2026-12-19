# Phase 10 — Motion Design global (étape 1 : noyau)

## Livré (testé)
- `ui/motion/tokens.json` : durées, courbes et 4 profils (off, lite, standard, rich).
- `ui/motion/profile.js` : choix du profil selon l'appareil (mémoire, cœurs, WebGL, économie de données, batterie) et les réglages.
- `ui/motion/governor.js` : baisse automatiquement d'un cran si l'animation saccade, remonte prudemment si c'est fluide. Ne touche jamais au profil « off » et ne descend pas sous « lite » seul.
- `ui/motion/index.js` : applique `data-motion` / `data-motion-3d` sur la page, mémorise le choix (stockage local), suit le réglage système en direct.
- `ui/motion/motion.css` : classes `.m-enter`, `.m-press`, `.m-glow` ; coupe tout en profil « off » et dans `prefers-reduced-motion`, même sans JavaScript.

## Règles garanties par les tests
- Réduire les animations (système ou choix utilisateur) => profil « off », toujours, même avec `force`.
- La 3D n'est autorisée qu'en profil « rich » avec WebGL.
- Le choix utilisateur ne peut pas dépasser les capacités de l'appareil, sauf `force`.
- Le CSS reprend exactement les valeurs de `tokens.json`.

## Étape 2 — Interface mobile (PWA) — livrée et testée
- `ui/index.html` + `app.js` : 18 écrans du cahier des charges, navigation par bas d'écran, écran de démarrage animé, tableau de bord à cartes animées, fond 2D animé (particules selon le profil, en pause quand l'app est en arrière-plan).
- Écrans réellement fonctionnels : Tableau de bord, Centre de sécurité (politique des 3 niveaux, affichage seulement), Paramètres (choix des animations, mémorisé), À propos.
- Les 14 autres écrans sont des emplacements « Non branché » qui indiquent de quelle phase ils dépendent. Aucune fonction n'y est simulée.
- PWA : `manifest.webmanifest`, icônes 192/512, `sw.js` (fonctionne hors ligne après la première visite).
- Aucune dépendance externe ni URL distante.

## Tests
- `npm test` : 19 tests Node (profils, gouverneur, écrans, routeur, manifest, service worker, références de fichiers).
- `tests/phase10/browser_smoke.py` : test réel dans Chromium (Playwright, Python), facultatif. Résultat obtenu : navigation OK, injection d'URL neutralisée, choix « off » appliqué et mémorisé, réglage système « reduce » respecté, aucune erreur JavaScript.

## Limites (honnêteté)
- Testé dans Chromium de bureau (écran 390x800), pas encore sur un vrai téléphone Android : fluidité, installation PWA et rendu réel restent à vérifier.
- Pas de visualisation JEPA, agents ou Studio : ces écrans dépendent du code des phases 02 à 07, non fourni.
- Le mode 3D n'est pas encore implémenté (le profil « rich » l'autorise, mais aucun rendu 3D n'existe).
- Budget : aucune dépendance, aucun service payant.

## Étapes suivantes proposées
3. Visualisations 2D (canvas) pour JEPA et agents, avec repli simple ; 3D optionnelle.
4. Écran Paramètres : choix « réduire les animations » + profil.
5. Validation sur un vrai Android.

## Étape 3 — Visualisations JEPA et agents + préparation production
- Écrans « Cerveau JEPA » et « Centre des agents » : canvas 2D animés (profil-dépendants), pause, pas à pas, texte alternatif. **Alimentés par des données de démonstration étiquetées** (badge visible) : aucun moteur réel n'est relié.
- `ui/data/contract.js` : contrat de données validé (trames JEPA, état des agents, statuts de tâche du cahier des charges). `ui/data/source.js` : source de démonstration + source « live » future qui refuse toute donnée non réelle.
- Demandes de validation de niveaux 1 à 3 affichées avec Approuver/Refuser : en démonstration, aucun effet réel.
- Détails de production : voir `docs/PRODUCTION.md`.
