-- External storage provider foundation for Eric's Media Corner.
-- Safe additive migration: preserves existing R2 and Supabase objects.
-- Run via Supabase migration tooling; this file documents the applied migration.

alter table public.hub_private_files
  alter column object_key drop not null,
  add column if not exists storage_provider text not null default 'r2',
  add column if not exists external_file_id text,
  add column if not exists external_url text,
  add column if not exists provider_connection_id uuid,
  add column if not exists provider_metadata jsonb not null default '{}'::jsonb;

alter table public.hub_private_files
  drop constraint if exists hub_private_files_storage_provider_check;
alter table public.hub_private_files
  add constraint hub_private_files_storage_provider_check
  check (storage_provider in ('r2','supabase','google_drive','onedrive','backblaze_b2','oracle_object_storage'));

create index if not exists hub_private_files_provider_idx
  on public.hub_private_files(user_id, storage_provider, folder_path);
create unique index if not exists hub_private_files_external_unique_idx
  on public.hub_private_files(user_id, storage_provider, provider_connection_id, external_file_id)
  where external_file_id is not null;

create table if not exists public.hub_storage_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('google_drive','onedrive','backblaze_b2','oracle_object_storage')),
  external_account_id text not null,
  account_email text,
  display_name text,
  encrypted_credentials text not null,
  credential_key_version text not null default 'v1',
  scopes text[] not null default '{}',
  status text not null default 'connected' check (status in ('connected','expired','revoked','error','disconnected')),
  last_error text,
  connected_at timestamptz not null default now(),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, provider, external_account_id)
);
create index if not exists hub_storage_connections_user_provider_idx
  on public.hub_storage_connections(user_id, provider);

alter table public.hub_storage_connections enable row level security;
revoke all on public.hub_storage_connections from anon, authenticated, public;
