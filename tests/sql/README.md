# Test SQL de la migration Studio Voix

Le schéma de base (gen_jobs, gen_limits, crédits…) n'est pas dans ce dépôt : il vit dans Supabase. Ce test rejoue
les fonctions réelles des migrations sur un schéma MINIMAL reconstitué (base_minimal.sql) avec des stubs auth/storage.
Il ne remplace pas un essai sur la base de production.

    createdb tj
    psql tj -f stubs_supabase.sql -f base_minimal.sql
    for f in 20261221000000_ai_catalog 20261221010000_studio_info 20261221012544_image_studio \
             20261221020000_video_start_image 20261221030000_image_reference 20261221060000_voice_studio; do
      psql tj -f ../../supabase/migrations/$f.sql; done
    psql tj -f voice_studio.sql

Attendus (relevés le 21/12/2026) : 1 000 car. = 90 crédits, 1 200 car. = 180, 400 car. = 90 débités, texte de 5 000 car. = 450,
réserve de dépense 10 centimes pour 400 car., 2e réserve refusée (not_available), 9 paramètres invalides rejetés,
solde insuffisant rejeté, image inchangée (3 crédits), prix non configuré => « price_not_set ».
Note : sur une base vierge, 20261221012544_image_studio échoue (colonne input_kind ajoutée par la migration suivante) ; sans effet sur la base distante déjà migrée.
