-- Variantes d'images (jusqu'à 4 par demande, une tâche par image) : limites par défaut relevées, ajustables.
update public.gen_limits set max_active = 4, daily_per_user = 20 where kind = 'image' and max_active = 2 and daily_per_user = 10;
