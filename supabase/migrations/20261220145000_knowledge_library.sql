create extension if not exists vector with schema extensions;

create table public.knowledge_docs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  source text not null default 'texte' check (source in ('texte','fichier','conversation','memoire')),
  chunk_count int not null default 0,
  created_at timestamptz not null default now()
);

create table public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references public.knowledge_docs(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  chunk_index int not null,
  content text not null check (char_length(content) <= 2000),
  embedding extensions.vector(1024) not null,
  created_at timestamptz not null default now()
);

create index knowledge_docs_user_idx on public.knowledge_docs(user_id, created_at desc);
create index knowledge_chunks_doc_idx on public.knowledge_chunks(doc_id);
create index knowledge_chunks_user_idx on public.knowledge_chunks(user_id);
create index knowledge_chunks_embedding_idx on public.knowledge_chunks using hnsw (embedding extensions.vector_cosine_ops);

alter table public.knowledge_docs enable row level security;
alter table public.knowledge_chunks enable row level security;

create policy "kdocs: tout en propre" on public.knowledge_docs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "kchunks: tout en propre" on public.knowledge_chunks for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create or replace function public.match_chunks(query_embedding extensions.vector(1024), match_count int default 5)
returns table (id uuid, doc_id uuid, title text, content text, similarity float)
language sql stable security invoker set search_path = public, extensions as $$
  select c.id, c.doc_id, d.title, c.content, 1 - (c.embedding <=> query_embedding) as similarity
  from public.knowledge_chunks c join public.knowledge_docs d on d.id = c.doc_id
  order by c.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 10);
$$;
revoke execute on function public.match_chunks(extensions.vector, int) from public, anon;
grant execute on function public.match_chunks(extensions.vector, int) to authenticated;
