-- MCQUEENLINK V8 — PHASE 1 ONLY
-- Run once in Supabase SQL Editor.
-- This creates private, read-only browser views for a future Mcqueen sync agent.
-- DO NOT expose a service_role key to React or Vercel browser environment variables.

create table if not exists public.mcqueen_devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  device_key text not null default 'mcqueen',
  name text not null default 'Mcqueen',
  last_seen_at timestamptz,
  last_sync_at timestamptz,
  total_bytes bigint not null default 0 check (total_bytes >= 0),
  used_bytes bigint not null default 0 check (used_bytes >= 0),
  pending_count integer not null default 0 check (pending_count >= 0),
  created_at timestamptz not null default now(),
  unique (owner_id, device_key)
);

create table if not exists public.mcqueen_files (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  relative_path text not null,
  filename text not null,
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  mime_type text,
  -- Not itself a public URL. Future storage is PRIVATE and requires authorized downloads.
  cloud_object_key text,
  modified_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (owner_id, relative_path)
);

create index if not exists mcqueen_files_owner_updated_idx
  on public.mcqueen_files (owner_id, updated_at desc);

alter table public.mcqueen_devices enable row level security;
alter table public.mcqueen_files enable row level security;

-- Browser can read only the signed-in user's rows, not edit or delete local/cloud metadata.
revoke all on public.mcqueen_devices from anon, authenticated;
revoke all on public.mcqueen_files from anon, authenticated;
grant select on public.mcqueen_devices to authenticated;
grant select on public.mcqueen_files to authenticated;

drop policy if exists "Owner reads devices" on public.mcqueen_devices;
create policy "Owner reads devices"
  on public.mcqueen_devices for select to authenticated
  using ((select auth.uid()) = owner_id);

drop policy if exists "Owner reads file metadata" on public.mcqueen_files;
create policy "Owner reads file metadata"
  on public.mcqueen_files for select to authenticated
  using ((select auth.uid()) = owner_id);

-- A future background sync agent (not included in this phase) will need a separate,
-- tightly scoped and authenticated write API. Do not grant anon write access.
