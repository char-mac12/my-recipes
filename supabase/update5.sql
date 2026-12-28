-- "My tweaks" on each recipe. Run once in the Supabase SQL Editor (safe to run again).
-- Not included in shared_recipe, so share links never show it.
alter table public.recipes add column if not exists tweaks text not null default '';
