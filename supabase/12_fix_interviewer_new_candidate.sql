-- =====================================================================
-- Update 12 (Dec 2026): fix "new row violates row-level security policy for table candidates"
-- when an interviewer adds a new candidate.
-- Cause: update 11 let interviewers see a candidate through a lookup in the candidates
-- table, and a row that is still being saved cannot be found by that lookup yet.
-- Fix: interviewers can always see candidates they added (checked on the row itself),
-- plus the candidates they interviewed, as before.
-- Run once in Supabase → SQL Editor. Safe to run again.
-- =====================================================================

drop policy if exists "cand read" on public.candidates;
create policy "cand read" on public.candidates for select using (
  public.app_role() in ('admin','hr','viewer')
  or (public.app_role() = 'principal' and school_id = public.app_school())
  or (public.app_role() = 'interviewer' and created_by = auth.uid())
  or public.interviewer_sees(id));

-- check
select policyname, cmd from pg_policies
 where schemaname = 'public' and tablename = 'candidates' order by policyname;
