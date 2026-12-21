-- Renommer une création : colonne title, modifiable seule par son propriétaire.
alter table public.generations add column if not exists title text;
alter table public.generations drop constraint if exists generations_title_len;
alter table public.generations add constraint generations_title_len check (title is null or char_length(btrim(title)) between 1 and 80);
grant update (title) on public.generations to authenticated;
drop policy if exists "gen: renommage propre" on public.generations;
create policy "gen: renommage propre" on public.generations for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
