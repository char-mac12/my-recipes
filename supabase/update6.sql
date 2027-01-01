-- Lets the app really delete photos. Run once in the Supabase SQL Editor (safe to run again).

-- Is a photo still used by anyone? Someone who saved a recipe you shared is using your photo too.
-- It's in its own schema so it can't be called from the internet, only by the rule below.
create schema if not exists private;
grant usage on schema private to authenticated;
create or replace function private.photo_in_use(file text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.recipes where position('/photos/' || file in image) > 0)
      or exists (select 1 from public.cook_log where position('/photos/' || file in photo) > 0);
$$;
revoke all on function private.photo_in_use(text) from public;
grant execute on function private.photo_in_use(text) to authenticated;

-- Deleting a file needs permission to find it as well. Both only cover your own folder.
drop policy if exists "find own photos" on storage.objects;
create policy "find own photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "delete own unused photos" on storage.objects;
create policy "delete own unused photos" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text and not private.photo_in_use(name));
