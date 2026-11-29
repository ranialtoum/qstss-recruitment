-- =====================================================================
-- Update 11 (Nov 2026): offer details and new role permissions
--   1. Offer details on each candidate: salary rank (شريحة الراتب), basic salary,
--      work nature allowance (35% of basic, automatic), transportation allowance
--      (QR 1,500, automatic) and housing (single QR 3,000 / married QR 6,000 /
--      governmental housing instead of the allowance).
--   2. Permissions:
--      Admin        everything.
--      HR           sees all candidates, interviews, statistics and reports; records the
--                   offer, the offer details and every step after it; cannot change
--                   candidate data or interviews.
--      Interviewer  sees vacancies; adds and edits only their own interviews; sees only
--                   the candidates they added or interviewed (no salary or pipeline edits).
--      Principal / Viewer unchanged.
-- Run once in Supabase → SQL Editor. Safe to run again.
-- =====================================================================

-- ---------- 1. offer details ----------
alter table public.candidates add column if not exists offer_salary_rank  text;
alter table public.candidates add column if not exists offer_basic_salary numeric(10,2) check (offer_basic_salary >= 0);
alter table public.candidates add column if not exists offer_housing_type text
  check (offer_housing_type in ('single','married','government'));
alter table public.candidates add column if not exists offer_work_allowance numeric
  generated always as (round(offer_basic_salary * 0.35, 2)) stored;
alter table public.candidates add column if not exists offer_transport_allowance numeric
  generated always as (case when offer_basic_salary is not null or offer_housing_type is not null then 1500 end) stored;
alter table public.candidates add column if not exists offer_housing_allowance numeric
  generated always as (case offer_housing_type when 'single' then 3000 when 'married' then 6000 when 'government' then 0 end) stored;

-- ---------- 2. which columns each role may change ----------
create or replace function public.guard_candidate_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  derived text[] := array['updated_at','updated_by','stage','total_children',
    'offer_work_allowance','offer_transport_allowance','offer_housing_allowance'];   -- set automatically
  onboarding text[] := array['documents_status','documents_date','hire_status','hire_date',
    'start_status','start_date','probation_status','probation_end_date','confirmed','confirmed_date',
    'resigned','resignation_date','resignation_reason','notes'];
  offer text[] := array['offer_status','offer_date','offer_salary_rank','offer_basic_salary','offer_housing_type',
    'withdrawn','withdrawn_reason'];
  r text := public.app_role();
  k text;
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if r in ('principal','hr') then
    -- principals: onboarding steps only; HR: the offer and everything after it
    for k in select jsonb_object_keys(to_jsonb(new)) loop
      if not (k = any(derived || onboarding || case when r = 'hr' then offer else array[]::text[] end))
         and (to_jsonb(new)->k) is distinct from (to_jsonb(old)->k) then
        raise exception '%', case when r = 'hr'
          then format('HR can only update the offer and the steps after it (field: %s)', k)
          else format('Principals can only update onboarding steps (field: %s)', k) end;
      end if;
    end loop;
  elsif r = 'interviewer' then
    -- interviewers: candidate details only, never the offer, salary or employment steps
    for k in select jsonb_object_keys(to_jsonb(new)) loop
      if (k = any(offer) or (k = any(onboarding) and k <> 'notes'))
         and (to_jsonb(new)->k) is distinct from (to_jsonb(old)->k) then
        raise exception 'Interviewers cannot change the offer or employment steps (field: %)', k;
      end if;
    end loop;
  end if;
  return new;
end $$;

-- ---------- 3. who can do what ----------
-- interviews and new candidates: admin + interviewers (HR no longer)
create or replace function public.can_interview() returns boolean
language sql stable as $$ select public.app_role() in ('admin','interviewer') $$;

-- may the current interviewer see this candidate? (added by them, or interviewed by them)
create or replace function public.interviewer_sees(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_role() = 'interviewer' and (
    exists (select 1 from public.candidates c where c.id = cid and c.created_by = auth.uid())
    or exists (select 1 from public.interviews i where i.candidate_id = cid and i.created_by = auth.uid()));
$$;

-- candidates
drop policy if exists "cand read"   on public.candidates;
drop policy if exists "cand insert" on public.candidates;
drop policy if exists "cand update" on public.candidates;
create policy "cand read" on public.candidates for select using (
  public.app_role() in ('admin','hr','viewer')
  or (public.app_role() = 'principal' and school_id = public.app_school())
  or public.interviewer_sees(id));
create policy "cand insert" on public.candidates for insert with check (public.can_interview());
create policy "cand update" on public.candidates for update using (
  public.app_role() in ('admin','hr')
  or (public.app_role() = 'interviewer' and created_by = auth.uid())
  or (public.app_role() = 'principal' and school_id = public.app_school()))
  with check (
  public.app_role() in ('admin','hr')
  or (public.app_role() = 'interviewer' and created_by = auth.uid())
  or (public.app_role() = 'principal' and school_id = public.app_school()));

-- interviews
drop policy if exists "int read"   on public.interviews;
drop policy if exists "int insert" on public.interviews;
drop policy if exists "int update" on public.interviews;
drop policy if exists "int delete" on public.interviews;
create policy "int read" on public.interviews for select using (
  public.app_role() in ('admin','hr','viewer')
  or (public.app_role() = 'interviewer' and created_by = auth.uid())
  or (public.app_role() = 'principal' and exists (
      select 1 from public.candidates c where c.id = candidate_id and c.school_id = public.app_school())));
create policy "int insert" on public.interviews for insert with check (public.can_interview());
create policy "int update" on public.interviews for update
  using (public.is_admin() or (public.app_role() = 'interviewer' and created_by = auth.uid()))
  with check (public.is_admin() or (public.app_role() = 'interviewer' and created_by = auth.uid()));
create policy "int delete" on public.interviews for delete
  using (public.is_admin() or (public.app_role() = 'interviewer' and created_by = auth.uid()));

-- change history: same people who can see the candidate
drop policy if exists "events read" on public.candidate_events;
create policy "events read" on public.candidate_events for select using (
  public.app_role() in ('admin','hr','viewer')
  or (public.app_role() = 'principal' and exists (
      select 1 from public.candidates c where c.id = candidate_id and c.school_id = public.app_school()))
  or public.interviewer_sees(candidate_id));

-- ---------- 4. vacancy figures stay complete for everyone ----------
-- (counts only, no names; otherwise interviewers would see only their own candidates counted)
alter view public.v_position_status set (security_invoker = false);
alter view public.v_plan_status     set (security_invoker = false);

-- per-lab counts for the Vacancies page
create or replace view public.v_lab_candidates as
  select school_id, job_title_id, specialization, stage
  from public.candidates where public.can_read();

-- the "existing candidate" search on the interview form (names and contact details only)
create or replace view public.candidate_picker as
  select id, ref_no, full_name, email, phone, nationality, job_title_id, specialization,
         cv_source, cv_source_detail, school_id, created_by
  from public.candidates where public.can_interview();

grant select on public.v_lab_candidates, public.candidate_picker to authenticated;

-- ---------- check ----------
select 'offer columns' as item, count(*)::text as result from information_schema.columns
 where table_schema = 'public' and table_name = 'candidates' and column_name like 'offer\_%'
union all
select 'permission rules', count(*)::text from pg_policies
 where schemaname = 'public' and tablename in ('candidates','interviews','candidate_events')
union all
select 'new views', string_agg(table_name, ', ') from information_schema.views
 where table_schema = 'public' and table_name in ('v_lab_candidates','candidate_picker');
