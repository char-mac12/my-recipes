-- Run once in the Supabase SQL Editor, after schema.sql and diary.sql (safe to run again).
alter table public.cook_log add column if not exists photo text;
alter table public.recipes add column if not exists share_id uuid unique;

-- Lets someone without an account read ONE recipe, only if they have its link. No notes, no diary.
create or replace function public.shared_recipe(link uuid)
returns table (title text, image text, source_url text, servings text, prep_time text, cook_time text,
  total_time text, ingredients text, steps text)
language sql stable security definer set search_path = ''
as $$
  select title, image, source_url, servings, prep_time, cook_time, total_time, ingredients, steps
  from public.recipes where share_id = link;
$$;
revoke all on function public.shared_recipe(uuid) from public;
grant execute on function public.shared_recipe(uuid) to anon, authenticated;
