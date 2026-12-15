-- =========================================================================
-- Create PDF count: how many times each person clicked Create PDF.
-- Shown on the Admin page (Users → PDFs).
-- Paste into Supabase → SQL Editor → New query, then Run. Running it again is safe.
-- (schema.sql has the same block, for a new setup.)
-- =========================================================================
alter table public.profiles add column if not exists pdf_count integer not null default 0;

-- The app calls this on Create PDF: adds one to the person who is logged in.
create or replace function public.count_pdf() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set pdf_count = pdf_count + 1 where id = auth.uid();
$$;
revoke execute on function public.count_pdf from public, anon;
grant execute on function public.count_pdf to authenticated;
