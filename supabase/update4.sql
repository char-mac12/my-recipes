-- Meal planning. Run once in the Supabase SQL Editor (safe to run again).
create table if not exists public.meal_plan (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  recipe_id uuid references public.recipes(id) on delete set null,
  title text not null,
  planned_on date not null,
  created_at timestamptz not null default now()
);
alter table public.meal_plan enable row level security;
grant select, insert, update, delete on public.meal_plan to authenticated;
drop policy if exists "own plan" on public.meal_plan;
create policy "own plan" on public.meal_plan for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
