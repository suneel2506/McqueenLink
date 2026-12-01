-- McqueenLink V8 / Phase 5 — Private browser cloud vault
-- Prerequisite: Supabase Dashboard > Storage > New bucket
--   Name: mcqueen-files, Public: OFF, per-file limit >= 6 MiB
-- Run in Supabase SQL Editor AFTER the existing Phase 1 schema.
-- No app data tables or existing policies are changed.

-- Users can list/download only files underneath their own auth UID folder.
drop policy if exists "Mcqueen vault owner select" on storage.objects;
create policy "Mcqueen vault owner select"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'mcqueen-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Users can upload ONLY into their own UID folder; never overwrite another object.
drop policy if exists "Mcqueen vault owner insert" on storage.objects;
create policy "Mcqueen vault owner insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'mcqueen-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Intentionally NO update/delete policy in prototype.
-- No anonymous access. Do not make the bucket public.
