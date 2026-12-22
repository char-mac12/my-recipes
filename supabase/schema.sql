-- Safe to run more than once, and on top of the first version
create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null,
  image text,
  source_url text,
  servings text,
  ingredients text not null default '',
  steps text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now()
);
alter table public.recipes
  add column if not exists prep_time text,
  add column if not exists cook_time text,
  add column if not exists total_time text,
  add column if not exists favourite boolean not null default false,
  add column if not exists category_ids uuid[] not null default '{}';

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  unique (user_id, name)
);

alter table public.recipes enable row level security;
alter table public.categories enable row level security;
grant select, insert, update, delete on public.recipes, public.categories to authenticated;
drop policy if exists "own recipes" on public.recipes;
create policy "own recipes" on public.recipes for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own categories" on public.categories;
create policy "own categories" on public.categories for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Your own photos. Anyone with a photo's exact link can view it; only you can upload to your folder.
insert into storage.buckets (id, name, public) values ('photos', 'photos', true) on conflict (id) do nothing;
drop policy if exists "upload own photos" on storage.objects;
create policy "upload own photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
