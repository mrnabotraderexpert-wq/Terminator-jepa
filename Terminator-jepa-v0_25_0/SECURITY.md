# Sécurité
- Aucune clé, mot de passe ou keystore dans le dépôt (`.gitignore` bloque `.env`, `*.keystore`, `*.jks`).
- L'interface applique une politique CSP stricte : scripts et styles du même site uniquement, aucune ressource distante.
- Aucune action sensible n'est exécutée par l'interface. Les validations affichées en démonstration n'ont aucun effet réel.
- Signaler un problème : ouvrir une « issue » privée sur le dépôt ou contacter le propriétaire.
- Worker Cloudflare : jetons vérifiés auprès de Supabase, entrées validées, débit et quotas limités, journaux sans prompts ni jetons. La clé `service_role` n'existe que comme secret du Worker ou de Supabase, jamais dans `ui/` (test automatique).
- Mode `STRICT_FREE` : aucun fournisseur payant n'est appelé ; aucune bascule automatique.
