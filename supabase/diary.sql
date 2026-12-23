-- Cooking diary. Run once in the Supabase SQL Editor (safe to run again).
create table if not exists public.cook_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  recipe_id uuid references public.recipes(id) on delete set null,
  title text not null,
  cooked_on date not null default current_date,
  rating int check (rating between 1 and 5),
  note text not null default '',
  created_at timestamptz not null default now()
);
alter table public.cook_log enable row level security;
grant select, insert, update, delete on public.cook_log to authenticated;
drop policy if exists "own diary" on public.cook_log;
create policy "own diary" on public.cook_log for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
