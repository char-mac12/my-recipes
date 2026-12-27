-- Run once in the Supabase SQL Editor (safe to run again).
alter table public.categories add column if not exists kind text;
alter table public.recipes add column if not exists nutrition jsonb not null default '{}';
