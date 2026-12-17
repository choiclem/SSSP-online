-- Run once in Supabase (SQL Editor → New query → paste → Run).
-- A login can be linked to a PM (the managers list). A linked login is a PM account:
-- a new SSSP starts with their name, and the scheduler (Portal) opens for them.
-- Only the admin links accounts (profiles can only be changed by an admin; see schema.sql).
alter table public.profiles add column if not exists manager_id text references public.managers (id) on delete set null;
