-- Eric's Web Hub: run this entire script in Supabase SQL Editor.
-- This creates public content records, a private admin allow-list, and safe RLS policies.
create extension if not exists pgcrypto;

create table if not exists public.hub_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.hub_entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('project','article','resource','media')),
  title text not null,
  slug text not null unique,
  summary text not null default '',
  category text not null default '',
  body text not null default '',
  tags text[] not null default '{}',
  file_url text,
  file_name text,
  file_type text,
  file_size bigint,
  cover_url text,
  external_url text,
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);


-- Public profile details: one editable profile row controlled by the administrator.
create table if not exists public.hub_profile (
  id integer primary key default 1 check (id = 1),
  display_name text not null default 'Eric Kakooza',
  bio text not null default '',
  profile_photo_url text,
  qualifications text[] not null default '{}',
  qualification_docs jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.hub_profile enable row level security;

drop policy if exists "Public can read profile" on public.hub_profile;
create policy "Public can read profile" on public.hub_profile
for select to anon, authenticated using (true);

drop policy if exists "Admins can insert profile" on public.hub_profile;
create policy "Admins can insert profile" on public.hub_profile
for insert to authenticated with check (
  exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
);

drop policy if exists "Admins can update profile" on public.hub_profile;
create policy "Admins can update profile" on public.hub_profile
for update to authenticated using (
  exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
) with check (
  exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
);

alter table public.hub_admins enable row level security;
alter table public.hub_entries enable row level security;

drop policy if exists "Admins can read own admin record" on public.hub_admins;
create policy "Admins can read own admin record" on public.hub_admins
for select to authenticated using (user_id = auth.uid());

drop policy if exists "Public can read published entries" on public.hub_entries;
create policy "Public can read published entries" on public.hub_entries
for select to anon, authenticated using (published = true);

drop policy if exists "Admins can read all entries" on public.hub_entries;
create policy "Admins can read all entries" on public.hub_entries
for select to authenticated using (
  exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
);

drop policy if exists "Admins can insert entries" on public.hub_entries;
create policy "Admins can insert entries" on public.hub_entries
for insert to authenticated with check (
  exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
);

drop policy if exists "Admins can update entries" on public.hub_entries;
create policy "Admins can update entries" on public.hub_entries
for update to authenticated using (
  exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
) with check (
  exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
);

drop policy if exists "Admins can delete entries" on public.hub_entries;
create policy "Admins can delete entries" on public.hub_entries
for delete to authenticated using (
  exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
);

-- Data API table privileges: GRANTs determine which operations a role may call;
-- the RLS policies above still restrict writes to rows owned by registered admins.
grant select on table public.hub_entries to anon;
grant select, insert, update, delete on table public.hub_entries to authenticated;

-- Storage bucket: public read, administrator-only upload/update/delete.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'hub-media',
  'hub-media',
  true,
  52428800,
  array[
    'image/*','video/*','audio/*',
    'application/pdf','application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain','text/csv','application/zip','application/x-zip-compressed'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view hub media" on storage.objects;
create policy "Public can view hub media" on storage.objects
for select to anon, authenticated using (bucket_id = 'hub-media');

drop policy if exists "Admins can upload hub media" on storage.objects;
create policy "Admins can upload hub media" on storage.objects
for insert to authenticated with check (
  bucket_id = 'hub-media'
  and exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
);

drop policy if exists "Admins can update hub media" on storage.objects;
create policy "Admins can update hub media" on storage.objects
for update to authenticated using (
  bucket_id = 'hub-media'
  and exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
) with check (
  bucket_id = 'hub-media'
  and exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
);

drop policy if exists "Admins can delete hub media" on storage.objects;
create policy "Admins can delete hub media" on storage.objects
for delete to authenticated using (
  bucket_id = 'hub-media'
  and exists (select 1 from public.hub_admins a where a.user_id = auth.uid())
);

-- After creating your Auth user, add it as admin with:
-- insert into public.hub_admins (user_id) values ('PASTE-AUTH-USER-UUID-HERE');
