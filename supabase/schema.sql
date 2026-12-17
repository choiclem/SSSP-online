-- SSSP Generator: database setup for Supabase.
-- Paste all of this into Supabase → SQL Editor → New query, then press Run.
-- Running it again is safe: it only adds what is missing and refreshes the rules.

create extension if not exists pgcrypto with schema extensions;

-- =========================================================================
-- Accounts
-- Logins are Supabase Auth users (email + password). Each one gets a profile
-- with a role: 'user' (everyone) or 'admin' (can open the admin page).
-- =========================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now(),
  last_login timestamptz,
  reset_requested_at timestamptz          -- "Forgot password" waiting for the admin
);
alter table public.profiles enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- Every new login gets a profile. This address starts as the admin:
-- put the admin's email in place of admin@example.com before running this.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, role)
  values (new.id, lower(new.email), case when lower(new.email) = 'admin@example.com' then 'admin' else 'user' end)
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- There must always be at least one admin.
create or replace function public.keep_one_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'admin' and (tg_op = 'DELETE' or new.role <> 'admin')
     and not exists (select 1 from public.profiles where role = 'admin' and id <> old.id) then
    raise exception 'Keep at least one admin.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists keep_one_admin on public.profiles;
create trigger keep_one_admin before update or delete on public.profiles
  for each row execute function public.keep_one_admin();

drop policy if exists "own profile or admin" on public.profiles;
create policy "own profile or admin" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists "admin changes roles" on public.profiles;
create policy "admin changes roles" on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Called by the app right after logging in.
create or replace function public.touch_login() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set last_login = now() where id = auth.uid();
$$;

-- After changing your own password, any open reset request is done.
create or replace function public.clear_reset_request() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set reset_requested_at = null where id = auth.uid();
$$;

-- "Forgot password" (works without logging in): flags the account so the
-- admin sees it and sets a new password. Returns false for an unknown email.
create or replace function public.request_password_reset(p_email text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set reset_requested_at = now() where email = lower(trim(p_email));
  return found;
end $$;

-- Admin: give someone a new password.
create or replace function public.admin_set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Use at least 6 characters.'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
   where id = p_user;
  if not found then raise exception 'No account with that ID.'; end if;
  update public.profiles set reset_requested_at = null where id = p_user;
end $$;

-- Admin: delete a login.
create or replace function public.admin_delete_user(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_user = auth.uid() then raise exception 'You can''t delete your own account.'; end if;
  delete from auth.users where id = p_user;
end $$;

-- Delete your own login (not allowed for the last admin).
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Please log in.'; end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke execute on function public.touch_login, public.clear_reset_request, public.admin_set_password, public.admin_delete_user, public.delete_my_account from public, anon;
grant execute on function public.touch_login, public.clear_reset_request, public.admin_set_password, public.admin_delete_user, public.delete_my_account to authenticated;
grant execute on function public.request_password_reset to anon, authenticated;
revoke execute on function public.handle_new_user, public.keep_one_admin from public, anon, authenticated;

-- =========================================================================
-- SSSP data: shared by everyone who is logged in
-- Each row holds what used to be one JSON file in data/.
-- =========================================================================
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.managers (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]*$'),
  data jsonb not null,                    -- name, title, phone
  signature text,                         -- PNG as a data: URL
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

create table if not exists public.technicians (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]*$'),
  data jsonb not null,                    -- name, signName, phone, siteSafe, mewp
  signature text,                         -- PNG/JPG as a data: URL
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

create table if not exists public.jsas (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]*$'),
  data jsonb not null,                    -- title, heading, steps, permits, ppe …
  source_file text,                       -- the original .docx in storage (jsa-files)
  deleted_at timestamptz,                 -- "Delete" only hides it; clear this to bring it back
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

create or replace function public.touch_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  new.updated_by = auth.uid();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['managers', 'technicians', 'jsas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists touch_row on public.%I', t);
    execute format('create trigger touch_row before update on public.%I for each row execute function public.touch_row()', t);
    execute format('drop policy if exists "logged in can read" on public.%I', t);
    execute format('create policy "logged in can read" on public.%I for select to authenticated using (true)', t);
    execute format('drop policy if exists "logged in can add" on public.%I', t);
    execute format('create policy "logged in can add" on public.%I for insert to authenticated with check (true)', t);
    execute format('drop policy if exists "logged in can change" on public.%I', t);
    execute format('create policy "logged in can change" on public.%I for update to authenticated using (true) with check (true)', t);
    execute format('drop policy if exists "admin can erase" on public.%I', t);
    execute format('create policy "admin can erase" on public.%I for delete to authenticated using (public.is_admin())', t);
  end loop;
end $$;

alter table public.settings enable row level security;
drop policy if exists "logged in can read" on public.settings;
create policy "logged in can read" on public.settings for select to authenticated using (true);
drop policy if exists "admin can change" on public.settings;
create policy "admin can change" on public.settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Table access for logged-in users (the row rules above still apply on top).
-- Visitors who are not logged in get nothing.
grant select, insert, update, delete on public.managers, public.technicians, public.jsas, public.settings to authenticated;
grant select, update on public.profiles to authenticated;
revoke all on public.managers, public.technicians, public.jsas, public.settings, public.profiles from anon;

-- =========================================================================
-- Original JSA Word files (private: logged-in users only)
-- =========================================================================
insert into storage.buckets (id, name, public) values ('jsa-files', 'jsa-files', false)
  on conflict (id) do nothing;
drop policy if exists "jsa files: read" on storage.objects;
create policy "jsa files: read" on storage.objects for select to authenticated using (bucket_id = 'jsa-files');
drop policy if exists "jsa files: add" on storage.objects;
create policy "jsa files: add" on storage.objects for insert to authenticated with check (bucket_id = 'jsa-files');
drop policy if exists "jsa files: replace" on storage.objects;
create policy "jsa files: replace" on storage.objects for update to authenticated using (bucket_id = 'jsa-files');

-- =========================================================================
-- Create PDF count: how many times each person clicked Create PDF.
-- Shown on the Admin page (Users → PDFs).
-- =========================================================================
alter table public.profiles add column if not exists pdf_count integer not null default 0;

-- The app calls this on Create PDF: adds one to the person who is logged in.
create or replace function public.count_pdf() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set pdf_count = pdf_count + 1 where id = auth.uid();
$$;
revoke execute on function public.count_pdf from public, anon;
grant execute on function public.count_pdf to authenticated;

-- =========================================================================
-- PM accounts: a login linked to a PM (managers). Set by the admin on the
-- Admin page (Users → PM). A new SSSP starts with that PM, and the scheduler
-- (Portal) opens for them. Only the admin can change profiles (policy above).
-- =========================================================================
alter table public.profiles add column if not exists manager_id text references public.managers (id) on delete set null;
