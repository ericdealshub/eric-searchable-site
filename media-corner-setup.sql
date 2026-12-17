-- Eric's Media Corner. Run once in Supabase SQL Editor.
-- Existing public hub_entries and hub-media bucket are not changed.
create table if not exists public.hub_private_files (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 name text not null,
 folder_path text not null default '',
 object_key text not null unique,
 mime_type text not null default 'application/octet-stream',
 size_bytes bigint not null check (size_bytes >= 0),
 last_modified bigint,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists hub_private_files_user_folder_idx on public.hub_private_files(user_id,folder_path);
create index if not exists hub_private_files_user_name_idx on public.hub_private_files(user_id,name);
alter table public.hub_private_files enable row level security;
revoke all on public.hub_private_files from anon, public;
grant select, insert, update, delete on public.hub_private_files to authenticated;
drop policy if exists "Media Corner admins read own files" on public.hub_private_files;
create policy "Media Corner admins read own files" on public.hub_private_files for select to authenticated using (user_id=auth.uid() and exists(select 1 from public.hub_admins a where a.user_id=auth.uid()));
drop policy if exists "Media Corner admins insert own files" on public.hub_private_files;
create policy "Media Corner admins insert own files" on public.hub_private_files for insert to authenticated with check (user_id=auth.uid() and exists(select 1 from public.hub_admins a where a.user_id=auth.uid()));
drop policy if exists "Media Corner admins update own files" on public.hub_private_files;
create policy "Media Corner admins update own files" on public.hub_private_files for update to authenticated using (user_id=auth.uid() and exists(select 1 from public.hub_admins a where a.user_id=auth.uid())) with check (user_id=auth.uid() and exists(select 1 from public.hub_admins a where a.user_id=auth.uid()));
drop policy if exists "Media Corner admins delete own files" on public.hub_private_files;
create policy "Media Corner admins delete own files" on public.hub_private_files for delete to authenticated using (user_id=auth.uid() and exists(select 1 from public.hub_admins a where a.user_id=auth.uid()));

-- Optional homepage publishing. Only rows explicitly marked as published are visible to visitors.
alter table public.hub_private_files
 add column if not exists is_published boolean not null default false,
 add column if not exists public_title text,
 add column if not exists public_description text;
revoke all on table public.hub_private_files from anon;
grant select on table public.hub_private_files to anon;
drop policy if exists "Anyone can read published Media Corner files" on public.hub_private_files;
create policy "Anyone can read published Media Corner files" on public.hub_private_files
 for select to anon, authenticated using (is_published = true);