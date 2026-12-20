TERMINATOR JEPA — PAQUET CONSOLIDÉ À PLAT
Version de base : v0.25.0

Ce ZIP regroupe le projet source et les deux correctifs fournis.
Les chemins sont conservés à la racine : aucun ZIP n'est imbriqué.

Règles de consolidation :
- Le projet source v0.25.0 constitue la base.
- Le correctif viz a été comparé au projet source : ses trois fichiers
  ui/viz/ sont strictement identiques. Ils n'ont donc pas été dupliqués.
- Les fichiers du correctif payant remplacent les versions correspondantes
  du projet source lorsqu'ils diffèrent.
- Les nouveaux fichiers du correctif payant ont été ajoutés.

Fichiers remplacés par le correctif payant :
- ui/app.js
- ui/api.js
- supabase/functions/gen-paid/core.ts
- tests/phase10/automation.test.mjs
- tests/gen-paid/core.test.mjs

Nouveaux fichiers ajoutés :
- supabase/migrations/20261220190000_paid_only.sql

Aucun ajustement fonctionnel supplémentaire n'a été effectué dans cette
opération de consolidation. Le contenu n'a pas été présenté comme compilé
ou testé en production.
