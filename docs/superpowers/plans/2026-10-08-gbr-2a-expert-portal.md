# GBR 2a — Web Expert Portal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A desktop web portal (`web/`) where GBR experts, committee members and super admins work on submitted applications on top of the existing Supabase backend.

**Architecture:** Static Vite + React SPA talking directly to Supabase (RLS-guarded queries, existing RPCs and Edge Functions). Two new migrations add a server-side paged queue (`staff_queue`, `staff_queue_counts`) and staff notifications; `notify` gets two e-mail templates. Pure staff rules move to `shared/staff/` and are used by both `mobile/` and `web/`.

**Tech Stack:** Vite, React 19, TypeScript, Mantine 8 (`@mantine/core`, `hooks`, `dates`, `notifications`), React Router 7, i18next + react-i18next, `@supabase/supabase-js` 2, Vitest + jsdom + React Testing Library; Postgres/pgTAP; Deno for Edge Functions and scripts.

**Spec:** `docs/superpowers/specs/2026-10-08-gbr-expert-portal-design.md`

## Global Constraints

- Portal roles: `expert`, `committee`, `super_admin`; every staff request needs an **aal2** session. `country_officer`, `finance`, appeals, Control Center, Playwright E2E, hosting: out of scope.
- Committee votes are **advisory**; only the super admin decides (`decide` Edge Function). No backend change to that rule.
- No secrets in `web/`: only `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. The service-role key never goes into the portal.
- `shared/staff/` contains only pure functions: no Supabase, React, i18n or React Native imports.
- UI languages: English and Russian, full parity (a test enforces equal key sets). No hard-coded user-visible strings in components.
- Palette: navy `#0B1F3A`, white, steel grey `#7A8899`, GBR red `#C8102E`; light and dark color schemes; desktop-first ≥ 1280 px, usable at 1024 px.
- Queue page size 50; `p_limit` clamped to 1..100; order `submitted_at asc nulls last, id`.
- Signed evidence URLs live 600 s.
- E-mail links for staff notifications: `${PORTAL_URL}/case/{application_id}`; empty `PORTAL_URL` → no link line.
- Commit after every task; messages in the repo style (`feat(web): …`, `feat(db): …`, `feat(fn): …`, `feat(mobile): …`, `docs: …`), ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Deviations from the spec (decided while planning)

- **Two migrations instead of one** (`…000500_staff_queue.sql`, `…000600_staff_notifications.sql`): each has its own test cycle.
- `staff_bucket` is a pure `immutable` SQL function that takes role flags as arguments. `staff_queue` is `security invoker`, so `authenticated` must be able to execute `staff_bucket`; that is harmless because it reads no data.
- `formatBytes` stays per client (mobile's version uses its i18n); `shared/staff/format.ts` holds `daysInReview`, `dueAt`, `viewerKind`.
- Committee buckets (`vote`, `voted`) are shown only to committee members who are **not** super admins (an admin's committee cases are in `decision`). An admin who is also a committee member still gets the Vote button on the case page.
- Demo staff accounts: created by a Deno script through the Auth Admin API, which enrols a real TOTP factor and saves its secret to a git-ignored file; `npm run demo:totp -- <email>` prints the current code. (The spec said "fixed TOTP secrets"; the server generates secrets, so they are stored instead of fixed.)

## File map

```
supabase/migrations/20261008000500_staff_queue.sql            Task 1
supabase/migrations/20261008000600_staff_notifications.sql    Task 2
supabase/tests/database/18_staff_queue.test.sql               Task 1
supabase/tests/database/19_staff_notifications.test.sql       Task 2
shared/database.types.ts (+ functions copy)                   Task 1 (regenerated)
supabase/functions/_shared/email-templates.ts                 Task 3
supabase/functions/notify/{handler,index}.ts                  Task 3
supabase/functions/tests/{email,notify}.test.ts               Task 3
supabase/functions/.env.example                               Task 3
web/ (scaffold, lib, pages, components)                       Tasks 4, 7–14
shared/staff/{roles,permissions,format,mfa}.ts + __tests__    Task 5
mobile/metro.config.js, mobile/src/lib/staff/*                Task 5
mobile/src/lib/notifications.ts, app/notifications.tsx        Task 6
scripts/demo-staff.ts, scripts/totp.ts, scripts/lib/totp.ts   Task 15
web/README.md, README.md, mobile/README.md, handoff note      Task 15
package.json (root scripts)                                   Tasks 4, 15
```

---

### Task 1: Server-side staff queue (`staff_bucket`, `staff_queue`, `staff_queue_counts`)

**Files:**
- Create: `supabase/migrations/20261008000500_staff_queue.sql`
- Create: `supabase/tests/database/18_staff_queue.test.sql`
- Modify (generated): `shared/database.types.ts`, `supabase/functions/_shared/database.types.ts`

**Interfaces:**
- Produces (SQL, callable by `authenticated`):
  - `public.staff_bucket(p_status application_status, p_assigned uuid, p_uid uuid, p_latest review_recommendation, p_voted boolean, p_is_admin boolean, p_is_expert boolean, p_is_committee boolean) returns text`
  - `public.staff_buckets_for(p_admin boolean, p_expert boolean, p_committee boolean) returns text[]`
  - `public.staff_queue(p_bucket text, p_filters jsonb default '{}', p_limit int default 50, p_offset int default 0)` returning `id uuid, application_number text, status application_status, title text, holder_name text, country_code char(2), category_name jsonb, assigned_expert_id uuid, expert_name text, submitted_at timestamptz, updated_at timestamptz, latest_recommendation review_recommendation, evidence_total int, evidence_assessed int, next_due_at timestamptz, days_in_review int, total_count bigint`
  - `public.staff_queue_counts()` returning `bucket text, count bigint` in display order.
  - Bucket names: `todo`, `unassigned`, `decision`, `review`, `waiting`, `finished`, `vote`, `voted`.
  - Filter keys in `p_filters`: `q`, `category_id`, `country_code`, `expert_id`, `submitted_from`, `submitted_to` (`YYYY-MM-DD`, inclusive).

- [ ] **Step 1: Write the failing pgTAP test**

Create `supabase/tests/database/18_staff_queue.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(33);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

-- a applicant, e/f experts, c/d committee, s super admin
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{"full_name":"Applicant A"}'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local', '{"full_name":"Expert E"}'),
  ('00000000-0000-0000-0000-00000000000f', 'f@test.local', '{"full_name":"Expert F"}'),
  ('00000000-0000-0000-0000-00000000000c', 'c@test.local', '{"full_name":"Member C"}'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local', '{"full_name":"Member D"}'),
  ('00000000-0000-0000-0000-000000000005', 's@test.local', '{"full_name":"Admin S"}');
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-00000000000f', 'expert'),
  ('00000000-0000-0000-0000-00000000000c', 'committee'),
  ('00000000-0000-0000-0000-00000000000d', 'committee'),
  ('00000000-0000-0000-0000-000000000005', 'super_admin');

-- 1 under_review/E · 2 under_review/unassigned · 3 additional_evidence/E · 4 committee_review/F
-- 5 certified/E · 6 draft · 7 under_review/F with an "approve" review
insert into public.applications (id, application_number, applicant_id, category_id, title, country_code,
                                 status, assigned_expert_id, submitted_at) values
  ('31000000-0000-0000-0000-000000000001', 'APP-2026-000001', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ', 'under_review',
   '00000000-0000-0000-0000-00000000000e', now() - interval '3 days'),
  ('31000000-0000-0000-0000-000000000002', 'APP-2026-000002', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Longest plank', 'KZ', 'under_review', null, now() - interval '2 days'),
  ('31000000-0000-0000-0000-000000000003', 'APP-2026-000003', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Fastest mile', 'KZ', 'additional_evidence',
   '00000000-0000-0000-0000-00000000000e', now() - interval '10 days'),
  ('31000000-0000-0000-0000-000000000004', 'APP-2026-000004', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Largest pilaf', 'UZ', 'committee_review',
   '00000000-0000-0000-0000-00000000000f', timestamptz '2026-09-01 10:00+00'),
  ('31000000-0000-0000-0000-000000000005', 'APP-2026-000005', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Most trees', 'KZ', 'certified',
   '00000000-0000-0000-0000-00000000000e', now() - interval '30 days'),
  ('31000000-0000-0000-0000-000000000006', null, '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Draft idea', 'KZ', 'draft', null, null),
  ('31000000-0000-0000-0000-000000000007', 'APP-2026-000007', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Longest drum marathon', 'KZ', 'under_review',
   '00000000-0000-0000-0000-00000000000f', timestamptz '2026-09-05 10:00+00');
insert into public.expert_reviews (application_id, expert_id, assessment, recommendation) values
  ('31000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-00000000000f', 'Looks right', 'approve');
insert into public.evidence_requests (application_id, requested_by, message, due_at) values
  ('31000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000e', 'Uncut video',
   timestamptz '2026-10-20 09:30+00');
insert into public.evidence_files (application_id, evidence_type, status, created_by) values
  ('31000000-0000-0000-0000-000000000001', 'video', 'accepted', '00000000-0000-0000-0000-00000000000a'),
  ('31000000-0000-0000-0000-000000000001', 'photo', 'uploaded', '00000000-0000-0000-0000-00000000000a'),
  ('31000000-0000-0000-0000-000000000001', 'photo', 'superseded', '00000000-0000-0000-0000-00000000000a');

create or replace function pg_temp.ids(p_bucket text, p_filters jsonb default '{}', p_limit int default 50,
                                       p_offset int default 0) returns uuid[]
language sql as $$
  select coalesce(array_agg(q.id order by q.submitted_at nulls last, q.id), '{}')
  from public.staff_queue(p_bucket, p_filters, p_limit, p_offset) q;
$$;
-- called while `set local role authenticated` is active (same pattern as 06_evidence.test.sql)
grant execute on function pg_temp.ids(text, jsonb, int, int) to public;

-- pure bucket rule
select is(public.staff_bucket('draft', null, null, null, false, true, true, true), null, 'hidden statuses have no bucket');
select is(public.staff_bucket('appeal', null, gen_random_uuid(), null, false, true, false, false), 'review', 'admin: appeal is in review');
select is(public.staff_buckets_for(true, true, true), array['todo','unassigned','decision','review','waiting','finished'],
  'admin+expert buckets; committee buckets not added for admins');
select is(public.staff_buckets_for(false, true, true), array['todo','waiting','finished','vote','voted'], 'expert+committee buckets');

-- expert E
select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select is(pg_temp.ids('todo'), array['31000000-0000-0000-0000-000000000001']::uuid[], 'E: todo');
select is(pg_temp.ids('waiting'), array['31000000-0000-0000-0000-000000000003']::uuid[], 'E: waiting');
select is(pg_temp.ids('finished'), array['31000000-0000-0000-0000-000000000005']::uuid[], 'E: finished');
select is(pg_temp.ids('unassigned') || pg_temp.ids('decision') || pg_temp.ids('vote'), '{}'::uuid[], 'E sees no other buckets');
select results_eq($$ select bucket, count from public.staff_queue_counts() $$,
  $$ values ('todo', 1::bigint), ('waiting', 1::bigint), ('finished', 1::bigint) $$, 'E: counts');
select is((select q.next_due_at from public.staff_queue('waiting') q), timestamptz '2026-10-20 09:30+00', 'E: next due date');
select is((select array[q.evidence_total, q.evidence_assessed, q.days_in_review] from public.staff_queue('todo') q),
  array[2, 1, 3], 'E: evidence counts skip superseded; days in review');
select is((select q.expert_name from public.staff_queue('todo') q), 'Expert E', 'E reads own name');
reset role;

-- super admin S
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select is(pg_temp.ids('unassigned'), array['31000000-0000-0000-0000-000000000002']::uuid[], 'S: unassigned');
select is(pg_temp.ids('decision'),
  array['31000000-0000-0000-0000-000000000004', '31000000-0000-0000-0000-000000000007']::uuid[],
  'S: decision = committee_review + approve/reject recommendation, oldest first');
select is(pg_temp.ids('review'), array['31000000-0000-0000-0000-000000000001']::uuid[], 'S: review');
select is(pg_temp.ids('waiting'), array['31000000-0000-0000-0000-000000000003']::uuid[], 'S: waiting');
select is(pg_temp.ids('finished'), array['31000000-0000-0000-0000-000000000005']::uuid[], 'S: finished');
select results_eq($$ select bucket, count from public.staff_queue_counts() $$,
  $$ values ('unassigned', 1::bigint), ('decision', 2::bigint), ('review', 1::bigint),
            ('waiting', 1::bigint), ('finished', 1::bigint) $$, 'S: counts, zero buckets included, display order');
select is((select q.latest_recommendation::text from public.staff_queue('decision') q
           where q.id = '31000000-0000-0000-0000-000000000007'), 'approve', 'S: latest recommendation');
select is((select q.expert_name from public.staff_queue('review') q), 'Expert E', 'S reads expert names');
-- filters
select is(pg_temp.ids('unassigned', '{"q":"000002"}'), array['31000000-0000-0000-0000-000000000002']::uuid[], 'q matches number');
select is(pg_temp.ids('decision', '{"q":"pilaf"}'), array['31000000-0000-0000-0000-000000000004']::uuid[], 'q matches title, any case');
select is(pg_temp.ids('decision', '{"q":"%"}'), '{}'::uuid[], 'q escapes LIKE wildcards');
select is(pg_temp.ids('decision', '{"country_code":"uz"}'), array['31000000-0000-0000-0000-000000000004']::uuid[], 'country filter');
select is(pg_temp.ids('review', '{"expert_id":"00000000-0000-0000-0000-00000000000f"}'), '{}'::uuid[], 'expert filter');
select is(pg_temp.ids('decision', '{"submitted_from":"2026-09-02","submitted_to":"2026-09-05"}'),
  array['31000000-0000-0000-0000-000000000007']::uuid[], 'date range is inclusive');
select is(pg_temp.ids('decision', '{"category_id":"20000000-0000-0000-0000-000000000001"}', 1, 1),
  array['31000000-0000-0000-0000-000000000007']::uuid[], 'paging with category filter');
select is((select q.total_count from public.staff_queue('decision', '{}', 1, 0) q), 2::bigint, 'total_count ignores limit');
select is((select count(*)::int from public.staff_queue('decision', '{}', 0, 0)), 1, 'limit is clamped to at least 1');
reset role;

-- committee C votes, D has not
select pg_temp.login('00000000-0000-0000-0000-00000000000c');
set local role authenticated;
insert into public.committee_reviews (application_id, vote) values ('31000000-0000-0000-0000-000000000004', 'approve');
select results_eq($$ select bucket, count from public.staff_queue_counts() $$,
  $$ values ('vote', 0::bigint), ('voted', 1::bigint) $$, 'C: voted after voting');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000d');
set local role authenticated;
select is(pg_temp.ids('vote'), array['31000000-0000-0000-0000-000000000004']::uuid[], 'D: awaiting vote');
reset role;

-- guards
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal1');
set local role authenticated;
select throws_ok($$ select * from public.staff_queue('todo') $$, 'P0001', 'FORBIDDEN', 'aal1 is refused');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select * from public.staff_queue_counts() $$, 'P0001', 'FORBIDDEN', 'non-staff is refused');
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `supabase start && npm run db:reset && npm run db:test`
Expected: `18_staff_queue.test.sql` fails with `function public.staff_bucket(...) does not exist`; all other files pass.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20261008000500_staff_queue.sql`:

```sql
-- Sub-project 2a: server-side staff queue for the web Expert Portal.
-- staff_bucket is the SQL twin of mobile bucketOf (mobile/src/lib/staff/queue.ts) plus committee buckets.
-- A user with several roles gets the first match in the order expert -> admin -> committee.
create or replace function public.staff_bucket(
  p_status public.application_status, p_assigned uuid, p_uid uuid, p_latest public.review_recommendation,
  p_voted boolean, p_is_admin boolean, p_is_expert boolean, p_is_committee boolean
) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_status in ('draft', 'submitted', 'pre_check') then null
    when p_is_expert and p_assigned = p_uid and p_status = 'under_review' then 'todo'
    when p_status in ('approved', 'rejected', 'certified') then 'finished'
    when p_is_admin then case
      when p_status in ('under_review', 'additional_evidence') and p_assigned is null then 'unassigned'
      when p_status = 'committee_review' then 'decision'
      when p_status = 'under_review' and p_latest in ('approve', 'reject') then 'decision'
      when p_status = 'additional_evidence' then 'waiting'
      else 'review' end
    when p_is_expert and p_assigned = p_uid then
      case when p_status = 'additional_evidence' then 'waiting' else 'finished' end
    when p_is_committee and p_status = 'committee_review' then
      case when p_voted then 'voted' else 'vote' end
    else null end;
$$;

-- Tabs in display order. Committee buckets are not offered to super admins (their committee cases are in "decision").
create or replace function public.staff_buckets_for(p_admin boolean, p_expert boolean, p_committee boolean)
returns text[]
language sql immutable set search_path = '' as $$
  select case
      when p_admin then (case when p_expert then array['todo'] else array[]::text[] end)
                        || array['unassigned', 'decision', 'review', 'waiting', 'finished']
      when p_expert then array['todo', 'waiting', 'finished']
      else array[]::text[] end
    || case when p_committee and not p_admin then array['vote', 'voted'] else array[]::text[] end;
$$;

create or replace function public.staff_queue(
  p_bucket text, p_filters jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0
) returns table (
  id uuid, application_number text, status public.application_status, title text, holder_name text,
  country_code char(2), category_name jsonb, assigned_expert_id uuid, expert_name text,
  submitted_at timestamptz, updated_at timestamptz, latest_recommendation public.review_recommendation,
  evidence_total int, evidence_assessed int, next_due_at timestamptz, days_in_review int, total_count bigint
)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.has_role('super_admin');
  v_expert boolean := public.has_role('expert');
  v_committee boolean := public.has_role('committee');
  v_q text := nullif(btrim(coalesce(p_filters ->> 'q', '')), '');
  v_like text;
begin
  if not (v_admin or v_expert or v_committee) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  if v_q is not null then
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return query
  with base as (
    select a.*, lr.recommendation as latest_rec,
           exists (select 1 from public.committee_reviews c
                   where c.application_id = a.id and c.member_id = v_uid) as voted
    from public.applications a
    left join lateral (
      select r.recommendation from public.expert_reviews r
      where r.application_id = a.id order by r.created_at desc limit 1
    ) lr on true
    where a.status not in ('draft', 'submitted', 'pre_check')
      and (v_like is null or a.application_number ilike v_like or a.title ilike v_like)
      and (p_filters ->> 'category_id' is null or a.category_id = (p_filters ->> 'category_id')::uuid)
      and (p_filters ->> 'country_code' is null or a.country_code = upper(p_filters ->> 'country_code'))
      and (p_filters ->> 'expert_id' is null or a.assigned_expert_id = (p_filters ->> 'expert_id')::uuid)
      and (p_filters ->> 'submitted_from' is null or a.submitted_at >= (p_filters ->> 'submitted_from')::date)
      and (p_filters ->> 'submitted_to' is null or a.submitted_at < (p_filters ->> 'submitted_to')::date + 1)
  ), picked as (
    select b.* from base b
    where public.staff_bucket(b.status, b.assigned_expert_id, v_uid, b.latest_rec, b.voted,
                              v_admin, v_expert, v_committee) = p_bucket
  )
  select p.id, p.application_number, p.status, p.title, p.holder_name, p.country_code,
         rc.name, p.assigned_expert_id, pr.full_name, p.submitted_at, p.updated_at, p.latest_rec,
         (select count(*)::int from public.evidence_files f
          where f.application_id = p.id and f.status <> 'superseded'),
         (select count(*)::int from public.evidence_files f
          where f.application_id = p.id and f.status in ('accepted', 'rejected')),
         (select min(er.due_at) from public.evidence_requests er
          where er.application_id = p.id and er.resolved_at is null),
         case when p.submitted_at is null then 0
              else greatest(0, floor(extract(epoch from now() - p.submitted_at) / 86400))::int end,
         count(*) over ()
  from picked p
  left join public.record_categories rc on rc.id = p.category_id
  left join public.profiles pr on pr.id = p.assigned_expert_id
  order by p.submitted_at asc nulls last, p.id
  limit greatest(1, least(coalesce(p_limit, 50), 100)) offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.staff_queue_counts()
returns table (bucket text, count bigint)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.has_role('super_admin');
  v_expert boolean := public.has_role('expert');
  v_committee boolean := public.has_role('committee');
begin
  if not (v_admin or v_expert or v_committee) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  return query
  with tabs as (
    select t.bucket, t.ord
    from unnest(public.staff_buckets_for(v_admin, v_expert, v_committee)) with ordinality as t(bucket, ord)
  ), counted as (
    select public.staff_bucket(a.status, a.assigned_expert_id, v_uid, lr.recommendation,
             exists (select 1 from public.committee_reviews c where c.application_id = a.id and c.member_id = v_uid),
             v_admin, v_expert, v_committee) as bucket,
           count(*) as n
    from public.applications a
    left join lateral (
      select r.recommendation from public.expert_reviews r
      where r.application_id = a.id order by r.created_at desc limit 1
    ) lr on true
    where a.status not in ('draft', 'submitted', 'pre_check')
    group by 1
  )
  select t.bucket, coalesce(c.n, 0)::bigint
  from tabs t left join counted c on c.bucket = t.bucket
  order by t.ord;
end $$;

create index if not exists applications_status_submitted_idx on public.applications (status, submitted_at);

revoke execute on function
  public.staff_bucket(public.application_status, uuid, uuid, public.review_recommendation, boolean, boolean, boolean, boolean),
  public.staff_buckets_for(boolean, boolean, boolean),
  public.staff_queue(text, jsonb, int, int),
  public.staff_queue_counts()
from public, anon;
grant execute on function
  public.staff_bucket(public.application_status, uuid, uuid, public.review_recommendation, boolean, boolean, boolean, boolean),
  public.staff_buckets_for(boolean, boolean, boolean),
  public.staff_queue(text, jsonb, int, int),
  public.staff_queue_counts()
to authenticated, service_role;
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm run db:reset && npm run db:test && npm run db:lint`
Expected: all pgTAP files pass (`18_staff_queue.test.sql .. ok`); lint prints no warnings for the new functions.

If a `results_eq` fails only on the `count` column type, cast in the test is already `::bigint`; check that the function returns `bigint`, not `int`.

- [ ] **Step 5: Regenerate types and check Edge Functions still compile**

Run: `npm run db:types && npm run fn:check`
Expected: `shared/database.types.ts` gains `staff_queue`, `staff_queue_counts`, `staff_bucket`, `staff_buckets_for` under `Functions`; `fn:check` passes.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261008000500_staff_queue.sql supabase/tests/database/18_staff_queue.test.sql shared/database.types.ts supabase/functions/_shared/database.types.ts
git commit -m "feat(db): server-side staff queue with buckets, filters and paging

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Staff notifications (case assigned, committee review)

**Files:**
- Create: `supabase/migrations/20261008000600_staff_notifications.sql`
- Create: `supabase/tests/database/19_staff_notifications.test.sql`

**Interfaces:**
- Produces notification rows:
  - `type = 'case_assigned'`, `user_id` = the newly assigned expert, `payload = {application_id, application_number}`.
  - `type = 'committee_review'`, `user_id` = every `committee` user except the applicant, same payload.
  - Existing `status_changed` notification to the applicant is unchanged.

- [ ] **Step 1: Write the failing pgTAP test**

Create `supabase/tests/database/19_staff_notifications.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'f@test.local'),
  ('00000000-0000-0000-0000-00000000000c', 'c@test.local'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local'),
  ('00000000-0000-0000-0000-000000000005', 's@test.local');
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-00000000000f', 'expert'),
  ('00000000-0000-0000-0000-00000000000c', 'committee'),
  ('00000000-0000-0000-0000-00000000000d', 'committee'),
  ('00000000-0000-0000-0000-00000000000a', 'committee'), -- the applicant is also a committee member
  ('00000000-0000-0000-0000-000000000005', 'super_admin');
insert into public.applications (id, application_number, applicant_id, category_id, title, country_code, status)
values ('32000000-0000-0000-0000-000000000001', 'APP-2026-000101', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ', 'under_review');

create or replace function pg_temp.count(p_user uuid, p_type text) returns int
language sql as $$
  select count(*)::int from public.notifications
  where user_id = p_user and type = p_type and payload ->> 'application_id' = '32000000-0000-0000-0000-000000000001';
$$;

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ select public.assign_expert('32000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-00000000000e') $$, 'admin assigns E');
reset role;
select is(pg_temp.count('00000000-0000-0000-0000-00000000000e', 'case_assigned'), 1, 'E is notified once');
select is((select payload ->> 'application_number' from public.notifications
           where user_id = '00000000-0000-0000-0000-00000000000e' and type = 'case_assigned'),
  'APP-2026-000101', 'payload carries the application number');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select public.assign_expert('32000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e');
select public.assign_expert('32000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000f');
reset role;
select is(pg_temp.count('00000000-0000-0000-0000-00000000000e', 'case_assigned'), 1, 'same expert again: no new notification');
select is(pg_temp.count('00000000-0000-0000-0000-00000000000f', 'case_assigned'), 1, 'reassignment notifies F');

-- F refers the case to the committee
select pg_temp.login('00000000-0000-0000-0000-00000000000f');
set local role authenticated;
select public.submit_expert_review('32000000-0000-0000-0000-000000000001', 'Needs a committee view', 'committee');
reset role;
select is(pg_temp.count('00000000-0000-0000-0000-00000000000c', 'committee_review')
        + pg_temp.count('00000000-0000-0000-0000-00000000000d', 'committee_review'), 2, 'every committee member is notified');
select is(pg_temp.count('00000000-0000-0000-0000-00000000000a', 'committee_review'), 0, 'the applicant is not, even as a member');
select is(pg_temp.count('00000000-0000-0000-0000-00000000000a', 'status_changed'), 1, 'applicant still gets status_changed');

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run db:reset && npm run db:test`
Expected: `19_staff_notifications.test.sql` fails at `E is notified once` (got 0).

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20261008000600_staff_notifications.sql`:

```sql
-- Sub-project 2a: notify staff. notifications_dispatch e-mails both types through `notify`.
create or replace function public.applications_notify_assigned_expert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, type, payload)
  values (new.assigned_expert_id, 'case_assigned',
          jsonb_build_object('application_id', new.id, 'application_number', new.application_number));
  return null;
end $$;

create trigger applications_notify_assigned_expert after update of assigned_expert_id on public.applications
  for each row when (new.assigned_expert_id is not null and new.assigned_expert_id is distinct from old.assigned_expert_id)
  execute function public.applications_notify_assigned_expert();

-- Replaces the version from 20261004001000_review.sql: adds committee notifications.
create or replace function public.applications_status_effects() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, type, payload)
  values (new.applicant_id, 'status_changed',
          jsonb_build_object('application_id', new.id, 'from', old.status, 'to', new.status));
  if old.status = 'additional_evidence' then
    update public.evidence_requests set resolved_at = now()
    where application_id = new.id and resolved_at is null;
  end if;
  if new.status = 'committee_review' then
    insert into public.notifications (user_id, type, payload)
    select distinct s.user_id, 'committee_review',
           jsonb_build_object('application_id', new.id, 'application_number', new.application_number)
    from public.staff_roles s
    where s.role = 'committee' and s.user_id <> new.applicant_id;
  end if;
  return null;
end $$;

revoke execute on function public.applications_notify_assigned_expert() from public, anon, authenticated;
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm run db:reset && npm run db:test && npm run db:lint`
Expected: all files pass, including `10_review.test.sql` (its plan counts did not change: committee members there get extra `committee_review` rows, but no assertion counts all notifications — if one does, it fails here; then filter that assertion by `type = 'status_changed'`).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261008000600_staff_notifications.sql supabase/tests/database/19_staff_notifications.test.sql
git commit -m "feat(db): notify experts on assignment and committee members on referral

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: `notify` e-mails for staff notifications with portal links

**Files:**
- Modify: `supabase/functions/_shared/email-templates.ts`
- Modify: `supabase/functions/notify/handler.ts`
- Modify: `supabase/functions/notify/index.ts`
- Modify: `supabase/functions/.env.example`
- Test: `supabase/functions/tests/email.test.ts`, `supabase/functions/tests/notify.test.ts`

**Interfaces:**
- Consumes: notification types `case_assigned`, `committee_review` from Task 2.
- Produces: `EmailType` gains `"case_assigned" | "committee_review"`; `NotifyDeps.portalUrl?: string`; env `PORTAL_URL`.

- [ ] **Step 1: Write the failing tests**

Append to `supabase/functions/tests/email.test.ts`:

```ts
Deno.test("staff e-mails name the application in both languages", () => {
  const data = { application_number: "APP-2026-000101", record_title: "Most push-ups" };
  const en = renderEmail("case_assigned", "en", data);
  assertEquals(en.subject, "GBR: a case is assigned to you");
  assertStringIncludes(en.text, "APP-2026-000101 “Most push-ups”");
  const ru = renderEmail("committee_review", "ru", data);
  assertEquals(ru.subject, "GBR: дело ждёт голоса комиссии");
  assertStringIncludes(ru.text, "APP-2026-000101 «Most push-ups»");
});
```

(Check the file's existing imports; add `assertStringIncludes` to the `@std/assert` import if it is missing.)

Append to `supabase/functions/tests/notify.test.ts`:

```ts
Deno.test("staff notifications are e-mailed with a portal link, not an app link", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "case_assigned", { application_number: "APP-2026-000101" });
  const mailer = memoryMailer();
  const handler = makeHandler({ ...s.d, mailer, linkBase: "https://gbr.example", portalUrl: "https://portal.gbr.example/" });
  const r = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body.sent, true);
  assertEquals(mailer.sent[0].subject, "GBR: a case is assigned to you");
  assertStringIncludes(mailer.sent[0].text, `https://portal.gbr.example/case/${s.appId}`);
  assert(!mailer.sent[0].text.includes("https://gbr.example/a/"));
});

Deno.test("committee referral without PORTAL_URL has no link line", async () => {
  const s = await setup("ru");
  const id = await insertNotification(s, "committee_review", {});
  const mailer = memoryMailer();
  const r = await call(makeHandler({ ...s.d, mailer, linkBase: "https://gbr.example" }), "notify",
    { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body.sent, true);
  assertEquals(mailer.sent[0].subject, "GBR: дело ждёт голоса комиссии");
  assert(!mailer.sent[0].text.includes("http"));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `supabase start && npm run db:reset && npm run fn:test -- --filter "staff|committee referral"`
Expected: FAIL — type errors (`"case_assigned"` not assignable to `EmailType`, `portalUrl` not in `NotifyDeps`).

- [ ] **Step 3: Add the templates**

In `supabase/functions/_shared/email-templates.ts`:

Change the type line to:

```ts
export type EmailType =
  | "witness_invite"
  | "status_changed"
  | "payment_received"
  | "message_received"
  | "evidence_due"
  | "case_assigned"
  | "committee_review";
```

Add to `TEMPLATES.en` (after `evidence_due`):

```ts
    case_assigned: {
      subject: "GBR: a case is assigned to you",
      lines: ["Application {application_number} “{record_title}” is assigned to you for expert review."],
    },
    committee_review: {
      subject: "GBR: a case awaits the committee's vote",
      lines: ["Application {application_number} “{record_title}” has been referred to the committee. Please review it and vote."],
    },
```

Add to `TEMPLATES.ru` (after `evidence_due`):

```ts
    case_assigned: {
      subject: "GBR: вам назначено дело",
      lines: ["Заявка {application_number} «{record_title}» назначена вам на экспертизу."],
    },
    committee_review: {
      subject: "GBR: дело ждёт голоса комиссии",
      lines: ["Заявка {application_number} «{record_title}» передана на рассмотрение комиссии. Ознакомьтесь с ней и проголосуйте."],
    },
```

- [ ] **Step 4: Send them from `notify` with portal links**

In `supabase/functions/notify/handler.ts`:

Replace the `NotifyDeps` interface with:

```ts
export interface NotifyDeps extends BaseDeps {
  mailer: Mailer;
  linkBase?: string; // applicant case link {linkBase}/a/{application_id}; empty = no link in the e-mail
  portalUrl?: string; // staff case link {portalUrl}/case/{application_id}; empty = no link in the e-mail
}

// Sent to GBR staff: they open cases in the web portal, not in the app.
const STAFF_TYPES = ["case_assigned", "committee_review"];
```

Replace the `emailed` expression with:

```ts
    const emailed = ["payment_received", "message_received", "evidence_due", ...STAFF_TYPES].includes(n.type) ||
      (n.type === "status_changed" && EMAILED_STATUSES.includes(String(payload.to)));
```

Replace the two lines that build `case_url`:

```ts
      const base = (deps.linkBase ?? "").replace(/\/+$/, "");
      if (base) data.case_url = `${base}/a/${encodeURIComponent(payload.application_id)}`;
```

with:

```ts
      const id = encodeURIComponent(payload.application_id);
      const portal = (deps.portalUrl ?? "").replace(/\/+$/, "");
      const base = (deps.linkBase ?? "").replace(/\/+$/, "");
      if (STAFF_TYPES.includes(n.type)) {
        if (portal) data.case_url = `${portal}/case/${id}`;
      } else if (base) {
        data.case_url = `${base}/a/${id}`;
      }
```

In `supabase/functions/notify/index.ts` replace the `Deno.serve` line with:

```ts
Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  mailer: mailerFromEnv(),
  linkBase: Deno.env.get("APP_LINK_BASE") ?? "",
  portalUrl: Deno.env.get("PORTAL_URL") ?? "",
}));
```

In `supabase/functions/.env.example`, add after the `APP_LINK_BASE` line:

```
# Web Expert Portal origin, e.g. https://portal.example.org — staff e-mails link to {PORTAL_URL}/case/{id}; empty = no link
PORTAL_URL=
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm run db:reset && npm run fn:test && npm run fn:check`
Expected: all Deno tests pass, type check clean.

- [ ] **Step 6: Commit**

```bash
git add supabase/functions
git commit -m "feat(fn): e-mail staff about assignments and committee referrals with portal links

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 4: `web/` scaffold — Vite, Mantine, i18n, Supabase client, error mapping, test harness

**Files:**
- Create: `web/package.json`, `web/tsconfig.json`, `web/vite.config.ts`, `web/index.html`, `web/.gitignore`, `web/.env.example`, `web/scripts/write-env.sh`
- Create: `web/src/main.tsx`, `web/src/App.tsx`, `web/src/Providers.tsx`, `web/src/theme.ts`, `web/src/vite-env.d.ts`
- Create: `web/src/lib/supabase.ts`, `web/src/lib/functions.ts`, `web/src/lib/i18n.ts`, `web/src/lib/errors.ts`, `web/src/lib/useLoad.ts`
- Create: `web/src/components/LoadState.tsx`
- Create: `web/src/locales/en.json`, `web/src/locales/ru.json`
- Create: `web/src/test/setup.ts`, `web/src/test/render.tsx`
- Test: `web/src/lib/__tests__/locales.test.ts`, `web/src/lib/__tests__/errors.test.ts`, `web/src/lib/__tests__/i18n.test.ts`, `web/src/lib/__tests__/useLoad.test.tsx`
- Modify: root `package.json` (scripts)

**Interfaces:**
- Produces:
  - `supabase` — typed `SupabaseClient<Database>` (`web/src/lib/supabase.ts`).
  - `callFunction<T>(name: string, opts?: { method?: 'GET' | 'POST'; body?: unknown; query?: Record<string, string>; auth?: boolean }): Promise<T>`; `class FunctionError extends Error { status: number; code: string; body: Record<string, unknown> }` (`functions.ts`).
  - `i18n` (default export), `type Lang = 'en' | 'ru'`, `setLanguage(lang: Lang): void`, `formatDate(iso: string | null | undefined, withTime?: boolean): string`, `loc(v: unknown, fallback?: string): string` (`i18n.ts`).
  - `errorCode(e: unknown): string`, `errorMessage(e: unknown, overrides?: Record<string, string>): string` (`errors.ts`).
  - `useLoad<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | null; error: unknown; loading: boolean; reload: () => void }` (`useLoad.ts`).
  - `<Loading />`, `<ErrorState error={unknown} onRetry={() => void} />` (`components/LoadState.tsx`).
  - `<Providers>` — Mantine + dates + notifications (`Providers.tsx`); `theme` (`theme.ts`).
  - Test helper `renderUi(ui: ReactElement, opts?: { route?: string; path?: string })` (`test/render.tsx`): wraps in `Providers` and a `MemoryRouter`; with `path`, renders `ui` as the element of that route pattern so `useParams` works.
  - Every i18n key used by Tasks 7–14 already exists in `en.json`/`ru.json` from this task.

- [ ] **Step 1: Create the package and install dependencies**

Create `web/package.json`:

```json
{
  "name": "gbr-web",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -p . && vite build",
    "preview": "vite preview",
    "typecheck": "tsc -p .",
    "test": "vitest run"
  }
}
```

Run:

```bash
cd web
npm i react@19 react-dom@19 react-router@7 @mantine/core@8 @mantine/hooks@8 @mantine/dates@8 @mantine/notifications@8 dayjs @supabase/supabase-js@2 i18next react-i18next
npm i -D vite @vitejs/plugin-react typescript @types/react@19 @types/react-dom@19 @types/node vitest jsdom @testing-library/react @testing-library/user-event @testing-library/jest-dom
cd ..
```

Expected: `web/package-lock.json` and `web/node_modules/` created, no peer-dependency errors. Mantine is pinned to major 8 because the code below uses its API (string date values in `@mantine/dates`).

- [ ] **Step 2: Config files**

`web/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noUnusedLocals": true,
    "types": ["vite/client", "vitest/globals", "@testing-library/jest-dom"],
    "paths": { "@shared/*": ["../shared/*"] }
  },
  "include": ["src", "../shared", "vite.config.ts"]
}
```

`web/vite.config.ts`:

```ts
/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@shared': fileURLToPath(new URL('../shared', import.meta.url)) } },
  server: { port: 5173, strictPort: true, fs: { allow: ['..'] } },
  test: {
    // scan from the repo root so shared/staff tests run here too
    dir: '..',
    include: ['web/src/**/*.test.{ts,tsx}', 'shared/**/*.test.ts'],
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    env: { VITE_SUPABASE_URL: 'http://127.0.0.1:54321', VITE_SUPABASE_ANON_KEY: 'test-anon-key' },
  },
});
```

`web/index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700&family=Unbounded:wght@500;600&display=swap" rel="stylesheet" />
    <title>GBR Expert Portal</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`web/.gitignore`:

```
dist/
```

`web/.env.example`:

```
# Local values: run `npm run web:env` (writes .env.local from `supabase status`).
# Production: the project URL and the anon key. Never put the service-role key here.
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
```

`web/scripts/write-env.sh` (then `chmod +x web/scripts/write-env.sh`):

```bash
#!/usr/bin/env bash
# Writes web/.env.local from the running local Supabase.
set -euo pipefail
cd "$(dirname "$0")/.."

STATUS="$(cd .. && supabase status -o env)"
get() { printf '%s\n' "$STATUS" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" | head -1; }

API_URL="$(get API_URL)"
ANON_KEY="$(get ANON_KEY)"
[ -n "$API_URL" ] && [ -n "$ANON_KEY" ] || { echo "supabase status gave no API_URL/ANON_KEY (is supabase running?)" >&2; exit 1; }

printf 'VITE_SUPABASE_URL=%s\nVITE_SUPABASE_ANON_KEY=%s\n' "$API_URL" "$ANON_KEY" > .env.local
echo "Wrote web/.env.local (VITE_SUPABASE_URL=$API_URL)"
```

Add to the root `package.json` `scripts`:

```json
    "web:env": "web/scripts/write-env.sh",
    "web:dev": "npm --prefix web run dev",
    "web:build": "npm --prefix web run build",
    "web:test": "npm --prefix web test"
```

- [ ] **Step 3: Locales**

`web/src/locales/en.json`:

```json
{
  "app": {
    "title": "GBR Expert Portal",
    "brand": "GBR",
    "subtitle": "Expert Portal",
    "loading": "Loading…",
    "retry": "Try again",
    "cancel": "Cancel",
    "confirm": "Confirm",
    "back": "Back to cases",
    "none": "—"
  },
  "auth": {
    "title": "Sign in to the Expert Portal",
    "email": "E-mail",
    "password": "Password",
    "submit": "Sign in",
    "signOut": "Sign out",
    "noAccessTitle": "No access to the portal",
    "noAccessBody": "Your account has no expert, committee or super admin role. Ask a GBR super admin to grant one, then sign in again."
  },
  "mfa": {
    "enrollTitle": "Set up two-factor authentication",
    "enrollBody": "Scan the QR code with an authenticator app or enter the key by hand, then type the 6-digit code.",
    "start": "Set up the authenticator",
    "key": "Key",
    "qrAlt": "QR code for the authenticator app",
    "verifyTitle": "Enter the code",
    "verifyBody": "Open your authenticator app and enter the 6-digit code for GBR.",
    "submit": "Verify"
  },
  "header": {
    "language": "Language",
    "theme": "Switch light or dark theme",
    "account": "Account"
  },
  "role": {
    "expert": "Expert",
    "committee": "Committee",
    "super_admin": "Super admin",
    "country_officer": "Country officer",
    "finance": "Finance"
  },
  "status": {
    "draft": "Draft",
    "submitted": "Submitted",
    "pre_check": "Auto-check",
    "under_review": "Under review",
    "additional_evidence": "Evidence needed",
    "committee_review": "With the committee",
    "approved": "Approved",
    "rejected": "Rejected",
    "appeal": "Appeal",
    "certified": "Certified"
  },
  "recommendation": {
    "approve": "Approve",
    "reject": "Reject",
    "committee": "Refer to committee"
  },
  "vote": {
    "approve": "Approve",
    "reject": "Reject",
    "abstain": "Abstain"
  },
  "evidenceStatus": {
    "uploaded": "Not assessed",
    "processing": "Processing",
    "accepted": "Accepted",
    "rejected": "Rejected",
    "superseded": "Replaced"
  },
  "evidenceType": {
    "video": "Video",
    "photo": "Photo",
    "document": "Document",
    "protocol": "Protocol",
    "other": "Other"
  },
  "queue": {
    "title": "Cases",
    "bucket": {
      "todo": "Mine",
      "unassigned": "Unassigned",
      "decision": "Awaiting decision",
      "review": "In review",
      "waiting": "Waiting for applicant",
      "finished": "Finished",
      "vote": "Awaiting my vote",
      "voted": "I voted"
    },
    "search": "Number or title",
    "category": "Category",
    "country": "Country",
    "expert": "Expert",
    "submitted": "Submitted between",
    "col": {
      "number": "Number",
      "title": "Title",
      "category": "Category",
      "country": "Country",
      "expert": "Expert",
      "status": "Status",
      "days": "Days",
      "due": "Due",
      "evidence": "Evidence",
      "recommendation": "Recommendation"
    },
    "empty": "No cases in this list.",
    "total": "Cases: {{count}}",
    "keys": "/ search · j/k move · Enter open"
  },
  "case": {
    "applicant": "Applicant",
    "holder": "Record holder",
    "category": "Category",
    "measurement": "Result",
    "recordDate": "Date of the attempt",
    "place": "Place",
    "previous": "Previous record",
    "description": "Description",
    "fee": "Fee",
    "paid": "{{amount}}, paid {{date}}",
    "unpaid": "Not paid",
    "expert": "Expert",
    "unassigned": "Not assigned",
    "submitted": "Submitted",
    "witnesses": "Witnesses",
    "noWitnesses": "No witnesses.",
    "witnessStatus": {
      "pending": "Waiting",
      "verified": "Confirmed",
      "declined": "Declined"
    },
    "presence": "Confirmed being present",
    "audit": "Signature details",
    "auditIp": "IP address",
    "auditAgent": "Browser",
    "auditId": "ID, last 4 digits",
    "signed": "Signed {{date}}",
    "timeline": "Timeline",
    "tabs": {
      "evidence": "Evidence",
      "reviews": "Expert reviews",
      "votes": "Committee votes",
      "messages": "Messages"
    },
    "requests": "Evidence requests",
    "due": "Due {{date}}",
    "resolved": "Answered",
    "noEvidence": "No evidence uploaded.",
    "noReviews": "No expert reviews yet.",
    "noVotes": "No votes yet.",
    "votesSummary": "{{approve}} approve · {{reject}} reject · {{abstain}} abstain",
    "member": "Committee member",
    "versions": "Versions: {{count}}",
    "comments": "Comments: {{count}}"
  },
  "timeline": {
    "draft": "Draft",
    "payment": "Fee",
    "submitted": "Submitted",
    "review": "Expert review",
    "decision": "Decision",
    "certificate": "Certificate",
    "note": {
      "waiting": "Waiting",
      "now": "Now",
      "additionalEvidence": "Waiting for additional evidence",
      "committee": "With the committee",
      "done": "Done",
      "finished": "Finished {{date}}",
      "rejected": "Rejected {{date}}",
      "appeal": "Appeal",
      "approved": "Approved {{date}}",
      "issued": "Issued {{date}}",
      "afterApproval": "After approval"
    }
  },
  "messages": {
    "placeholder": "Write to the applicant",
    "send": "Send",
    "empty": "No messages yet.",
    "me": "You",
    "applicant": "Applicant",
    "gbr": "GBR"
  },
  "actions": {
    "requestEvidence": "Request evidence",
    "review": "Expert review",
    "vote": "Vote",
    "assign": "Assign expert",
    "approve": "Approve",
    "reject": "Reject",
    "submit": "Submit",
    "saved": "Saved",
    "stale": "The case has changed, data reloaded.",
    "requestMessage": "What the applicant needs to provide",
    "requestDays": "Due in, days",
    "requestDaysHint": "Leave empty for no deadline",
    "assessment": "Assessment",
    "recommendation": "Recommendation",
    "yourVote": "Your vote",
    "voteComment": "Comment, optional",
    "voteConfirm": "Your vote on {{number}} is final and cannot be changed. Submit it?",
    "expert": "Expert",
    "expertOption": "{{name}} · open cases: {{count}}",
    "approveConfirm": "Approve {{number}} “{{title}}”? A Record ID and a signed certificate will be issued.",
    "rejectConfirm": "Reject {{number}} “{{title}}”? The reason is sent to the applicant.",
    "reason": "Reason",
    "approved": "Approved: {{recordId}}, certificate {{certificate}}",
    "unnamedExpert": "Unnamed expert"
  },
  "evidence": {
    "versions": "Versions",
    "version": "Version {{n}}",
    "current": "current",
    "size": "Size",
    "sha": "SHA-256",
    "uploaded": "Uploaded",
    "fileName": "File",
    "download": "Download the file",
    "accept": "Accept",
    "reject": "Reject",
    "status": "Assessment",
    "comments": "Comments",
    "commentPlaceholder": "Comment for the applicant",
    "add": "Add",
    "noComments": "No comments yet.",
    "prev": "Previous file",
    "next": "Next file",
    "noFile": "No file uploaded.",
    "loadFailed": "The file could not be loaded.",
    "sizeMb": "{{n}} MB",
    "sizeKb": "{{n}} KB"
  },
  "notifications": {
    "title": "Notifications",
    "empty": "No notifications.",
    "case_assigned": "Case {{number}} is assigned to you",
    "committee_review": "Case {{number}} awaits the committee's vote",
    "status_changed": "Case status changed: {{status}}",
    "message_received": "New message about a case",
    "generic": "Notification"
  },
  "errors": {
    "INVALID_CREDENTIALS": "Wrong e-mail or password.",
    "EMAIL_NOT_CONFIRMED": "Confirm your e-mail first.",
    "ALREADY_VOTED": "You have already voted on this case."
  }
}
```

`web/src/locales/ru.json`:

```json
{
  "app": {
    "title": "GBR — портал эксперта",
    "brand": "GBR",
    "subtitle": "Портал эксперта",
    "loading": "Загрузка…",
    "retry": "Повторить",
    "cancel": "Отмена",
    "confirm": "Подтвердить",
    "back": "К списку дел",
    "none": "—"
  },
  "auth": {
    "title": "Вход в портал эксперта",
    "email": "E-mail",
    "password": "Пароль",
    "submit": "Войти",
    "signOut": "Выйти",
    "noAccessTitle": "Нет доступа к порталу",
    "noAccessBody": "У вашей учётной записи нет роли эксперта, члена комиссии или супер-администратора. Попросите супер-администратора GBR выдать роль и войдите снова."
  },
  "mfa": {
    "enrollTitle": "Настройте двухфакторную защиту",
    "enrollBody": "Отсканируйте QR-код приложением-аутентификатором или введите ключ вручную, затем введите 6-значный код.",
    "start": "Настроить аутентификатор",
    "key": "Ключ",
    "qrAlt": "QR-код для приложения-аутентификатора",
    "verifyTitle": "Введите код",
    "verifyBody": "Откройте приложение-аутентификатор и введите 6-значный код для GBR.",
    "submit": "Подтвердить"
  },
  "header": {
    "language": "Язык",
    "theme": "Светлая или тёмная тема",
    "account": "Учётная запись"
  },
  "role": {
    "expert": "Эксперт",
    "committee": "Комиссия",
    "super_admin": "Супер-администратор",
    "country_officer": "Представитель страны",
    "finance": "Финансы"
  },
  "status": {
    "draft": "Черновик",
    "submitted": "Подана",
    "pre_check": "Автопроверка",
    "under_review": "На рассмотрении",
    "additional_evidence": "Нужны доказательства",
    "committee_review": "У комиссии",
    "approved": "Одобрена",
    "rejected": "Отклонена",
    "appeal": "Апелляция",
    "certified": "Сертификат выпущен"
  },
  "recommendation": {
    "approve": "Одобрить",
    "reject": "Отклонить",
    "committee": "Передать комиссии"
  },
  "vote": {
    "approve": "За",
    "reject": "Против",
    "abstain": "Воздержаться"
  },
  "evidenceStatus": {
    "uploaded": "Не оценено",
    "processing": "Обработка",
    "accepted": "Принято",
    "rejected": "Отклонено",
    "superseded": "Заменено"
  },
  "evidenceType": {
    "video": "Видео",
    "photo": "Фото",
    "document": "Документ",
    "protocol": "Протокол",
    "other": "Другое"
  },
  "queue": {
    "title": "Дела",
    "bucket": {
      "todo": "Мои",
      "unassigned": "Без эксперта",
      "decision": "Ждут решения",
      "review": "На экспертизе",
      "waiting": "Ждут заявителя",
      "finished": "Завершённые",
      "vote": "Ждут моего голоса",
      "voted": "Я проголосовал"
    },
    "search": "Номер или название",
    "category": "Категория",
    "country": "Страна",
    "expert": "Эксперт",
    "submitted": "Поданы в период",
    "col": {
      "number": "Номер",
      "title": "Название",
      "category": "Категория",
      "country": "Страна",
      "expert": "Эксперт",
      "status": "Статус",
      "days": "Дней",
      "due": "Срок",
      "evidence": "Доказательства",
      "recommendation": "Рекомендация"
    },
    "empty": "В этом списке нет дел.",
    "total": "Дел: {{count}}",
    "keys": "/ поиск · j/k вверх-вниз · Enter открыть"
  },
  "case": {
    "applicant": "Заявитель",
    "holder": "Владелец рекорда",
    "category": "Категория",
    "measurement": "Результат",
    "recordDate": "Дата попытки",
    "place": "Место",
    "previous": "Предыдущий рекорд",
    "description": "Описание",
    "fee": "Сбор",
    "paid": "{{amount}}, оплачено {{date}}",
    "unpaid": "Не оплачено",
    "expert": "Эксперт",
    "unassigned": "Не назначен",
    "submitted": "Подана",
    "witnesses": "Свидетели",
    "noWitnesses": "Свидетелей нет.",
    "witnessStatus": {
      "pending": "Ждём ответа",
      "verified": "Подтвердил",
      "declined": "Отказался"
    },
    "presence": "Подтвердил присутствие",
    "audit": "Данные подписи",
    "auditIp": "IP-адрес",
    "auditAgent": "Браузер",
    "auditId": "Документ, последние 4 цифры",
    "signed": "Подписано {{date}}",
    "timeline": "Ход рассмотрения",
    "tabs": {
      "evidence": "Доказательства",
      "reviews": "Экспертизы",
      "votes": "Голоса комиссии",
      "messages": "Сообщения"
    },
    "requests": "Запросы доказательств",
    "due": "Срок {{date}}",
    "resolved": "Отвечено",
    "noEvidence": "Доказательств нет.",
    "noReviews": "Экспертиз пока нет.",
    "noVotes": "Голосов пока нет.",
    "votesSummary": "за: {{approve}} · против: {{reject}} · воздержались: {{abstain}}",
    "member": "Член комиссии",
    "versions": "Версий: {{count}}",
    "comments": "Комментариев: {{count}}"
  },
  "timeline": {
    "draft": "Черновик",
    "payment": "Сбор",
    "submitted": "Подача",
    "review": "Экспертиза",
    "decision": "Решение",
    "certificate": "Сертификат",
    "note": {
      "waiting": "Ожидается",
      "now": "Сейчас",
      "additionalEvidence": "Ждём дополнительные доказательства",
      "committee": "У комиссии",
      "done": "Готово",
      "finished": "Завершено {{date}}",
      "rejected": "Отклонено {{date}}",
      "appeal": "Апелляция",
      "approved": "Одобрено {{date}}",
      "issued": "Выпущен {{date}}",
      "afterApproval": "После одобрения"
    }
  },
  "messages": {
    "placeholder": "Сообщение заявителю",
    "send": "Отправить",
    "empty": "Сообщений пока нет.",
    "me": "Вы",
    "applicant": "Заявитель",
    "gbr": "GBR"
  },
  "actions": {
    "requestEvidence": "Запросить доказательства",
    "review": "Экспертиза",
    "vote": "Голосовать",
    "assign": "Назначить эксперта",
    "approve": "Одобрить",
    "reject": "Отклонить",
    "submit": "Отправить",
    "saved": "Сохранено",
    "stale": "Дело изменилось, данные обновлены.",
    "requestMessage": "Что нужно предоставить заявителю",
    "requestDays": "Срок, дней",
    "requestDaysHint": "Оставьте пустым, если срока нет",
    "assessment": "Заключение",
    "recommendation": "Рекомендация",
    "yourVote": "Ваш голос",
    "voteComment": "Комментарий, необязательно",
    "voteConfirm": "Голос по делу {{number}} окончательный, изменить его нельзя. Отправить?",
    "expert": "Эксперт",
    "expertOption": "{{name}} · открытых дел: {{count}}",
    "approveConfirm": "Одобрить {{number}} «{{title}}»? Будут выпущены Record ID и подписанный сертификат.",
    "rejectConfirm": "Отклонить {{number}} «{{title}}»? Причина будет отправлена заявителю.",
    "reason": "Причина",
    "approved": "Одобрено: {{recordId}}, сертификат {{certificate}}",
    "unnamedExpert": "Эксперт без имени"
  },
  "evidence": {
    "versions": "Версии",
    "version": "Версия {{n}}",
    "current": "текущая",
    "size": "Размер",
    "sha": "SHA-256",
    "uploaded": "Загружено",
    "fileName": "Файл",
    "download": "Скачать файл",
    "accept": "Принять",
    "reject": "Отклонить",
    "status": "Оценка",
    "comments": "Комментарии",
    "commentPlaceholder": "Комментарий для заявителя",
    "add": "Добавить",
    "noComments": "Комментариев пока нет.",
    "prev": "Предыдущий файл",
    "next": "Следующий файл",
    "noFile": "Файл не загружен.",
    "loadFailed": "Не удалось загрузить файл.",
    "sizeMb": "{{n}} МБ",
    "sizeKb": "{{n}} КБ"
  },
  "notifications": {
    "title": "Уведомления",
    "empty": "Уведомлений нет.",
    "case_assigned": "Вам назначено дело {{number}}",
    "committee_review": "Дело {{number}} ждёт голоса комиссии",
    "status_changed": "Статус дела изменён: {{status}}",
    "message_received": "Новое сообщение по делу",
    "generic": "Уведомление"
  },
  "errors": {
    "INVALID_CREDENTIALS": "Неверный e-mail или пароль.",
    "EMAIL_NOT_CONFIRMED": "Сначала подтвердите e-mail.",
    "ALREADY_VOTED": "Вы уже проголосовали по этому делу."
  }
}
```

Merge the backend error texts from the mobile app (portal keys win; mobile keys are added):

```bash
node -e '
const fs=require("fs");
for (const l of ["en","ru"]) {
  const web=JSON.parse(fs.readFileSync(`web/src/locales/${l}.json`,"utf8"));
  const mob=JSON.parse(fs.readFileSync(`mobile/src/locales/${l}.json`,"utf8"));
  web.errors={...mob.errors,...web.errors};
  fs.writeFileSync(`web/src/locales/${l}.json`,JSON.stringify(web,null,2)+"\n");
}'
```

Expected: both files now have `errors.generic`, `errors.FORBIDDEN`, `errors.TRANSITION_NOT_ALLOWED`, `errors.MFA_CODE_INVALID`, `errors.PG_42501`, `errors.PG_23505`, etc.

- [ ] **Step 4: Write the failing tests**

`web/src/lib/__tests__/locales.test.ts`:

```ts
import en from '../../locales/en.json';
import ru from '../../locales/ru.json';

type Tree = { [k: string]: string | Tree };
const flatten = (o: Tree, p = ''): Record<string, string> =>
  Object.entries(o).reduce((acc, [k, v]) => {
    const key = p ? `${p}.${k}` : k;
    return typeof v === 'object' ? { ...acc, ...flatten(v, key) } : { ...acc, [key]: v };
  }, {} as Record<string, string>);
const placeholders = (s: string) => s.match(/\{\{\w+\}\}/g)?.sort() ?? [];

test('en and ru have the same keys', () => {
  expect(Object.keys(flatten(ru as Tree)).sort()).toEqual(Object.keys(flatten(en as Tree)).sort());
});

test('placeholders match and no string is empty', () => {
  const e = flatten(en as Tree);
  const r = flatten(ru as Tree);
  for (const k of Object.keys(e)) {
    expect([k, placeholders(r[k])]).toEqual([k, placeholders(e[k])]);
    expect([k, e[k].trim().length > 0 && r[k].trim().length > 0]).toEqual([k, true]);
  }
});

test('every backend error the portal raises has a text', () => {
  const e = flatten(en as Tree);
  for (const code of ['FORBIDDEN', 'TRANSITION_NOT_ALLOWED', 'NOT_AN_EXPERT', 'MFA_CODE_INVALID', 'MFA_CODE_EXPIRED',
    'REASON_REQUIRED', 'MESSAGE_REQUIRED', 'ASSESSMENT_REQUIRED', 'COMMENT_REQUIRED', 'PG_42501', 'NETWORK', 'UNKNOWN']) {
    expect(e[`errors.${code}`]).toBeTruthy();
  }
});
```

`web/src/lib/__tests__/errors.test.ts`:

```ts
import { FunctionError } from '../functions';
import { errorCode, errorMessage } from '../errors';
import i18n from '../i18n';

beforeAll(() => i18n.changeLanguage('en'));

test('maps the error shapes the portal meets', () => {
  expect(errorCode(new FunctionError(409, 'TRANSITION_NOT_ALLOWED', 'x'))).toBe('TRANSITION_NOT_ALLOWED');
  expect(errorCode({ code: 'P0001', message: 'FORBIDDEN' })).toBe('FORBIDDEN');
  expect(errorCode({ code: '42501', message: 'new row violates row-level security policy' })).toBe('PG_42501');
  expect(errorCode({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe('INVALID_CREDENTIALS');
  expect(errorCode({ code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' })).toBe('MFA_CODE_INVALID');
  expect(errorCode(new TypeError('Failed to fetch'))).toBe('NETWORK');
  expect(errorCode(null)).toBe('UNKNOWN');
});

test('unknown codes fall back to the generic text with the code', () => {
  expect(errorMessage({ message: 'SOMETHING_NEW' })).toBe(i18n.t('errors.generic', { code: 'SOMETHING_NEW' }));
  expect(errorMessage({ message: 'FORBIDDEN' })).toBe(i18n.t('errors.FORBIDDEN'));
  expect(errorMessage({ code: '23505', message: 'dup' }, { PG_23505: 'errors.ALREADY_VOTED' })).toBe(i18n.t('errors.ALREADY_VOTED'));
});
```

`web/src/lib/__tests__/i18n.test.ts`:

```ts
import i18n, { formatDate, loc, setLanguage } from '../i18n';

afterEach(() => setLanguage('en'));

test('loc picks the UI language, then English, then any value', () => {
  setLanguage('ru');
  expect(loc({ en: 'Sport', ru: 'Спорт' })).toBe('Спорт');
  expect(loc({ en: 'Sport' })).toBe('Sport');
  expect(loc({ kk: 'Спорт' })).toBe('Спорт');
  expect(loc(null, 'x')).toBe('x');
  expect(loc('plain')).toBe('plain');
});

test('formatDate follows the language and handles empty values', () => {
  setLanguage('en');
  expect(formatDate('2026-10-08T10:00:00Z', false)).toContain('2026');
  expect(formatDate(null)).toBe('—');
  expect(i18n.language).toBe('en');
});
```

`web/src/lib/__tests__/useLoad.test.tsx`:

```tsx
import { act, renderHook, waitFor } from '@testing-library/react';
import { useLoad } from '../useLoad';

test('loads, exposes errors and reloads', async () => {
  let n = 0;
  const fn = vi.fn(async () => {
    n += 1;
    if (n === 1) throw new Error('boom');
    return n;
  });
  const { result } = renderHook(() => useLoad(fn, []));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect((result.current.error as Error).message).toBe('boom');
  act(() => result.current.reload());
  await waitFor(() => expect(result.current.data).toBe(2));
  expect(result.current.error).toBeNull();
});
```

- [ ] **Step 5: Run the tests to verify they fail**

Run: `npm run web:test`
Expected: FAIL — `Cannot find module '../functions'` / `'../errors'` / `'../i18n'` / `'../useLoad'`; `locales.test.ts` passes or fails only on the missing setup file.

- [ ] **Step 6: Implement the library code**

`web/src/vite-env.d.ts`:

```ts
/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
```

`web/src/lib/supabase.ts`:

```ts
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@shared/database.types';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
if (!url || !anonKey) throw new Error('Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see web/.env.example)');

export const supabase = createClient<Database>(url, anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});
```

`web/src/lib/functions.ts`:

```ts
import { supabase } from './supabase';

export class FunctionError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

interface CallOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  query?: Record<string, string>;
  auth?: boolean;
}

/** Calls a Supabase Edge Function and turns `{ error, message }` bodies into FunctionError. */
export async function callFunction<T>(name: string, opts: CallOptions = {}): Promise<T> {
  const base = import.meta.env.VITE_SUPABASE_URL.replace(/\/+$/, '');
  const params = new URLSearchParams(opts.query ?? {}).toString();
  const url = `${base}/functions/v1/${name}${params ? `?${params}` : ''}`;
  const headers: Record<string, string> = { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.auth !== false) {
    const { data } = await supabase.auth.getSession();
    if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  }
  let res: Response;
  try {
    res = await fetch(url, { method: opts.method ?? 'POST', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  } catch (e) {
    throw new FunctionError(0, 'NETWORK', e instanceof Error ? e.message : String(e));
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  if (!res.ok) {
    const code = typeof json.error === 'string' ? json.error : `HTTP_${res.status}`;
    throw new FunctionError(res.status, code, typeof json.message === 'string' ? json.message : text, json);
  }
  return json as T;
}
```

`web/src/lib/i18n.ts`:

```ts
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../locales/en.json';
import ru from '../locales/ru.json';

export type Lang = 'en' | 'ru';
const KEY = 'gbr.portal.lang';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'en' || saved === 'ru') return saved;
  } catch {
    // storage can be blocked; fall back to the browser language
  }
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ru: { translation: ru } },
  lng: initialLang(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export function setLanguage(lang: Lang): void {
  void i18n.changeLanguage(lang);
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // not persisted; the choice still applies to this tab
  }
  document.documentElement.lang = lang;
}

export function formatDate(iso: string | null | undefined, withTime = true): string {
  if (!iso) return '—';
  const opts: Intl.DateTimeFormatOptions = withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' };
  return new Intl.DateTimeFormat(i18n.language, opts).format(new Date(iso));
}

/** Picks the UI language from a jsonb i18n value such as {"en": "…", "ru": "…"}. */
export function loc(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v;
  if (!v || typeof v !== 'object') return fallback;
  const o = v as Record<string, unknown>;
  const pick = o[i18n.language] ?? o.en ?? Object.values(o)[0];
  return typeof pick === 'string' ? pick : fallback;
}

export default i18n;
```

`web/src/lib/errors.ts`:

```ts
import { FunctionError } from './functions';
import i18n from './i18n';

// Auth errors carry lower-case codes; the ones a user can act on get their own texts.
const AUTH_CODES: Record<string, string> = {
  invalid_credentials: 'INVALID_CREDENTIALS',
  email_not_confirmed: 'EMAIL_NOT_CONFIRMED',
  mfa_verification_failed: 'MFA_CODE_INVALID',
  mfa_verification_rejected: 'MFA_CODE_INVALID',
  mfa_challenge_expired: 'MFA_CODE_EXPIRED',
  over_request_rate_limit: 'RATE_LIMITED',
  session_not_found: 'UNAUTHENTICATED',
  refresh_token_not_found: 'UNAUTHENTICATED',
};

export function errorCode(e: unknown): string {
  if (e instanceof FunctionError) return e.code;
  if (e && typeof e === 'object') {
    const o = e as { code?: unknown; message?: unknown };
    if (typeof o.code === 'string' && AUTH_CODES[o.code]) return AUTH_CODES[o.code];
    if (typeof o.message === 'string' && /^[A-Z][A-Z0-9_]+$/.test(o.message)) return o.message;
    if (typeof o.code === 'string' && o.code) return `PG_${o.code}`;
  }
  if (e instanceof TypeError) return 'NETWORK';
  return 'UNKNOWN';
}

/** Translated message for any server error; `overrides` maps a code to a more specific i18n key. */
export function errorMessage(e: unknown, overrides: Record<string, string> = {}): string {
  const code = errorCode(e);
  const key = overrides[code] ?? `errors.${code}`;
  return i18n.exists(key) ? i18n.t(key) : i18n.t('errors.generic', { code });
}
```

`web/src/lib/useLoad.ts`:

```ts
import { useCallback, useEffect, useState } from 'react';

interface LoadState<T> { data: T | null; error: unknown; loading: boolean }

/** Runs `fn` when `deps` change or `reload()` is called; keeps the previous data while reloading. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): LoadState<T> & { reload: () => void } {
  const [state, setState] = useState<LoadState<T>>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => { if (active) setState({ data, error: null, loading: false }); },
      (error: unknown) => { if (active) setState((s) => ({ data: s.data, error, loading: false })); },
    );
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { ...state, reload };
}
```

- [ ] **Step 7: UI shell and test harness**

`web/src/theme.ts`:

```ts
import { createTheme, type MantineColorsTuple } from '@mantine/core';

// GBR navy #0B1F3A is the darkest shade; GBR red #C8102E is shade 8.
const navy: MantineColorsTuple = ['#eef2f8', '#d9e1ee', '#b0c0da', '#839cc5', '#5e7eb3', '#4669a8', '#395ea3', '#2b4e8f', '#1c3866', '#0B1F3A'];
const gbrRed: MantineColorsTuple = ['#ffe9ec', '#fdd2d7', '#f5a3ad', '#ee7181', '#e8475b', '#e52d43', '#e41e37', '#cb0f29', '#C8102E', '#9f0020'];
const steel: MantineColorsTuple = ['#f2f4f6', '#e4e8ec', '#c7cfd7', '#a7b3c0', '#8c9cac', '#7A8899', '#6f7f91', '#5d6c7e', '#526072', '#435264'];

export const theme = createTheme({
  primaryColor: 'navy',
  primaryShade: { light: 9, dark: 4 },
  colors: { navy, gbrRed, steel },
  fontFamily: 'Manrope, system-ui, -apple-system, sans-serif',
  headings: { fontFamily: 'Unbounded, Manrope, sans-serif', fontWeight: '600' },
  defaultRadius: 'md',
});
```

`web/src/Providers.tsx`:

```tsx
import { MantineProvider } from '@mantine/core';
import { DatesProvider } from '@mantine/dates';
import { Notifications } from '@mantine/notifications';
import 'dayjs/locale/ru';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { theme } from './theme';

export function Providers({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  return (
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <DatesProvider settings={{ locale: i18n.language }}>
        <Notifications position="top-right" />
        {children}
      </DatesProvider>
    </MantineProvider>
  );
}
```

`web/src/components/LoadState.tsx`:

```tsx
import { Alert, Button, Center, Loader, Stack } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../lib/errors';

export function Loading() {
  const { t } = useTranslation();
  return (
    <Center py="xl" aria-label={t('app.loading')}>
      <Loader />
    </Center>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Alert color="gbrRed" variant="light">
      <Stack gap="sm" align="flex-start">
        {errorMessage(error)}
        <Button size="xs" variant="light" color="gbrRed" onClick={onRetry}>{t('app.retry')}</Button>
      </Stack>
    </Alert>
  );
}
```

`web/src/App.tsx` (temporary; Task 7 replaces it with the router):

```tsx
import { Center, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';

export function App() {
  const { t } = useTranslation();
  return (
    <Center h="100vh">
      <Title order={2}>{t('app.title')}</Title>
    </Center>
  );
}
```

`web/src/main.tsx`:

```tsx
import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import '@mantine/notifications/styles.css';
import './lib/i18n';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Providers } from './Providers';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Providers>
      <App />
    </Providers>
  </StrictMode>,
);
```

`web/src/test/setup.ts`:

```ts
import '@testing-library/jest-dom/vitest';
import '../lib/i18n';

// jsdom lacks the browser APIs Mantine relies on
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
window.ResizeObserver = window.ResizeObserver ?? (ResizeObserverStub as unknown as typeof ResizeObserver);
window.HTMLElement.prototype.scrollIntoView = () => {};
```

`web/src/test/render.tsx`:

```tsx
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { Providers } from '../Providers';

/** Renders inside Mantine + a router. With `path`, `ui` is the element of that route so useParams works. */
export function renderUi(ui: ReactElement, { route = '/', path }: { route?: string; path?: string } = {}) {
  return render(
    <Providers>
      <MemoryRouter initialEntries={[route]}>
        {path ? <Routes><Route path={path} element={ui} /></Routes> : ui}
      </MemoryRouter>
    </Providers>,
  );
}
```

- [ ] **Step 8: Run tests, type check and build**

Run: `npm run web:test && npm --prefix web run build`
Expected: 4 test files pass; `tsc` clean; `vite build` writes `web/dist/`.

Then run `npm run web:env && npm run web:dev`, open `http://localhost:5173`: the page shows "GBR Expert Portal" in the GBR fonts. Stop the dev server.

- [ ] **Step 9: Commit**

```bash
git add web package.json
git commit -m "feat(web): portal scaffold with Mantine theme, i18n, Supabase client and test harness

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Shared staff rules in `shared/staff/` used by mobile and web

**Files:**
- Create: `shared/staff/roles.ts`, `shared/staff/permissions.ts`, `shared/staff/format.ts`, `shared/staff/mfa.ts`
- Test: `shared/staff/__tests__/roles.test.ts`, `shared/staff/__tests__/permissions.test.ts`, `shared/staff/__tests__/format.test.ts`, `shared/staff/__tests__/mfa.test.ts`
- Create: `mobile/metro.config.js`
- Modify: `mobile/src/lib/staff/roles.ts`, `mobile/src/lib/staff/permissions.ts`, `mobile/src/lib/staff/mfa.ts`, `mobile/src/lib/staff/queue.ts`, `mobile/src/lib/staff/actions.ts`, `mobile/src/lib/staff/evidence.ts`
- Modify tests: `mobile/src/lib/staff/__tests__/roles.test.ts`, `mobile/src/lib/staff/__tests__/permissions.test.ts`, plus any mobile file that builds a `StaffKind` literal (Step 6)

**Interfaces:**
- Produces (`shared/staff/*`, imported in web as `@shared/staff/…`, in mobile by relative path):
  - `type StaffRole`; `interface StaffKind { isAdmin: boolean; isExpert: boolean; isCommittee: boolean }`; `staffKind(roles: readonly StaffRole[]): StaffKind | null` — null unless one of expert/committee/super_admin.
  - `type AppStatus`; `interface CaseRef { status: AppStatus; assigned_expert_id: string | null }`; `canAssess(kind, app: CaseRef, userId): boolean`; `interface Actions { requestEvidence; review; vote; assign; decide: boolean }`; `availableActions(kind, app: CaseRef, userId: string, voted?: boolean): Actions`.
  - `daysInReview(submittedAt: string | null, now?: number): number`; `dueAt(days: number | null, now?: number): string | null`; `type ViewerKind = 'image' | 'video' | 'document'`; `viewerKind(mime: string): ViewerKind`.
  - `type MfaStep = 'enroll' | 'verify' | 'ready'`; `interface MfaState { step: MfaStep; factorId: string | null }`; `interface FactorLike { id: string; factor_type: string; status: string }`; `mfaStep(currentLevel: string | null, factors: FactorLike[]): MfaState`.
- Mobile keeps its own `staffKind` (null for committee-only users) and re-exports the rest unchanged.

- [ ] **Step 1: Write the failing shared tests**

`shared/staff/__tests__/roles.test.ts`:

```ts
import { staffKind } from '../roles';

test('portal staff kinds', () => {
  expect(staffKind([])).toBeNull();
  expect(staffKind(['finance', 'country_officer'])).toBeNull();
  expect(staffKind(['committee'])).toEqual({ isAdmin: false, isExpert: false, isCommittee: true });
  expect(staffKind(['expert', 'super_admin'])).toEqual({ isAdmin: true, isExpert: true, isCommittee: false });
});
```

`shared/staff/__tests__/permissions.test.ts`:

```ts
import { availableActions, canAssess, type CaseRef } from '../permissions';

const kind = (k: Partial<{ isAdmin: boolean; isExpert: boolean; isCommittee: boolean }>) =>
  ({ isAdmin: false, isExpert: false, isCommittee: false, ...k });
const app = (status: CaseRef['status'], assigned: string | null): CaseRef => ({ status, assigned_expert_id: assigned });
const none = { requestEvidence: false, review: false, vote: false, assign: false, decide: false };

test('canAssess mirrors can_assess_application', () => {
  expect(canAssess(kind({ isAdmin: true }), app('committee_review', null), 'a')).toBe(true);
  expect(canAssess(kind({ isExpert: true }), app('additional_evidence', 'me'), 'me')).toBe(true);
  expect(canAssess(kind({ isExpert: true }), app('committee_review', 'me'), 'me')).toBe(false);
  expect(canAssess(kind({ isCommittee: true }), app('committee_review', null), 'c')).toBe(false);
});

test('expert and admin actions', () => {
  expect(availableActions(kind({ isExpert: true }), app('under_review', 'me'), 'me'))
    .toEqual({ ...none, requestEvidence: true, review: true });
  expect(availableActions(kind({ isExpert: true }), app('under_review', 'other'), 'me')).toEqual(none);
  expect(availableActions(kind({ isAdmin: true }), app('under_review', 'e1'), 'a'))
    .toEqual({ ...none, requestEvidence: true, assign: true, decide: true });
  expect(availableActions(kind({ isAdmin: true }), app('additional_evidence', null), 'a')).toEqual({ ...none, assign: true });
  expect(availableActions(kind({ isAdmin: true }), app('certified', 'e1'), 'a')).toEqual(none);
});

test('committee members vote once on committee cases they did not review', () => {
  const c = kind({ isCommittee: true });
  expect(availableActions(c, app('committee_review', 'e1'), 'c')).toEqual({ ...none, vote: true });
  expect(availableActions(c, app('committee_review', 'e1'), 'c', true)).toEqual(none);
  expect(availableActions(c, app('under_review', 'e1'), 'c')).toEqual(none);
  expect(availableActions(kind({ isCommittee: true, isExpert: true }), app('committee_review', 'me'), 'me')).toEqual(none);
  expect(availableActions(kind({ isCommittee: true, isAdmin: true }), app('committee_review', 'e1'), 'a'))
    .toEqual({ ...none, vote: true, assign: true, decide: true });
});
```

`shared/staff/__tests__/format.test.ts`:

```ts
import { daysInReview, dueAt, viewerKind } from '../format';

test('daysInReview counts whole days, never negative', () => {
  const now = Date.parse('2026-10-08T12:00:00Z');
  expect(daysInReview('2026-10-05T13:00:00Z', now)).toBe(2);
  expect(daysInReview('2026-10-09T00:00:00Z', now)).toBe(0);
  expect(daysInReview(null, now)).toBe(0);
});

test('dueAt adds days or returns null', () => {
  expect(dueAt(14, Date.parse('2026-10-01T00:00:00Z'))).toBe('2026-10-15T00:00:00.000Z');
  expect(dueAt(null)).toBeNull();
});

test('viewerKind by mime type', () => {
  expect(viewerKind('image/png')).toBe('image');
  expect(viewerKind('video/mp4')).toBe('video');
  expect(viewerKind('application/pdf')).toBe('document');
});
```

`shared/staff/__tests__/mfa.test.ts`:

```ts
import { mfaStep } from '../mfa';

test('mfaStep picks enroll, verify or ready', () => {
  const verified = { id: 'f1', factor_type: 'totp', status: 'verified' };
  const unverified = { id: 'f0', factor_type: 'totp', status: 'unverified' };
  expect(mfaStep('aal1', [])).toEqual({ step: 'enroll', factorId: null });
  expect(mfaStep('aal1', [unverified])).toEqual({ step: 'enroll', factorId: null });
  expect(mfaStep('aal1', [verified])).toEqual({ step: 'verify', factorId: 'f1' });
  expect(mfaStep('aal2', [verified])).toEqual({ step: 'ready', factorId: 'f1' });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test`
Expected: the 4 `shared/staff/__tests__` files fail with `Cannot find module '../roles'` (etc.). If vitest reports *no* shared test files, the `dir`/`include` in `web/vite.config.ts` is wrong — fix it before going on (`npx vitest list` from `web/` shows the discovered files).

- [ ] **Step 3: Implement `shared/staff/`**

`shared/staff/roles.ts`:

```ts
import type { Database } from '../database.types';

export type StaffRole = Database['public']['Enums']['staff_role'];
export interface StaffKind { isAdmin: boolean; isExpert: boolean; isCommittee: boolean }

/** Roles served by the Expert Portal. Country officers and finance are not served yet. */
export function staffKind(roles: readonly StaffRole[]): StaffKind | null {
  const kind = {
    isAdmin: roles.includes('super_admin'),
    isExpert: roles.includes('expert'),
    isCommittee: roles.includes('committee'),
  };
  return kind.isAdmin || kind.isExpert || kind.isCommittee ? kind : null;
}
```

`shared/staff/permissions.ts`:

```ts
import type { Database } from '../database.types';
import type { StaffKind } from './roles';

export type AppStatus = Database['public']['Enums']['application_status'];
export interface CaseRef { status: AppStatus; assigned_expert_id: string | null }

/** Same rule as public.can_assess_application; the server enforces it, this only hides buttons. */
export function canAssess(kind: StaffKind, app: CaseRef, userId: string): boolean {
  if (kind.isAdmin) return true;
  return kind.isExpert && app.assigned_expert_id === userId && (app.status === 'under_review' || app.status === 'additional_evidence');
}

export interface Actions { requestEvidence: boolean; review: boolean; vote: boolean; assign: boolean; decide: boolean }

const ASSIGNABLE: AppStatus[] = ['under_review', 'additional_evidence', 'committee_review', 'appeal'];

/**
 * Buttons on the case screen; mirrors status_transitions, assign_expert, the committee_reviews insert
 * policy and the decide function. `voted`: the user already voted on this case.
 */
export function availableActions(kind: StaffKind, app: CaseRef, userId: string, voted = false): Actions {
  const mine = kind.isExpert && app.assigned_expert_id === userId;
  const underReview = app.status === 'under_review';
  return {
    requestEvidence: underReview && (mine || kind.isAdmin),
    review: underReview && mine,
    // an expert does not vote on a case they reviewed themselves
    vote: kind.isCommittee && app.status === 'committee_review' && !voted && !mine,
    assign: kind.isAdmin && ASSIGNABLE.includes(app.status),
    decide: kind.isAdmin && (underReview || app.status === 'committee_review'),
  };
}
```

`shared/staff/format.ts`:

```ts
export type ViewerKind = 'image' | 'video' | 'document';

export function daysInReview(submittedAt: string | null, now = Date.now()): number {
  if (!submittedAt) return 0;
  return Math.max(0, Math.floor((now - Date.parse(submittedAt)) / 86400000));
}

export const dueAt = (days: number | null, now = Date.now()): string | null =>
  days === null ? null : new Date(now + days * 86400000).toISOString();

export const viewerKind = (mime: string): ViewerKind =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'document';
```

`shared/staff/mfa.ts`:

```ts
export type MfaStep = 'enroll' | 'verify' | 'ready';
export interface MfaState { step: MfaStep; factorId: string | null }
export interface FactorLike { id: string; factor_type: string; status: string }

export function mfaStep(currentLevel: string | null, factors: FactorLike[]): MfaState {
  const verified = factors.find((f) => f.factor_type === 'totp' && f.status === 'verified');
  if (currentLevel === 'aal2') return { step: 'ready', factorId: verified?.id ?? null };
  return verified ? { step: 'verify', factorId: verified.id } : { step: 'enroll', factorId: null };
}
```

- [ ] **Step 4: Run the shared tests to verify they pass**

Run: `npm run web:test`
Expected: all web and shared tests pass.

- [ ] **Step 5: Point mobile at the shared rules**

`mobile/metro.config.js` (new — Metro only bundles files inside watched folders):

```js
// Learn more: https://docs.expo.dev/guides/customizing-metro
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// shared/staff holds pure staff rules used by both the app and the web portal
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../shared')];

module.exports = config;
```

In `mobile/src/lib/staff/roles.ts` replace the type declarations and `staffKind` (keep `loadStaffRoles` and `useStaffKind` unchanged):

```ts
import { staffKind as portalKind, type StaffKind, type StaffRole } from '../../../../shared/staff/roles';

export type { StaffKind, StaffRole };

/** Staff mode is for experts and super admins; committee members work in the web portal. */
export function staffKind(roles: readonly StaffRole[]): StaffKind | null {
  const kind = portalKind(roles);
  return kind && (kind.isAdmin || kind.isExpert) ? kind : null;
}
```

(Remove the now-unused `import type { Database } …` line from that file.)

Replace the whole body of `mobile/src/lib/staff/permissions.ts` with:

```ts
export { availableActions, canAssess, type Actions } from '../../../../shared/staff/permissions';
```

In `mobile/src/lib/staff/mfa.ts`, delete the local `MfaStep`, `MfaState`, `FactorLike` declarations and the `mfaStep` function, and add at the top:

```ts
import { mfaStep, type FactorLike, type MfaState, type MfaStep } from '../../../../shared/staff/mfa';

export { mfaStep, type FactorLike, type MfaState, type MfaStep };
```

In `mobile/src/lib/staff/queue.ts`, delete the local `daysInReview` function and add:

```ts
export { daysInReview } from '../../../../shared/staff/format';
```

In `mobile/src/lib/staff/actions.ts`, delete the local `dueAt` constant and add:

```ts
import { dueAt } from '../../../../shared/staff/format';

export { dueAt };
```

In `mobile/src/lib/staff/evidence.ts`, delete the local `ViewerKind` type and `viewerKind` constant and add:

```ts
export { viewerKind, type ViewerKind } from '../../../../shared/staff/format';
```

- [ ] **Step 6: Update mobile tests and `StaffKind` literals**

Run: `grep -rn "isExpert:" mobile/src --include='*.ts' --include='*.tsx'`
Every object literal typed as `StaffKind` gets `isCommittee: false`.

In `mobile/src/lib/staff/__tests__/roles.test.ts` replace the test body with:

```ts
test('only experts and super admins get staff mode', () => {
  expect(staffKind([])).toBeNull();
  expect(staffKind(['committee', 'finance', 'country_officer'])).toBeNull();
  expect(staffKind(['expert'])).toEqual({ isAdmin: false, isExpert: true, isCommittee: false });
  expect(staffKind(['super_admin'])).toEqual({ isAdmin: true, isExpert: false, isCommittee: false });
  expect(staffKind(['expert', 'super_admin', 'committee'])).toEqual({ isAdmin: true, isExpert: true, isCommittee: true });
});
```

In `mobile/src/lib/staff/__tests__/permissions.test.ts` replace the two fixtures and the `availableActions` test:

```ts
const admin = { isAdmin: true, isExpert: false, isCommittee: false };
const expert = { isAdmin: false, isExpert: true, isCommittee: false };
const none = { requestEvidence: false, review: false, vote: false, assign: false, decide: false };

test('availableActions by role, status and assignment', () => {
  const app = (status: string, assigned: string | null) => ({ status, assigned_expert_id: assigned } as Parameters<typeof availableActions>[1]);
  expect(availableActions(expert, app('under_review', 'me'), 'me')).toEqual({ ...none, requestEvidence: true, review: true });
  expect(availableActions(expert, app('under_review', 'other'), 'me')).toEqual(none);
  expect(availableActions(expert, app('additional_evidence', 'me'), 'me')).toEqual(none);
  expect(availableActions(admin, app('under_review', 'e1'), 'a')).toEqual({ ...none, requestEvidence: true, assign: true, decide: true });
  expect(availableActions(admin, app('committee_review', 'e1'), 'a')).toEqual({ ...none, assign: true, decide: true });
  expect(availableActions(admin, app('certified', 'e1'), 'a')).toEqual(none);
});
```

- [ ] **Step 7: Run every mobile check**

Run:

```bash
cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-export-check && cd ..
```

Expected: Jest all green (including the re-exported `mfa`, `queue`, `actions`, `evidence` tests), `tsc` clean, the web export bundles without "Unable to resolve module …/shared/staff/…". If Jest cannot transform files in `../shared`, add `"<rootDir>/../shared"` to a `"roots": ["<rootDir>", "<rootDir>/../shared"]` entry in `mobile/package.json` `jest` config and re-run (the existing `transform` applies to every `.ts` file).

- [ ] **Step 8: Commit**

```bash
git add shared/staff mobile/metro.config.js mobile/src/lib/staff mobile/package.json
git commit -m "refactor: shared staff rules for the app and the web portal, committee actions

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Mobile inbox opens staff notifications in staff mode

**Files:**
- Modify: `mobile/src/lib/notifications.ts`
- Modify: `mobile/src/app/notifications.tsx`
- Modify: `mobile/src/locales/en.json`, `mobile/src/locales/ru.json`
- Test: `mobile/src/lib/__tests__/notifications.test.ts`

**Interfaces:**
- Consumes: notification types `case_assigned`, `committee_review` (Task 2); mobile `StaffKind` (Task 5).
- Produces: `notificationTarget(n: AppNotification, staff?: StaffKind | null): NotificationTarget | null`; `NotificationTarget.pathname` gains `'/staff/case/[id]'`.

- [ ] **Step 1: Write the failing tests**

Append to `mobile/src/lib/__tests__/notifications.test.ts`:

```ts
const expertKind = { isAdmin: false, isExpert: true, isCommittee: false };

test('staff notifications open the staff case for experts and admins', () => {
  for (const type of ['case_assigned', 'committee_review']) {
    expect(notificationTarget(n(type, { application_id: 'a1', application_number: 'APP-1' }), expertKind))
      .toEqual({ pathname: '/staff/case/[id]', params: { id: 'a1' } });
  }
});

test('staff notifications open nothing without staff mode', () => {
  expect(notificationTarget(n('committee_review', { application_id: 'a1' }), null)).toBeNull();
  expect(notificationTarget(n('case_assigned', { application_id: 'a1' }))).toBeNull();
});

test('staff notification texts', () => {
  expect(notificationText(n('case_assigned', { application_id: 'a1', application_number: 'APP-1' })))
    .toBe(i18n.t('notifications.case_assigned', { number: 'APP-1' }));
  expect(notificationText(n('committee_review', { application_id: 'a1', application_number: 'APP-1' })))
    .toBe(i18n.t('notifications.committee_review', { number: 'APP-1' }));
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd mobile && npx jest src/lib/__tests__/notifications.test.ts; cd ..`
Expected: FAIL — staff types return the applicant status target; the text test fails because the keys do not exist (`notifications.generic` is returned).

- [ ] **Step 3: Implement**

In `mobile/src/lib/notifications.ts`:

Add the import:

```ts
import type { StaffKind } from './staff/roles';
```

Replace `NotificationTarget` and `notificationTarget` with:

```ts
export interface NotificationTarget {
  pathname: '/application/[id]/status' | '/application/[id]/messages' | '/staff/case/[id]';
  params: { id: string };
}

// Sent to GBR staff; they open the staff case view, which needs staff mode (expert or super admin).
const STAFF_TYPES = ['case_assigned', 'committee_review'];

/** Where tapping a notification leads: message notifications open the chat, staff ones the staff case, the rest the case. */
export function notificationTarget(n: AppNotification, staff: StaffKind | null = null): NotificationTarget | null {
  const id = n.payload.application_id;
  if (typeof id !== 'string') return null;
  if (STAFF_TYPES.includes(n.type)) return staff ? { pathname: '/staff/case/[id]', params: { id } } : null;
  const pathname = n.type === 'message_received' ? '/application/[id]/messages' : '/application/[id]/status';
  return { pathname, params: { id } };
}
```

In `notificationText`, before `return t('notifications.generic');` add:

```ts
  if (n.type === 'case_assigned') return t('notifications.case_assigned', { number: String(n.payload.application_number ?? '') });
  if (n.type === 'committee_review') return t('notifications.committee_review', { number: String(n.payload.application_number ?? '') });
```

In `mobile/src/locales/en.json`, inside `"notifications"` add:

```json
    "case_assigned": "Case {{number}} is assigned to you",
    "committee_review": "Case {{number}} awaits the committee's vote",
```

In `mobile/src/locales/ru.json`, inside `"notifications"` add:

```json
    "case_assigned": "Вам назначено дело {{number}}",
    "committee_review": "Дело {{number}} ждёт голоса комиссии",
```

In `mobile/src/app/notifications.tsx`: import `useStaffKind` from `'../lib/staff/roles'`, call `const { kind } = useStaffKind();` at the top of the screen component, and change `notificationTarget(n)` to `notificationTarget(n, kind)`.

- [ ] **Step 4: Run the mobile checks**

Run: `cd mobile && npm test && npx tsc --noEmit; cd ..`
Expected: all green (the locales parity test included).

- [ ] **Step 5: Commit**

```bash
git add mobile/src
git commit -m "feat(mobile): staff notifications open the staff case view

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 7: Sign-in, MFA gate, access check and app layout

**Files:**
- Create: `web/src/lib/session.ts`, `web/src/lib/staff.ts`, `web/src/lib/staffContext.ts`
- Create: `web/src/components/RequireStaff.tsx`, `web/src/components/AppLayout.tsx`, `web/src/components/HeaderControls.tsx`
- Create: `web/src/pages/LoginPage.tsx`, `web/src/pages/MfaPage.tsx`, `web/src/pages/NoAccessPage.tsx`, `web/src/pages/QueuePage.tsx` (interim; Task 9 replaces it)
- Create: `web/src/router.tsx`
- Modify: `web/src/App.tsx`
- Test: `web/src/lib/__tests__/staff.test.ts`, `web/src/pages/__tests__/MfaPage.test.tsx`, `web/src/pages/__tests__/NoAccessPage.test.tsx`

**Interfaces:**
- Consumes: `staffKind`, `StaffKind`, `StaffRole` (`@shared/staff/roles`); `mfaStep`, `MfaState` (`@shared/staff/mfa`); `supabase`, `errorMessage`, `Loading`, `ErrorState` (Task 4).
- Produces:
  - `useSession(): { session: Session | null; loading: boolean }`, `signIn(email: string, password: string): Promise<void>`, `signOut(): Promise<void>`, `safeNext(next: string | null): string` (`lib/session.ts`).
  - `loadRoles(userId: string): Promise<StaffRole[]>`, `loadMfaState(): Promise<MfaState>`, `interface Enrollment { factorId: string; qr: string; secret: string }`, `startEnroll(now?: number): Promise<Enrollment>` (`qr` is an `<img>`-ready data URL), `verifyCode(factorId: string, code: string): Promise<void>`, `qrImageSrc(qr: string): string`, `type Gate = 'loading' | 'login' | 'error' | 'no-access' | 'mfa' | 'ready'`, `gateState(i): Gate`, `useStaff(userId: string | null): { kind: StaffKind | null; mfa: MfaState | null; error: unknown; loading: boolean; refresh: () => void }` (`lib/staff.ts`).
  - `interface StaffUser { userId: string; email: string; kind: StaffKind }`, `StaffContext`, `useStaffUser(): StaffUser` (`lib/staffContext.ts`).
  - `<AppLayout />` with a header slot `HeaderControls` (Task 14 adds the bell there); `router` with routes `/login`, `/queue`, `/case/:id`, `/case/:id/evidence/:fileId` (the last two are added in Tasks 11 and 13).

- [ ] **Step 1: Write the failing tests**

`web/src/lib/__tests__/staff.test.ts`:

```ts
import { safeNext } from '../session';
import { gateState, qrImageSrc } from '../staff';

const base = { sessionLoading: false, hasSession: true, staffLoading: false, error: null, kind: { isAdmin: false, isExpert: true, isCommittee: false }, mfa: { step: 'ready' as const, factorId: 'f1' } };

test('gateState walks session → roles → MFA', () => {
  expect(gateState({ ...base, sessionLoading: true })).toBe('loading');
  expect(gateState({ ...base, hasSession: false })).toBe('login');
  expect(gateState({ ...base, staffLoading: true })).toBe('loading');
  expect(gateState({ ...base, error: new Error('x') })).toBe('error');
  expect(gateState({ ...base, kind: null })).toBe('no-access');
  expect(gateState({ ...base, mfa: { step: 'verify', factorId: 'f1' } })).toBe('mfa');
  expect(gateState({ ...base, mfa: null })).toBe('mfa');
  expect(gateState(base)).toBe('ready');
});

test('qrImageSrc turns the Auth QR into a valid data URL', () => {
  const raw = 'data:image/svg+xml;utf-8,<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>';
  expect(qrImageSrc(raw)).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>')}`);
  const encoded = `data:image/svg+xml;utf-8,${encodeURIComponent('<svg/>')}`;
  expect(qrImageSrc(encoded)).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg/>')}`);
});

test('safeNext only allows paths inside the portal', () => {
  expect(safeNext('/case/abc?x=1')).toBe('/case/abc?x=1');
  expect(safeNext('//evil.example')).toBe('/queue');
  expect(safeNext('https://evil.example')).toBe('/queue');
  expect(safeNext(null)).toBe('/queue');
});
```

`web/src/pages/__tests__/MfaPage.test.tsx`:

```tsx
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderUi } from '../../test/render';
import i18n from '../../lib/i18n';
import { startEnroll, verifyCode } from '../../lib/staff';
import { MfaPage } from '../MfaPage';

vi.mock('../../lib/staff', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/staff')>()),
  startEnroll: vi.fn(),
  verifyCode: vi.fn(),
}));
vi.mock('../../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/session')>()),
  signOut: vi.fn(),
}));

beforeEach(() => { void i18n.changeLanguage('en'); vi.clearAllMocks(); });

test('enrol: shows the QR and the key, then verifies the code', async () => {
  vi.mocked(startEnroll).mockResolvedValue({ factorId: 'f9', qr: 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E', secret: 'ABCDEF' });
  vi.mocked(verifyCode).mockResolvedValue();
  const onDone = vi.fn();
  const user = userEvent.setup();
  renderUi(<MfaPage state={{ step: 'enroll', factorId: null }} onDone={onDone} />);
  await user.click(screen.getByRole('button', { name: i18n.t('mfa.start') }));
  expect(await screen.findByAltText(i18n.t('mfa.qrAlt'))).toBeInTheDocument();
  expect(screen.getByText('ABCDEF')).toBeInTheDocument();
  await user.click(screen.getAllByRole('textbox')[0]);
  await user.keyboard('123456');
  await waitFor(() => expect(verifyCode).toHaveBeenCalledWith('f9', '123456'));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
});

test('verify: asks for the code of the existing factor', () => {
  renderUi(<MfaPage state={{ step: 'verify', factorId: 'f1' }} onDone={vi.fn()} />);
  expect(screen.getByText(i18n.t('mfa.verifyTitle'))).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: i18n.t('mfa.start') })).toBeNull();
});
```

`web/src/pages/__tests__/NoAccessPage.test.tsx`:

```tsx
import { screen } from '@testing-library/react';
import { renderUi } from '../../test/render';
import i18n from '../../lib/i18n';
import { NoAccessPage } from '../NoAccessPage';

test('explains the missing role and offers sign-out', () => {
  void i18n.changeLanguage('en');
  renderUi(<NoAccessPage />);
  expect(screen.getByText(i18n.t('auth.noAccessTitle'))).toBeInTheDocument();
  expect(screen.getByRole('button', { name: i18n.t('auth.signOut') })).toBeInTheDocument();
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test`
Expected: FAIL — modules `../session`, `../staff`, `../MfaPage`, `../NoAccessPage` not found.

- [ ] **Step 3: Implement the session and staff libraries**

`web/src/lib/session.ts`:

```ts
import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export function useSession(): { session: Session | null; loading: boolean } {
  const [state, setState] = useState<{ session: Session | null; loading: boolean }>({ session: null, loading: true });
  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => { if (active) setState({ session: data.session, loading: false }); });
    // only store the session here: calling Supabase inside this callback can deadlock the auth client
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setState({ session, loading: false }));
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);
  return state;
}

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
}

/** Where to go after sign-in: only paths inside the portal, never another origin. */
export function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/queue';
}
```

`web/src/lib/staff.ts`:

```ts
import { mfaStep, type MfaState } from '@shared/staff/mfa';
import { staffKind, type StaffKind, type StaffRole } from '@shared/staff/roles';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';

/** Own staff_roles rows are readable at aal1, so the role check happens before MFA. */
export async function loadRoles(userId: string): Promise<StaffRole[]> {
  const { data, error } = await supabase.from('staff_roles').select('role').eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map((r) => r.role);
}

export async function loadMfaState(): Promise<MfaState> {
  const [aal, factors] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  if (aal.error) throw aal.error;
  if (factors.error) throw factors.error;
  return mfaStep(aal.data.currentLevel, factors.data.all);
}

/** Auth returns `data:image/svg+xml;utf-8,<svg…>` with raw markup; browsers need it percent-encoded. */
export function qrImageSrc(qr: string): string {
  const raw = qr.replace(/^data:image\/svg\+xml;(?:charset=)?utf-?8,/i, '');
  const svg = raw.startsWith('%3C') ? decodeURIComponent(raw) : raw;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export interface Enrollment { factorId: string; qr: string; secret: string }

export async function startEnroll(now = Date.now()): Promise<Enrollment> {
  const list = await supabase.auth.mfa.listFactors();
  if (list.error) throw list.error;
  // an abandoned enrolment leaves an unverified factor; remove it before starting again
  for (const f of list.data.all) {
    if (f.factor_type === 'totp' && f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  // friendly names must be unique per user
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `GBR portal ${now}` });
  if (error) throw error;
  return { factorId: data.id, qr: qrImageSrc(data.totp.qr_code), secret: data.totp.secret };
}

export async function verifyCode(factorId: string, code: string): Promise<void> {
  const clean = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) throw new Error('MFA_CODE_INVALID');
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: clean });
  if (error) throw error;
}

export type Gate = 'loading' | 'login' | 'error' | 'no-access' | 'mfa' | 'ready';

export function gateState(i: {
  sessionLoading: boolean; hasSession: boolean; staffLoading: boolean; error: unknown;
  kind: StaffKind | null; mfa: MfaState | null;
}): Gate {
  if (i.sessionLoading) return 'loading';
  if (!i.hasSession) return 'login';
  if (i.staffLoading) return 'loading';
  if (i.error) return 'error';
  if (!i.kind) return 'no-access';
  return i.mfa?.step === 'ready' ? 'ready' : 'mfa';
}

interface StaffState { userId: string | null; kind: StaffKind | null; mfa: MfaState | null; error: unknown }

/** Roles and MFA level of the signed-in user. Re-checked on window focus: aal lives in the access token. */
export function useStaff(userId: string | null) {
  const [state, setState] = useState<StaffState>({ userId: null, kind: null, mfa: null, error: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    Promise.all([loadRoles(userId), loadMfaState()]).then(
      ([roles, mfa]) => { if (active) setState({ userId, kind: staffKind(roles), mfa, error: null }); },
      (error: unknown) => { if (active) setState({ userId, kind: null, mfa: null, error }); },
    );
    return () => { active = false; };
  }, [userId, tick]);

  useEffect(() => {
    const onFocus = () => setTick((n) => n + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const current = state.userId === userId;
  return {
    kind: current ? state.kind : null,
    mfa: current ? state.mfa : null,
    error: current ? state.error : null,
    loading: !!userId && !current,
    refresh,
  };
}
```

`web/src/lib/staffContext.ts`:

```ts
import type { StaffKind } from '@shared/staff/roles';
import { createContext, useContext } from 'react';

export interface StaffUser { userId: string; email: string; kind: StaffKind }

export const StaffContext = createContext<StaffUser | null>(null);

export function useStaffUser(): StaffUser {
  const user = useContext(StaffContext);
  if (!user) throw new Error('useStaffUser must be used inside RequireStaff');
  return user;
}
```

- [ ] **Step 4: Pages, guard, layout and router**

`web/src/components/HeaderControls.tsx`:

```tsx
import { ActionIcon, Badge, Button, Group, Menu, SegmentedControl, Text, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { setLanguage, type Lang } from '../lib/i18n';
import { signOut } from '../lib/session';
import type { StaffUser } from '../lib/staffContext';

export function Brand() {
  const { t } = useTranslation();
  return (
    <Group gap={8} wrap="nowrap">
      <Text fw={700} ff="Unbounded, sans-serif" c="gbrRed.8">{t('app.brand')}</Text>
      <Text fw={600}>{t('app.subtitle')}</Text>
    </Group>
  );
}

export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  return (
    <SegmentedControl
      size="xs"
      aria-label={t('header.language')}
      value={i18n.language === 'ru' ? 'ru' : 'en'}
      onChange={(v) => setLanguage(v as Lang)}
      data={[{ value: 'ru', label: 'RU' }, { value: 'en', label: 'EN' }]}
    />
  );
}

export function ThemeToggle() {
  const { t } = useTranslation();
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light');
  return (
    <ActionIcon variant="default" size="lg" aria-label={t('header.theme')} title={t('header.theme')}
      onClick={() => setColorScheme(scheme === 'dark' ? 'light' : 'dark')}>
      {scheme === 'dark' ? '☀' : '☾'}
    </ActionIcon>
  );
}

export function UserMenu({ user }: { user: StaffUser }) {
  const { t } = useTranslation();
  const roles = [user.kind.isAdmin && 'super_admin', user.kind.isExpert && 'expert', user.kind.isCommittee && 'committee']
    .filter((r): r is string => !!r);
  return (
    <Menu position="bottom-end" width={260}>
      <Menu.Target>
        <Button variant="subtle" color="gray">{user.email}</Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t('header.account')}</Menu.Label>
        <Group gap={4} px="sm" pb="xs">
          {roles.map((r) => <Badge key={r} variant="light">{t(`role.${r}`)}</Badge>)}
        </Group>
        <Menu.Divider />
        <Menu.Item onClick={() => void signOut()}>{t('auth.signOut')}</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
```

`web/src/components/AppLayout.tsx`:

```tsx
import { Anchor, AppShell, Container, Group } from '@mantine/core';
import { Link, Outlet } from 'react-router';
import { useStaffUser } from '../lib/staffContext';
import { Brand, LanguageSwitch, ThemeToggle, UserMenu } from './HeaderControls';

export function AppLayout() {
  const user = useStaffUser();
  return (
    <AppShell header={{ height: 60 }} padding="lg">
      <AppShell.Header>
        <Group h="100%" px="lg" justify="space-between" wrap="nowrap">
          <Anchor component={Link} to="/queue" underline="never" c="inherit"><Brand /></Anchor>
          <Group gap="sm" wrap="nowrap">
            <LanguageSwitch />
            <ThemeToggle />
            <UserMenu user={user} />
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Main>
        <Container size="xl" px={0}>
          <Outlet />
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}
```

`web/src/pages/LoginPage.tsx`:

```tsx
import { Alert, Button, Center, Paper, PasswordInput, Stack, TextInput, Title } from '@mantine/core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useSearchParams } from 'react-router';
import { Brand, LanguageSwitch } from '../components/HeaderControls';
import { Loading } from '../components/LoadState';
import { errorMessage } from '../lib/errors';
import { safeNext, signIn, useSession } from '../lib/session';

export function LoginPage() {
  const { t } = useTranslation();
  const { session, loading } = useSession();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (loading) return <Loading />;
  if (session) return <Navigate to={safeNext(params.get('next'))} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Center mih="100vh" p="md">
      <Paper withBorder p="xl" radius="lg" w={400}>
        <form onSubmit={submit}>
          <Stack>
            <Brand />
            <Title order={3}>{t('auth.title')}</Title>
            <TextInput label={t('auth.email')} type="email" autoComplete="username" required
              value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
            <PasswordInput label={t('auth.password')} autoComplete="current-password" required
              value={password} onChange={(e) => setPassword(e.currentTarget.value)} />
            {error ? <Alert color="gbrRed" variant="light">{errorMessage(error)}</Alert> : null}
            <Button type="submit" loading={busy}>{t('auth.submit')}</Button>
            <LanguageSwitch />
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}
```

`web/src/pages/MfaPage.tsx`:

```tsx
import { Alert, Button, Center, Code, Group, Image, Paper, PinInput, Stack, Text, Title } from '@mantine/core';
import type { MfaState } from '@shared/staff/mfa';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../lib/errors';
import { signOut } from '../lib/session';
import { startEnroll, verifyCode, type Enrollment } from '../lib/staff';

export function MfaPage({ state, onDone }: { state: MfaState; onDone: () => void }) {
  const { t } = useTranslation();
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const factorId = state.step === 'verify' ? state.factorId : enrollment?.factorId ?? null;
  const enrolling = state.step === 'enroll';

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  const verify = (value: string) => {
    if (!factorId || busy) return;
    void run(async () => {
      await verifyCode(factorId, value);
      onDone();
    });
  };

  return (
    <Center mih="100vh" p="md">
      <Paper withBorder p="xl" radius="lg" w={440}>
        <Stack>
          <Title order={3}>{t(enrolling ? 'mfa.enrollTitle' : 'mfa.verifyTitle')}</Title>
          <Text size="sm" c="dimmed">{t(enrolling ? 'mfa.enrollBody' : 'mfa.verifyBody')}</Text>
          {enrolling && !enrollment ? (
            <Button loading={busy} onClick={() => void run(async () => setEnrollment(await startEnroll()))}>{t('mfa.start')}</Button>
          ) : null}
          {enrollment ? (
            <Stack align="center" gap="xs">
              <Image src={enrollment.qr} alt={t('mfa.qrAlt')} w={200} h={200} />
              <Text size="xs" c="dimmed">{t('mfa.key')}</Text>
              <Code>{enrollment.secret}</Code>
            </Stack>
          ) : null}
          {factorId ? (
            <Stack align="center">
              <PinInput length={6} type="number" oneTimeCode autoFocus value={code} onChange={setCode} onComplete={verify} disabled={busy} />
              <Button fullWidth loading={busy} disabled={code.length < 6} onClick={() => verify(code)}>{t('mfa.submit')}</Button>
            </Stack>
          ) : null}
          {error ? <Alert color="gbrRed" variant="light">{errorMessage(error)}</Alert> : null}
          <Group justify="flex-end">
            <Button variant="subtle" color="gray" onClick={() => void signOut()}>{t('auth.signOut')}</Button>
          </Group>
        </Stack>
      </Paper>
    </Center>
  );
}
```

`web/src/pages/NoAccessPage.tsx`:

```tsx
import { Button, Center, Paper, Stack, Text, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { signOut } from '../lib/session';

export function NoAccessPage() {
  const { t } = useTranslation();
  return (
    <Center mih="100vh" p="md">
      <Paper withBorder p="xl" radius="lg" w={440}>
        <Stack>
          <Title order={3}>{t('auth.noAccessTitle')}</Title>
          <Text>{t('auth.noAccessBody')}</Text>
          <Button variant="default" onClick={() => void signOut()}>{t('auth.signOut')}</Button>
        </Stack>
      </Paper>
    </Center>
  );
}
```

`web/src/components/RequireStaff.tsx`:

```tsx
import { Container } from '@mantine/core';
import { useMemo } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { useSession } from '../lib/session';
import { gateState, useStaff } from '../lib/staff';
import { StaffContext, type StaffUser } from '../lib/staffContext';
import { MfaPage } from '../pages/MfaPage';
import { NoAccessPage } from '../pages/NoAccessPage';
import { ErrorState, Loading } from './LoadState';

export function RequireStaff() {
  const { session, loading: sessionLoading } = useSession();
  const userId = session?.user.id ?? null;
  const staff = useStaff(userId);
  const location = useLocation();
  const user = useMemo<StaffUser | null>(
    () => (userId && staff.kind ? { userId, email: session?.user.email ?? '', kind: staff.kind } : null),
    [userId, session?.user.email, staff.kind],
  );
  const gate = gateState({
    sessionLoading, hasSession: !!session, staffLoading: staff.loading, error: staff.error, kind: staff.kind, mfa: staff.mfa,
  });

  if (gate === 'loading') return <Loading />;
  if (gate === 'login') return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (gate === 'error') return <Container py="xl"><ErrorState error={staff.error} onRetry={staff.refresh} /></Container>;
  if (gate === 'no-access') return <NoAccessPage />;
  if (gate === 'mfa') return <MfaPage state={staff.mfa ?? { step: 'enroll', factorId: null }} onDone={staff.refresh} />;
  return (
    <StaffContext.Provider value={user}>
      <Outlet />
    </StaffContext.Provider>
  );
}
```

`web/src/pages/QueuePage.tsx` (interim — Task 9 replaces the whole file):

```tsx
import { Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';

export function QueuePage() {
  const { t } = useTranslation();
  return <Title order={2}>{t('queue.title')}</Title>;
}
```

`web/src/router.tsx`:

```tsx
import { createBrowserRouter, Navigate } from 'react-router';
import { AppLayout } from './components/AppLayout';
import { RequireStaff } from './components/RequireStaff';
import { LoginPage } from './pages/LoginPage';
import { QueuePage } from './pages/QueuePage';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireStaff />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <Navigate to="/queue" replace /> },
          { path: 'queue', element: <QueuePage /> },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/queue" replace /> },
]);
```

Replace `web/src/App.tsx` with:

```tsx
import { RouterProvider } from 'react-router';
import { router } from './router';

export function App() {
  return <RouterProvider router={router} />;
}
```

- [ ] **Step 5: Run the tests, type check and build**

Run: `npm run web:test && npm --prefix web run build`
Expected: all tests pass; build succeeds.

- [ ] **Step 6: Check in the browser against the local stack**

Run: `npm run db:reset && npm run web:env && npm run web:dev`, then in the browser pane:
1. `http://localhost:5173/queue` → redirected to `/login?next=%2Fqueue`.
2. Sign up a staff test user in Studio (Authentication → Add user, auto-confirm), grant `expert` with the SQL from `mobile/README.md`, sign in → the enrol screen shows a QR code (not a broken image) and the key. Produce a code with the `python3` one-liner from `mobile/README.md`, enter it → "Cases" with the header (RU/EN switch, theme toggle, account menu with the Expert badge).
3. A user without a role → "No access to the portal".
Stop the dev server.

- [ ] **Step 7: Commit**

```bash
git add web
git commit -m "feat(web): sign-in, TOTP MFA gate, access check and portal layout

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Queue data — RPC wrappers, URL filters, reference lists, experts

**Files:**
- Create: `web/src/lib/queue.ts`, `web/src/lib/experts.ts`
- Test: `web/src/lib/__tests__/queue.test.ts`, `web/src/lib/__tests__/experts.test.ts`

**Interfaces:**
- Consumes: `staff_queue`, `staff_queue_counts` (Task 1); `supabase`, `loc`, `i18n` (Task 4).
- Produces (`lib/queue.ts`):
  - `BUCKETS` (readonly tuple of the 8 names), `type Bucket`, `FILTER_KEYS`, `type FilterKey`, `type QueueFilters = Partial<Record<FilterKey, string>>`, `interface QueueQuery { bucket: Bucket | null; filters: QueueFilters; page: number }`, `PAGE_SIZE = 50`.
  - `parseQuery(sp: URLSearchParams): QueueQuery`, `toSearch(q: QueueQuery): URLSearchParams`.
  - `interface QueueRow { id: string; number: string; status: AppStatus; title: string; holder: string | null; country: string | null; category: string; expertId: string | null; expertName: string | null; submittedAt: string | null; recommendation: Recommendation | null; evidenceTotal: number; evidenceAssessed: number; dueAt: string | null; overdue: boolean; days: number }`.
  - `toQueueRow(r: RpcRow, now?: number): QueueRow`, `loadQueue(q: QueueQuery): Promise<{ rows: QueueRow[]; total: number }>`, `interface BucketCount { bucket: Bucket; count: number }`, `loadCounts(): Promise<BucketCount[]>`, `defaultBucket(counts: BucketCount[]): Bucket | null`, `interface Option { value: string; label: string }`, `loadCategories(): Promise<Option[]>`, `loadCountries(): Promise<Option[]>`.
- Produces (`lib/experts.ts`): `interface Expert { id: string; name: string; openCases: number }`, `OPEN_STATUSES`, `countOpen(rows: { assigned_expert_id: string | null }[]): Map<string, number>`, `loadExperts(): Promise<Expert[]>` (super admin only).

- [ ] **Step 1: Write the failing tests**

`web/src/lib/__tests__/queue.test.ts`:

```ts
import i18n from '../i18n';
import { supabase } from '../supabase';
import { defaultBucket, loadQueue, parseQuery, toQueueRow, toSearch, type QueueQuery } from '../queue';

vi.mock('../supabase', () => ({ supabase: { rpc: vi.fn() } }));

beforeAll(() => i18n.changeLanguage('en'));

const rpcRow = {
  id: 'a1', application_number: 'APP-2026-000001', status: 'under_review', title: 'Most push-ups', holder_name: 'A',
  country_code: 'KZ', category_name: { en: 'Sport', ru: 'Спорт' }, assigned_expert_id: 'e1', expert_name: 'Expert E',
  submitted_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-02T10:00:00Z', latest_recommendation: null,
  evidence_total: 2, evidence_assessed: 1, next_due_at: '2026-10-05T10:00:00Z', days_in_review: 7, total_count: 120,
} as Parameters<typeof toQueueRow>[0];

test('query ↔ URL round trip drops empty values and page 1', () => {
  const q: QueueQuery = { bucket: 'decision', filters: { q: ' 000002 ', country_code: 'KZ', expert_id: '' }, page: 1 };
  const sp = toSearch(q);
  expect(sp.toString()).toBe('bucket=decision&q=000002&country_code=KZ');
  expect(parseQuery(sp)).toEqual({ bucket: 'decision', filters: { q: '000002', country_code: 'KZ' }, page: 1 });
  expect(parseQuery(new URLSearchParams('bucket=nope&page=3'))).toEqual({ bucket: null, filters: {}, page: 3 });
  expect(parseQuery(new URLSearchParams('page=-2')).page).toBe(1);
});

test('toQueueRow localises the category and flags overdue requests', () => {
  const row = toQueueRow(rpcRow, Date.parse('2026-10-08T00:00:00Z'));
  expect(row).toMatchObject({ id: 'a1', number: 'APP-2026-000001', category: 'Sport', expertName: 'Expert E', overdue: true, days: 7 });
  expect(toQueueRow({ ...rpcRow, next_due_at: null }).overdue).toBe(false);
});

test('defaultBucket opens the first non-empty tab', () => {
  expect(defaultBucket([{ bucket: 'todo', count: 0 }, { bucket: 'waiting', count: 2 }])).toBe('waiting');
  expect(defaultBucket([{ bucket: 'vote', count: 0 }])).toBe('vote');
  expect(defaultBucket([])).toBeNull();
});

test('loadQueue pages through the RPC and reads total_count', async () => {
  vi.mocked(supabase.rpc).mockResolvedValue({ data: [rpcRow], error: null } as never);
  const out = await loadQueue({ bucket: 'review', filters: { q: 'x' }, page: 3 });
  expect(supabase.rpc).toHaveBeenCalledWith('staff_queue', { p_bucket: 'review', p_filters: { q: 'x' }, p_limit: 50, p_offset: 100 });
  expect(out.total).toBe(120);
  expect(out.rows).toHaveLength(1);
  expect(await loadQueue({ bucket: null, filters: {}, page: 1 })).toEqual({ rows: [], total: 0 });
});
```

`web/src/lib/__tests__/experts.test.ts`:

```ts
import { countOpen } from '../experts';

vi.mock('../supabase', () => ({ supabase: {} }));

test('countOpen counts open cases per expert', () => {
  const m = countOpen([{ assigned_expert_id: 'e1' }, { assigned_expert_id: 'e1' }, { assigned_expert_id: null }, { assigned_expert_id: 'e2' }]);
  expect(m.get('e1')).toBe(2);
  expect(m.get('e2')).toBe(1);
  expect(m.size).toBe(2);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test`
Expected: FAIL — `../queue`, `../experts` not found.

- [ ] **Step 3: Implement**

`web/src/lib/queue.ts`:

```ts
import type { Database } from '@shared/database.types';
import type { AppStatus } from '@shared/staff/permissions';
import { loc } from './i18n';
import { supabase } from './supabase';

export const BUCKETS = ['todo', 'unassigned', 'decision', 'review', 'waiting', 'finished', 'vote', 'voted'] as const;
export type Bucket = (typeof BUCKETS)[number];
export const FILTER_KEYS = ['q', 'category_id', 'country_code', 'expert_id', 'submitted_from', 'submitted_to'] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type QueueFilters = Partial<Record<FilterKey, string>>;
export interface QueueQuery { bucket: Bucket | null; filters: QueueFilters; page: number }
export const PAGE_SIZE = 50;

type Recommendation = Database['public']['Enums']['review_recommendation'];
type RpcRow = Database['public']['Functions']['staff_queue']['Returns'][number];

const isBucket = (v: string | null): v is Bucket => (BUCKETS as readonly string[]).includes(v ?? '');

export function parseQuery(sp: URLSearchParams): QueueQuery {
  const filters: QueueFilters = {};
  for (const k of FILTER_KEYS) {
    const v = sp.get(k)?.trim();
    if (v) filters[k] = v;
  }
  const page = Number.parseInt(sp.get('page') ?? '', 10);
  const bucket = sp.get('bucket');
  return { bucket: isBucket(bucket) ? bucket : null, filters, page: Number.isFinite(page) && page > 1 ? page : 1 };
}

export function toSearch(q: QueueQuery): URLSearchParams {
  const sp = new URLSearchParams();
  if (q.bucket) sp.set('bucket', q.bucket);
  for (const k of FILTER_KEYS) {
    const v = q.filters[k]?.trim();
    if (v) sp.set(k, v);
  }
  if (q.page > 1) sp.set('page', String(q.page));
  return sp;
}

export interface QueueRow {
  id: string; number: string; status: AppStatus; title: string; holder: string | null; country: string | null;
  category: string; expertId: string | null; expertName: string | null; submittedAt: string | null;
  recommendation: Recommendation | null; evidenceTotal: number; evidenceAssessed: number;
  dueAt: string | null; overdue: boolean; days: number;
}

export function toQueueRow(r: RpcRow, now = Date.now()): QueueRow {
  const dueAt = r.next_due_at ?? null;
  return {
    id: r.id,
    number: r.application_number ?? '',
    status: r.status,
    title: r.title ?? '',
    holder: r.holder_name ?? null,
    country: r.country_code ?? null,
    category: loc(r.category_name, ''),
    expertId: r.assigned_expert_id ?? null,
    expertName: r.expert_name ?? null,
    submittedAt: r.submitted_at ?? null,
    recommendation: r.latest_recommendation ?? null,
    evidenceTotal: r.evidence_total ?? 0,
    evidenceAssessed: r.evidence_assessed ?? 0,
    dueAt,
    overdue: dueAt !== null && Date.parse(dueAt) < now,
    days: r.days_in_review ?? 0,
  };
}

export async function loadQueue(q: QueueQuery): Promise<{ rows: QueueRow[]; total: number }> {
  if (!q.bucket) return { rows: [], total: 0 };
  // only set values: a Record<string, string> fits the generated Json type, undefined does not
  const filters = Object.fromEntries(Object.entries(q.filters).filter(([, v]) => v)) as Record<string, string>;
  const { data, error } = await supabase.rpc('staff_queue', {
    p_bucket: q.bucket, p_filters: filters, p_limit: PAGE_SIZE, p_offset: (q.page - 1) * PAGE_SIZE,
  });
  if (error) throw error;
  const rows = data ?? [];
  return { rows: rows.map((r) => toQueueRow(r)), total: Number(rows[0]?.total_count ?? 0) };
}

export interface BucketCount { bucket: Bucket; count: number }

export async function loadCounts(): Promise<BucketCount[]> {
  const { data, error } = await supabase.rpc('staff_queue_counts');
  if (error) throw error;
  return (data ?? []).filter((r) => isBucket(r.bucket)).map((r) => ({ bucket: r.bucket as Bucket, count: Number(r.count) }));
}

export function defaultBucket(counts: BucketCount[]): Bucket | null {
  return (counts.find((c) => c.count > 0) ?? counts[0])?.bucket ?? null;
}

export interface Option { value: string; label: string }

export async function loadCategories(): Promise<Option[]> {
  const { data, error } = await supabase.from('record_categories').select('id, name').order('slug');
  if (error) throw error;
  return (data ?? []).map((c) => ({ value: c.id, label: loc(c.name, c.id) }));
}

export async function loadCountries(): Promise<Option[]> {
  const { data, error } = await supabase.from('countries').select('code, name');
  if (error) throw error;
  return (data ?? []).map((c) => ({ value: c.code, label: loc(c.name, c.code) })).sort((a, b) => a.label.localeCompare(b.label));
}
```

`web/src/lib/experts.ts`:

```ts
import type { AppStatus } from '@shared/staff/permissions';
import i18n from './i18n';
import { supabase } from './supabase';

export interface Expert { id: string; name: string; openCases: number }
export const OPEN_STATUSES: AppStatus[] = ['under_review', 'additional_evidence', 'committee_review'];

export function countOpen(rows: { assigned_expert_id: string | null }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) if (r.assigned_expert_id) m.set(r.assigned_expert_id, (m.get(r.assigned_expert_id) ?? 0) + 1);
  return m;
}

/** Super admin only: other staff cannot read colleagues' staff_roles or profiles. */
export async function loadExperts(): Promise<Expert[]> {
  const { data: roles, error } = await supabase.from('staff_roles').select('user_id').eq('role', 'expert');
  if (error) throw error;
  const ids = (roles ?? []).map((r) => r.user_id);
  if (!ids.length) return [];
  const [profiles, open] = await Promise.all([
    supabase.from('profiles').select('id, full_name').in('id', ids),
    supabase.from('applications').select('assigned_expert_id').in('status', OPEN_STATUSES).in('assigned_expert_id', ids),
  ]);
  if (profiles.error) throw profiles.error;
  if (open.error) throw open.error;
  const names = new Map((profiles.data ?? []).map((p) => [p.id, p.full_name]));
  const counts = countOpen(open.data ?? []);
  return ids
    .map((id) => ({ id, name: names.get(id)?.trim() || i18n.t('actions.unnamedExpert'), openCases: counts.get(id) ?? 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
```

- [ ] **Step 4: Run the tests and type check**

Run: `npm run web:test && npm --prefix web run typecheck`
Expected: all pass. If `tsc` reports that `staff_queue` is not a known RPC, Task 1 Step 5 (`npm run db:types`) was skipped.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib
git commit -m "feat(web): queue data layer with URL filters, counts and reference lists

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Queue page — bucket tabs, filters, table, paging, keyboard

**Files:**
- Create: `web/src/components/StatusBadge.tsx`, `web/src/components/QueueFiltersBar.tsx`, `web/src/components/QueueTable.tsx`
- Replace: `web/src/pages/QueuePage.tsx`
- Test: `web/src/pages/__tests__/QueuePage.test.tsx`

**Interfaces:**
- Consumes: everything from Task 8; `useStaffUser` (Task 7); `useLoad`, `Loading`, `ErrorState`, `formatDate` (Task 4).
- Produces: `<StatusBadge status={AppStatus} />` (reused by Tasks 11, 13); route `/queue` reading `bucket`, filter keys and `page` from the URL.

- [ ] **Step 1: Write the failing test**

`web/src/pages/__tests__/QueuePage.test.tsx`:

```tsx
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../lib/i18n';
import { loadCategories, loadCountries, loadCounts, loadQueue, type QueueRow } from '../../lib/queue';
import { StaffContext } from '../../lib/staffContext';
import { renderUi } from '../../test/render';
import { QueuePage } from '../QueuePage';

vi.mock('../../lib/queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/queue')>()),
  loadCounts: vi.fn(), loadQueue: vi.fn(), loadCategories: vi.fn(), loadCountries: vi.fn(),
}));
vi.mock('../../lib/experts', () => ({ loadExperts: vi.fn().mockResolvedValue([]) }));

const row: QueueRow = {
  id: 'a1', number: 'APP-2026-000001', status: 'under_review', title: 'Most push-ups', holder: 'A', country: 'KZ',
  category: 'Sport', expertId: 'e1', expertName: 'Expert E', submittedAt: '2026-10-01T10:00:00Z', recommendation: null,
  evidenceTotal: 2, evidenceAssessed: 1, dueAt: null, overdue: false, days: 7,
};
const expert = { userId: 'e1', email: 'e@test', kind: { isAdmin: false, isExpert: true, isCommittee: false } };

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadCounts).mockResolvedValue([{ bucket: 'todo', count: 0 }, { bucket: 'waiting', count: 1 }, { bucket: 'finished', count: 4 }]);
  vi.mocked(loadQueue).mockResolvedValue({ rows: [row], total: 1 });
  vi.mocked(loadCategories).mockResolvedValue([]);
  vi.mocked(loadCountries).mockResolvedValue([]);
});

test('opens the first non-empty bucket, lists its cases and switches tabs', async () => {
  const user = userEvent.setup();
  renderUi(<StaffContext.Provider value={expert}><QueuePage /></StaffContext.Provider>, { route: '/queue' });
  expect(await screen.findByText('APP-2026-000001')).toBeInTheDocument();
  expect(loadQueue).toHaveBeenLastCalledWith({ bucket: 'waiting', filters: {}, page: 1 });
  expect(screen.getByRole('tab', { name: new RegExp(i18n.t('queue.bucket.finished')) })).toHaveTextContent('4');
  expect(screen.queryByRole('tab', { name: new RegExp(i18n.t('queue.bucket.unassigned')) })).toBeNull();
  await user.click(screen.getByRole('tab', { name: new RegExp(i18n.t('queue.bucket.finished')) }));
  await waitFor(() => expect(loadQueue).toHaveBeenLastCalledWith({ bucket: 'finished', filters: {}, page: 1 }));
});

test('reads filters and page from the URL', async () => {
  renderUi(<StaffContext.Provider value={expert}><QueuePage /></StaffContext.Provider>,
    { route: '/queue?bucket=finished&country_code=KZ&page=2' });
  await waitFor(() => expect(loadQueue).toHaveBeenLastCalledWith({ bucket: 'finished', filters: { country_code: 'KZ' }, page: 2 }));
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm run web:test`
Expected: FAIL — the interim `QueuePage` renders only a title.

- [ ] **Step 3: Implement the components**

`web/src/components/StatusBadge.tsx`:

```tsx
import { Badge } from '@mantine/core';
import type { AppStatus } from '@shared/staff/permissions';
import { useTranslation } from 'react-i18next';

const COLORS: Record<AppStatus, string> = {
  draft: 'gray', submitted: 'gray', pre_check: 'gray', under_review: 'blue', additional_evidence: 'yellow',
  committee_review: 'grape', approved: 'teal', rejected: 'gbrRed', appeal: 'orange', certified: 'green',
};

export function StatusBadge({ status }: { status: AppStatus }) {
  const { t } = useTranslation();
  return <Badge color={COLORS[status]} variant="light">{t(`status.${status}`)}</Badge>;
}
```

`web/src/components/QueueFiltersBar.tsx`:

```tsx
import { Group, Select, TextInput } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { useDebouncedValue } from '@mantine/hooks';
import { useEffect, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { Expert } from '../lib/experts';
import type { Option, QueueFilters } from '../lib/queue';

interface Props {
  filters: QueueFilters;
  onChange: (filters: QueueFilters) => void;
  categories: Option[];
  countries: Option[];
  experts: Expert[] | null; // null: the user may not filter by expert
  searchRef: RefObject<HTMLInputElement | null>;
}

export function QueueFiltersBar({ filters, onChange, categories, countries, experts, searchRef }: Props) {
  const { t } = useTranslation();
  const [search, setSearch] = useState(filters.q ?? '');
  const [debounced] = useDebouncedValue(search, 300);

  useEffect(() => setSearch(filters.q ?? ''), [filters.q]);
  useEffect(() => {
    const q = debounced.trim() || undefined;
    if (q !== filters.q) onChange({ ...filters, q });
    // only the debounced text triggers a search
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const set = (key: keyof QueueFilters) => (value: string | null) => onChange({ ...filters, [key]: value || undefined });

  return (
    <Group gap="sm" align="flex-end" wrap="wrap">
      <TextInput ref={searchRef} label={t('queue.search')} value={search} onChange={(e) => setSearch(e.currentTarget.value)} w={220} />
      <Select label={t('queue.category')} data={categories} value={filters.category_id ?? null} onChange={set('category_id')} clearable searchable w={200} />
      <Select label={t('queue.country')} data={countries} value={filters.country_code ?? null} onChange={set('country_code')} clearable searchable w={180} />
      {experts ? (
        <Select label={t('queue.expert')} data={experts.map((e) => ({ value: e.id, label: e.name }))}
          value={filters.expert_id ?? null} onChange={set('expert_id')} clearable searchable w={200} />
      ) : null}
      <DatePickerInput type="range" label={t('queue.submitted')} clearable w={260} valueFormat="DD.MM.YYYY"
        value={[filters.submitted_from ?? null, filters.submitted_to ?? null]}
        onChange={([from, to]) => onChange({ ...filters, submitted_from: from ?? undefined, submitted_to: to ?? undefined })} />
    </Group>
  );
}
```

`web/src/components/QueueTable.tsx`:

```tsx
import { Table, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { formatDate } from '../lib/i18n';
import type { QueueRow } from '../lib/queue';
import { StatusBadge } from './StatusBadge';

interface Props { rows: QueueRow[]; selected: number; showRecommendation: boolean; onOpen: (id: string) => void }

export function QueueTable({ rows, selected, showRecommendation, onOpen }: Props) {
  const { t } = useTranslation();
  return (
    <Table highlightOnHover verticalSpacing="xs" stickyHeader>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>{t('queue.col.number')}</Table.Th>
          <Table.Th>{t('queue.col.title')}</Table.Th>
          <Table.Th>{t('queue.col.category')}</Table.Th>
          <Table.Th>{t('queue.col.country')}</Table.Th>
          <Table.Th>{t('queue.col.expert')}</Table.Th>
          <Table.Th>{t('queue.col.status')}</Table.Th>
          <Table.Th ta="right">{t('queue.col.days')}</Table.Th>
          <Table.Th>{t('queue.col.due')}</Table.Th>
          <Table.Th ta="right">{t('queue.col.evidence')}</Table.Th>
          {showRecommendation ? <Table.Th>{t('queue.col.recommendation')}</Table.Th> : null}
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r, i) => (
          <Table.Tr key={r.id} onClick={() => onOpen(r.id)} style={{ cursor: 'pointer' }}
            bg={i === selected ? 'var(--mantine-color-default-hover)' : undefined} aria-selected={i === selected}>
            <Table.Td><Text size="sm" fw={600} ff="monospace">{r.number}</Text></Table.Td>
            <Table.Td>{r.title}</Table.Td>
            <Table.Td>{r.category}</Table.Td>
            <Table.Td>{r.country ?? t('app.none')}</Table.Td>
            <Table.Td>{r.expertName ?? t('app.none')}</Table.Td>
            <Table.Td><StatusBadge status={r.status} /></Table.Td>
            <Table.Td ta="right">{r.days}</Table.Td>
            <Table.Td>
              {r.dueAt ? <Text size="sm" c={r.overdue ? 'gbrRed.8' : undefined} fw={r.overdue ? 700 : undefined}>{formatDate(r.dueAt, false)}</Text> : t('app.none')}
            </Table.Td>
            <Table.Td ta="right">{r.evidenceAssessed}/{r.evidenceTotal}</Table.Td>
            {showRecommendation ? <Table.Td>{r.recommendation ? t(`recommendation.${r.recommendation}`) : t('app.none')}</Table.Td> : null}
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
```

Replace `web/src/pages/QueuePage.tsx`:

```tsx
import { Badge, Group, Pagination, Paper, Stack, Tabs, Text, Title } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { ErrorState, Loading } from '../components/LoadState';
import { QueueFiltersBar } from '../components/QueueFiltersBar';
import { QueueTable } from '../components/QueueTable';
import { loadExperts } from '../lib/experts';
import {
  defaultBucket, loadCategories, loadCounts, loadCountries, loadQueue, PAGE_SIZE, parseQuery, toSearch,
  type Bucket, type QueueQuery,
} from '../lib/queue';
import { useStaffUser } from '../lib/staffContext';
import { useLoad } from '../lib/useLoad';

export function QueuePage() {
  const { t } = useTranslation();
  const { kind } = useStaffUser();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => parseQuery(params), [params]);
  const counts = useLoad(loadCounts, []);
  const bucket: Bucket | null = query.bucket ?? (counts.data ? defaultBucket(counts.data) : null);
  const effective: QueueQuery = { ...query, bucket };
  const key = toSearch(effective).toString();
  const list = useLoad(() => loadQueue(effective), [key]);
  const options = useLoad(
    () => Promise.all([loadCategories(), loadCountries(), kind.isAdmin ? loadExperts() : Promise.resolve(null)]),
    [kind.isAdmin],
  );
  const [selected, setSelected] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const rows = list.data?.rows ?? [];

  useEffect(() => setSelected(0), [key]);

  const update = (patch: Partial<QueueQuery>) => setParams(toSearch({ ...effective, page: 1, ...patch }));
  // the case header links back to this exact list (bucket, filters, page)
  const open = (id: string) => navigate(`/case/${id}`, { state: { from: `/queue?${params.toString()}` } });

  useHotkeys([
    ['/', () => searchRef.current?.focus()],
    ['j', () => setSelected((s) => Math.min(s + 1, Math.max(rows.length - 1, 0)))],
    ['k', () => setSelected((s) => Math.max(s - 1, 0))],
    ['Enter', () => { if (rows[selected]) open(rows[selected].id); }],
  ]);

  if (counts.error && !counts.data) return <ErrorState error={counts.error} onRetry={counts.reload} />;
  if (!counts.data) return <Loading />;
  const [categories, countries, experts] = options.data ?? [[], [], null];
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / PAGE_SIZE));

  return (
    <Stack gap="md">
      <Group justify="space-between" align="baseline">
        <Title order={2}>{t('queue.title')}</Title>
        <Text size="xs" c="dimmed">{t('queue.keys')}</Text>
      </Group>
      <Tabs value={bucket} onChange={(v) => v && update({ bucket: v as Bucket })} keepMounted={false}>
        <Tabs.List>
          {counts.data.map((c) => (
            <Tabs.Tab key={c.bucket} value={c.bucket}
              rightSection={<Badge size="sm" variant={c.count ? 'filled' : 'light'} color={c.count ? 'navy' : 'gray'}>{c.count}</Badge>}>
              {t(`queue.bucket.${c.bucket}`)}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>
      <QueueFiltersBar filters={query.filters} onChange={(filters) => update({ filters })}
        categories={categories} countries={countries} experts={experts} searchRef={searchRef} />
      <Paper withBorder radius="md">
        {list.error ? <ErrorState error={list.error} onRetry={list.reload} />
          : list.loading && !list.data ? <Loading />
          : rows.length === 0 ? <Text c="dimmed" p="lg">{t('queue.empty')}</Text>
          : <QueueTable rows={rows} selected={selected} showRecommendation={kind.isAdmin} onOpen={open} />}
      </Paper>
      <Group justify="space-between">
        <Text size="sm" c="dimmed">{t('queue.total', { count: list.data?.total ?? 0 })}</Text>
        {pages > 1 ? <Pagination total={pages} value={query.page} onChange={(page) => update({ page })} /> : null}
      </Group>
    </Stack>
  );
}
```

- [ ] **Step 4: Run tests, type check and build**

Run: `npm run web:test && npm --prefix web run build`
Expected: all pass.

- [ ] **Step 5: Check in the browser**

With the local stack and an MFA-enrolled super admin (Task 7 Step 6, grant `super_admin`): open `/queue` — tabs Unassigned · Awaiting decision · In review · Waiting for applicant · Finished with counts; filters change the URL; `/` focuses search; `j`/`k` move the highlighted row. With no cases the table shows "No cases in this list." (cases appear after Task 15's demo script — for now insert one with the SQL used in `18_staff_queue.test.sql` if you want to see rows). Switch to RU and dark theme once to check both.

- [ ] **Step 6: Commit**

```bash
git add web/src
git commit -m "feat(web): case queue with bucket tabs, filters, paging and keyboard navigation

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 10: Case data — loader, files with version counts, votes, timeline, messages

**Files:**
- Create: `web/src/lib/case.ts`, `web/src/lib/timeline.ts`, `web/src/lib/messages.ts`
- Test: `web/src/lib/__tests__/case.test.ts`, `web/src/lib/__tests__/timeline.test.ts`, `web/src/lib/__tests__/messages.test.ts`

**Interfaces:**
- Consumes: `supabase`, `loc`, `i18n` (Task 4).
- Produces (`lib/case.ts`):
  - `type Application = Database['public']['Tables']['applications']['Row']`, `type EvidenceType`, `type EvidenceStatus`, `type Recommendation`, `type Vote` (DB enums).
  - `interface FileVersion { id; evidence_file_id; version: number; file_name; mime_type; size_bytes: number; sha256; storage_path; created_at }`
  - `interface CaseFile { id; evidence_number; evidence_type: EvidenceType; status: EvidenceStatus; title: string | null; currentVersion: FileVersion | null; versionCount: number; commentCount: number }`
  - `interface CaseWitness { id; full_name; email; status: 'pending' | 'verified' | 'declined'; statement: { statement: string | null; confirmed_presence: boolean; signed_at: string } | null }`
  - `interface CaseReview { id; assessment; recommendation: Recommendation; created_at; expert_id; expertName: string | null }`
  - `interface CommitteeVote { id; member_id; vote: Vote; comment: string | null; created_at; memberName: string | null }`
  - `interface EvidenceRequest { id; message; due_at: string | null; resolved_at: string | null; created_at }`
  - `interface StaffCase { app: Application; category: string; applicantName: string | null; expertName: string | null; files: CaseFile[]; witnesses: CaseWitness[]; requests: EvidenceRequest[]; reviews: CaseReview[]; votes: CommitteeVote[]; payment: { amount: number; currency: string; created_at: string } | null }`
  - `assembleFiles(files, versions, comments): CaseFile[]`, `assembleWitnesses(witnesses, statements): CaseWitness[]`, `voteSummary(votes): { approve: number; reject: number; abstain: number }`, `hasVoted(votes, userId): boolean`, `formatMoney(amount: number, currency: string): string`, `formatBytes(n: number): string`, `loadCase(appId: string): Promise<StaffCase>`, `witnessAudit(witnessId: string): Promise<{ ip: string | null; user_agent: string | null; id_last4: string | null; signed_at: string } | null>`.
- Produces (`lib/timeline.ts`): `type StepKey`, `type StepState = 'done' | 'current' | 'upcoming' | 'failed'`, `interface TimelineStep { key: StepKey; state: StepState; note: string }`, `type Translate = (key: string, opts?: Record<string, unknown>) => string`, `buildTimeline(i: { status; createdAt; submittedAt; updatedAt; paidAt; paidAmount }, t: Translate, d: (iso: string | null) => string): TimelineStep[]`.
- Produces (`lib/messages.ts`): `interface Message { id; body; sender_id; created_at; read_at: string | null }`, `loadMessages(appId)`, `sendMessage(appId, body)` (throws `MESSAGE_REQUIRED` on blank), `markApplicantMessagesRead(appId, applicantId)`, `type SenderKind = 'me' | 'applicant' | 'gbr'`, `senderLabel(senderId, me, applicantId): SenderKind`.

- [ ] **Step 1: Write the failing tests**

`web/src/lib/__tests__/case.test.ts`:

```ts
import { assembleFiles, assembleWitnesses, formatBytes, formatMoney, hasVoted, voteSummary, type FileVersion } from '../case';
import i18n from '../i18n';

vi.mock('../supabase', () => ({ supabase: {} }));
beforeAll(() => i18n.changeLanguage('en'));

const v = (id: string, file: string, version: number): FileVersion => ({
  id, evidence_file_id: file, version, file_name: `${id}.mp4`, mime_type: 'video/mp4', size_bytes: 10, sha256: 'x',
  storage_path: `a/${file}/${version}`, created_at: '2026-10-01T00:00:00Z',
});

test('assembleFiles: current version, version and comment counts, superseded files hidden', () => {
  const files = [
    { id: 'f1', evidence_number: 'EV-1', evidence_type: 'video' as const, status: 'accepted' as const, title: null, current_version_id: 'v2' },
    { id: 'f2', evidence_number: 'EV-2', evidence_type: 'photo' as const, status: 'superseded' as const, title: null, current_version_id: null },
  ];
  const out = assembleFiles(files, [v('v1', 'f1', 1), v('v2', 'f1', 2)], [{ evidence_file_id: 'f1' }]);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ id: 'f1', versionCount: 2, commentCount: 1 });
  expect(out[0].currentVersion?.id).toBe('v2');
});

test('assembleWitnesses attaches statements', () => {
  const out = assembleWitnesses(
    [{ id: 'w1', full_name: 'W', email: 'w@x', status: 'verified' }, { id: 'w2', full_name: 'Z', email: 'z@x', status: 'pending' }],
    [{ witness_id: 'w1', statement: 'Saw it', confirmed_presence: true, signed_at: '2026-10-01T00:00:00Z' }],
  );
  expect(out[0].statement?.statement).toBe('Saw it');
  expect(out[1].statement).toBeNull();
});

test('votes: summary and own vote', () => {
  const votes = [
    { id: '1', member_id: 'c1', vote: 'approve' as const, comment: null, created_at: '', memberName: null },
    { id: '2', member_id: 'c2', vote: 'approve' as const, comment: 'ok', created_at: '', memberName: null },
    { id: '3', member_id: 'c3', vote: 'abstain' as const, comment: null, created_at: '', memberName: null },
  ];
  expect(voteSummary(votes)).toEqual({ approve: 2, reject: 0, abstain: 1 });
  expect(hasVoted(votes, 'c2')).toBe(true);
  expect(hasVoted(votes, 'c9')).toBe(false);
});

test('money in major units, sizes in KB/MB', () => {
  expect(formatMoney(15000, 'USD')).toBe('$150.00');
  expect(formatBytes(2048)).toBe(i18n.t('evidence.sizeKb', { n: '2' }));
  expect(formatBytes(5 * 1048576)).toBe(i18n.t('evidence.sizeMb', { n: '5' }));
});
```

`web/src/lib/__tests__/timeline.test.ts`:

```ts
import { buildTimeline } from '../timeline';

const t = (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key);
const d = (iso: string | null) => iso ?? '-';
const base = { createdAt: 'c', submittedAt: 's', updatedAt: 'u', paidAt: 'p', paidAmount: '$150.00' };

test('under review: earlier steps done, review current', () => {
  const steps = buildTimeline({ ...base, status: 'under_review' }, t, d);
  expect(steps.map((s) => [s.key, s.state])).toEqual([
    ['draft', 'done'], ['payment', 'done'], ['submitted', 'done'], ['review', 'current'], ['decision', 'upcoming'], ['certificate', 'upcoming'],
  ]);
  expect(steps[1].note).toBe('$150.00 · p');
  expect(steps[3].note).toBe('timeline.note.now');
});

test('rejected ends with a failed decision and no certificate', () => {
  const steps = buildTimeline({ ...base, status: 'rejected' }, t, d);
  expect(steps.map((s) => s.key)).toEqual(['draft', 'payment', 'submitted', 'review', 'decision']);
  expect(steps[4]).toEqual({ key: 'decision', state: 'failed', note: 'timeline.note.rejected:{"date":"u"}' });
});

test('committee review and certified', () => {
  expect(buildTimeline({ ...base, status: 'committee_review' }, t, d)[3].note).toBe('timeline.note.committee');
  expect(buildTimeline({ ...base, status: 'certified' }, t, d).every((s) => s.state === 'done')).toBe(true);
});
```

`web/src/lib/__tests__/messages.test.ts`:

```ts
import { sendMessage, senderLabel } from '../messages';

vi.mock('../supabase', () => ({ supabase: {} }));

test('senderLabel', () => {
  expect(senderLabel('me', 'me', 'app')).toBe('me');
  expect(senderLabel('app', 'me', 'app')).toBe('applicant');
  expect(senderLabel('colleague', 'me', 'app')).toBe('gbr');
});

test('blank messages are refused before any request', async () => {
  await expect(sendMessage('a1', '   ')).rejects.toThrow('MESSAGE_REQUIRED');
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`web/src/lib/case.ts`:

```ts
import type { Database } from '@shared/database.types';
import i18n, { loc } from './i18n';
import { supabase } from './supabase';

type Enums = Database['public']['Enums'];
export type Application = Database['public']['Tables']['applications']['Row'];
export type EvidenceType = Enums['evidence_type'];
export type EvidenceStatus = Enums['evidence_status'];
export type Recommendation = Enums['review_recommendation'];
export type Vote = Enums['committee_vote'];

export interface FileVersion {
  id: string; evidence_file_id: string; version: number; file_name: string; mime_type: string;
  size_bytes: number; sha256: string; storage_path: string; created_at: string;
}
export interface CaseFile {
  id: string; evidence_number: string; evidence_type: EvidenceType; status: EvidenceStatus; title: string | null;
  currentVersion: FileVersion | null; versionCount: number; commentCount: number;
}
export interface CaseWitness {
  id: string; full_name: string; email: string; status: 'pending' | 'verified' | 'declined';
  statement: { statement: string | null; confirmed_presence: boolean; signed_at: string } | null;
}
export interface CaseReview { id: string; assessment: string; recommendation: Recommendation; created_at: string; expert_id: string; expertName: string | null }
export interface CommitteeVote { id: string; member_id: string; vote: Vote; comment: string | null; created_at: string; memberName: string | null }
export interface EvidenceRequest { id: string; message: string; due_at: string | null; resolved_at: string | null; created_at: string }
export interface StaffCase {
  app: Application;
  category: string;
  applicantName: string | null;
  expertName: string | null;
  files: CaseFile[];
  witnesses: CaseWitness[];
  requests: EvidenceRequest[];
  reviews: CaseReview[];
  votes: CommitteeVote[];
  payment: { amount: number; currency: string; created_at: string } | null;
}

interface FileRow { id: string; evidence_number: string; evidence_type: EvidenceType; status: EvidenceStatus; title: string | null; current_version_id: string | null }
type WitnessRow = Omit<CaseWitness, 'statement'>;
interface StatementRow { witness_id: string; statement: string | null; confirmed_presence: boolean; signed_at: string }

export function assembleFiles(files: FileRow[], versions: FileVersion[], comments: { evidence_file_id: string }[]): CaseFile[] {
  return files.filter((f) => f.status !== 'superseded').map((f) => {
    const own = versions.filter((v) => v.evidence_file_id === f.id);
    return {
      id: f.id, evidence_number: f.evidence_number, evidence_type: f.evidence_type, status: f.status, title: f.title,
      currentVersion: own.find((v) => v.id === f.current_version_id) ?? null,
      versionCount: own.length,
      commentCount: comments.filter((c) => c.evidence_file_id === f.id).length,
    };
  });
}

export function assembleWitnesses(witnesses: WitnessRow[], statements: StatementRow[]): CaseWitness[] {
  return witnesses.map((w) => {
    const s = statements.find((x) => x.witness_id === w.id);
    return { ...w, statement: s ? { statement: s.statement, confirmed_presence: s.confirmed_presence, signed_at: s.signed_at } : null };
  });
}

export function voteSummary(votes: Pick<CommitteeVote, 'vote'>[]): { approve: number; reject: number; abstain: number } {
  const out = { approve: 0, reject: 0, abstain: 0 };
  for (const v of votes) out[v.vote] += 1;
  return out;
}

export const hasVoted = (votes: Pick<CommitteeVote, 'member_id'>[], userId: string): boolean => votes.some((v) => v.member_id === userId);

/** Amounts are stored in minor units (cents). */
export function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat(i18n.language, { style: 'currency', currency }).format(amount / 100);
}

export function formatBytes(n: number): string {
  const num = (x: number) => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(x);
  if (n >= 1048576) return i18n.t('evidence.sizeMb', { n: num(n / 1048576) });
  return i18n.t('evidence.sizeKb', { n: num(Math.max(1, Math.round(n / 1024))) });
}

const none = { data: [], error: null };

export async function loadCase(appId: string): Promise<StaffCase> {
  const { data: app, error } = await supabase.from('applications').select('*').eq('id', appId).maybeSingle();
  if (error) throw error;
  if (!app) throw new Error('APPLICATION_NOT_FOUND');
  const [cat, files, witnesses, requests, reviews, votes, pay] = await Promise.all([
    app.category_id
      ? supabase.from('record_categories').select('name').eq('id', app.category_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase.from('evidence_files').select('id, evidence_number, evidence_type, status, title, current_version_id').eq('application_id', appId).order('created_at'),
    supabase.from('witnesses').select('id, full_name, email, status').eq('application_id', appId).order('created_at'),
    supabase.from('evidence_requests').select('id, message, due_at, resolved_at, created_at').eq('application_id', appId).order('created_at', { ascending: false }),
    supabase.from('expert_reviews').select('id, assessment, recommendation, created_at, expert_id').eq('application_id', appId).order('created_at', { ascending: false }),
    supabase.from('committee_reviews').select('id, member_id, vote, comment, created_at').eq('application_id', appId).order('created_at'),
    supabase.from('payments').select('amount, currency, created_at').eq('application_id', appId).eq('status', 'paid').maybeSingle(),
  ]);
  for (const r of [files, witnesses, requests, reviews, votes]) if (r.error) throw r.error;

  const fileRows = (files.data ?? []) as FileRow[];
  const fileIds = fileRows.map((f) => f.id);
  const witnessRows = (witnesses.data ?? []) as WitnessRow[];
  const reviewRows = reviews.data ?? [];
  const voteRows = votes.data ?? [];
  const people = [...new Set([app.applicant_id, app.assigned_expert_id, ...reviewRows.map((r) => r.expert_id), ...voteRows.map((v) => v.member_id)]
    .filter((x): x is string => !!x))];

  const [versions, comments, statements, profiles] = await Promise.all([
    fileIds.length
      ? supabase.from('evidence_versions').select('id, evidence_file_id, version, file_name, mime_type, size_bytes, sha256, storage_path, created_at').in('evidence_file_id', fileIds)
      : Promise.resolve(none),
    fileIds.length ? supabase.from('evidence_comments').select('evidence_file_id').in('evidence_file_id', fileIds) : Promise.resolve(none),
    witnessRows.length
      ? supabase.from('witness_statements').select('witness_id, statement, confirmed_presence, signed_at').in('witness_id', witnessRows.map((w) => w.id))
      : Promise.resolve(none),
    // RLS: names of colleagues are visible to super admins only; others see null
    supabase.from('profiles').select('id, full_name').in('id', people),
  ]);
  for (const r of [versions, comments, statements, profiles]) if (r.error) throw r.error;
  const names = new Map(((profiles.data ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name?.trim() || null]));

  return {
    app,
    category: loc(cat.data?.name, ''),
    applicantName: names.get(app.applicant_id) ?? null,
    expertName: app.assigned_expert_id ? names.get(app.assigned_expert_id) ?? null : null,
    files: assembleFiles(fileRows, (versions.data ?? []) as FileVersion[], (comments.data ?? []) as { evidence_file_id: string }[]),
    witnesses: assembleWitnesses(witnessRows, (statements.data ?? []) as StatementRow[]),
    requests: (requests.data ?? []) as EvidenceRequest[],
    reviews: reviewRows.map((r) => ({ ...r, expertName: names.get(r.expert_id) ?? null })),
    votes: voteRows.map((v) => ({ ...v, memberName: names.get(v.member_id) ?? null })),
    payment: pay.data ?? null,
  };
}

export async function witnessAudit(witnessId: string) {
  const { data, error } = await supabase.rpc('witness_statement_audit', { p_witness: witnessId });
  if (error) throw error;
  const row = (data ?? [])[0];
  return row ? { ip: row.ip ? String(row.ip) : null, user_agent: row.user_agent ?? null, id_last4: row.id_last4 ?? null, signed_at: row.signed_at } : null;
}
```

`web/src/lib/timeline.ts` (port of `mobile/src/lib/cases.ts` `buildTimeline`, keys under `timeline.note.*`):

```ts
import type { AppStatus } from '@shared/staff/permissions';

export type StepKey = 'draft' | 'payment' | 'submitted' | 'review' | 'decision' | 'certificate';
export type StepState = 'done' | 'current' | 'upcoming' | 'failed';
export interface TimelineStep { key: StepKey; state: StepState; note: string }
export type Translate = (key: string, opts?: Record<string, unknown>) => string;

const IN_REVIEW: AppStatus[] = ['under_review', 'additional_evidence', 'committee_review'];
const DECIDED: AppStatus[] = ['approved', 'rejected', 'certified'];

export function buildTimeline(
  i: { status: AppStatus; createdAt: string; submittedAt: string | null; updatedAt: string; paidAt: string | null; paidAmount: string | null },
  t: Translate,
  d: (iso: string | null) => string,
): TimelineStep[] {
  const draft = i.status === 'draft';
  const decided = DECIDED.includes(i.status);
  const reviewNote =
    i.status === 'additional_evidence' ? t('timeline.note.additionalEvidence')
    : i.status === 'committee_review' ? t('timeline.note.committee')
    : IN_REVIEW.includes(i.status) ? t('timeline.note.now')
    : i.status === 'appeal' ? t('timeline.note.done')
    : decided ? t('timeline.note.finished', { date: d(i.updatedAt) }) : t('timeline.note.waiting');
  const steps: TimelineStep[] = [
    { key: 'draft', state: draft ? 'current' : 'done', note: d(i.createdAt) },
    { key: 'payment', state: i.paidAt ? 'done' : 'upcoming', note: i.paidAt ? `${i.paidAmount ?? ''} · ${d(i.paidAt)}` : t('timeline.note.waiting') },
    {
      key: 'submitted', state: draft ? 'upcoming' : i.submittedAt ? 'done' : 'current',
      note: draft ? t('timeline.note.waiting') : i.submittedAt ? d(i.submittedAt) : t('timeline.note.now'),
    },
    { key: 'review', state: decided || i.status === 'appeal' ? 'done' : IN_REVIEW.includes(i.status) ? 'current' : 'upcoming', note: reviewNote },
  ];
  if (i.status === 'rejected') {
    steps.push({ key: 'decision', state: 'failed', note: t('timeline.note.rejected', { date: d(i.updatedAt) }) });
    return steps;
  }
  if (i.status === 'appeal') steps.push({ key: 'decision', state: 'current', note: t('timeline.note.appeal') });
  else steps.push({ key: 'decision', state: decided ? 'done' : 'upcoming', note: decided ? t('timeline.note.approved', { date: d(i.updatedAt) }) : t('timeline.note.waiting') });
  steps.push({
    key: 'certificate',
    state: i.status === 'certified' ? 'done' : i.status === 'approved' ? 'current' : 'upcoming',
    note: i.status === 'certified' ? t('timeline.note.issued', { date: d(i.updatedAt) }) : t('timeline.note.afterApproval'),
  });
  return steps;
}
```

`web/src/lib/messages.ts`:

```ts
import { supabase } from './supabase';

export interface Message { id: string; body: string; sender_id: string; created_at: string; read_at: string | null }

export async function loadMessages(appId: string): Promise<Message[]> {
  const { data, error } = await supabase.from('messages').select('id, body, sender_id, created_at, read_at').eq('application_id', appId).order('created_at');
  if (error) throw error;
  return data ?? [];
}

export async function sendMessage(appId: string, body: string): Promise<void> {
  const text = body.trim();
  if (!text) throw new Error('MESSAGE_REQUIRED');
  const { error } = await supabase.from('messages').insert({ application_id: appId, body: text });
  if (error) throw error;
}

/**
 * read_at is shared by every reader. Staff mark only the applicant's messages: marking a colleague's
 * message to the applicant as read would hide the applicant's unread badge.
 */
export async function markApplicantMessagesRead(appId: string, applicantId: string): Promise<void> {
  await supabase.from('messages').update({ read_at: new Date().toISOString() })
    .eq('application_id', appId).eq('sender_id', applicantId).is('read_at', null);
}

export type SenderKind = 'me' | 'applicant' | 'gbr';

export function senderLabel(senderId: string, me: string, applicantId: string): SenderKind {
  if (senderId === me) return 'me';
  return senderId === applicantId ? 'applicant' : 'gbr';
}
```

- [ ] **Step 4: Run tests and type check**

Run: `npm run web:test && npm --prefix web run typecheck`
Expected: all pass. If `formatMoney` returns `US$150.00` under the jsdom locale, keep `i18n.language` as `en` in the test (already set in `beforeAll`) and check that Node has full ICU (`node -p "Intl.NumberFormat('en',{style:'currency',currency:'USD'}).format(150)"` → `$150.00`).

- [ ] **Step 5: Commit**

```bash
git add web/src/lib
git commit -m "feat(web): case data layer with versions, committee votes, timeline and messages

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Case page — details, witnesses, timeline, evidence/reviews/votes/messages tabs

**Files:**
- Create: `web/src/components/case/CaseHeader.tsx`, `web/src/components/case/CaseDetails.tsx`, `web/src/components/case/WitnessList.tsx`, `web/src/components/case/CaseTimeline.tsx`, `web/src/components/case/EvidenceTab.tsx`, `web/src/components/case/ReviewsTab.tsx`, `web/src/components/case/VotesTab.tsx`, `web/src/components/case/MessagesTab.tsx`
- Create: `web/src/pages/CasePage.tsx`
- Modify: `web/src/router.tsx`
- Test: `web/src/pages/__tests__/CasePage.test.tsx`

**Interfaces:**
- Consumes: Task 10 (`loadCase`, `StaffCase`, `voteSummary`, `formatMoney`, `formatBytes`, `witnessAudit`, `buildTimeline`, messages lib); `StatusBadge` (Task 9); `useStaffUser` (Task 7).
- Produces: route `/case/:id`; `CasePage` renders `<CaseHeader>`, then a slot where Task 12 inserts `<ActionBar data={data} onChanged={reload} />`. Exported test fixture builder is not shared — each test builds its own `StaffCase`.

- [ ] **Step 1: Write the failing test**

`web/src/pages/__tests__/CasePage.test.tsx`:

```tsx
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadCase, type StaffCase } from '../../lib/case';
import i18n from '../../lib/i18n';
import { StaffContext } from '../../lib/staffContext';
import { renderUi } from '../../test/render';
import { CasePage } from '../CasePage';

vi.mock('../../lib/case', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/case')>()),
  loadCase: vi.fn(),
  witnessAudit: vi.fn(),
}));
vi.mock('../../lib/messages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/messages')>()),
  loadMessages: vi.fn().mockResolvedValue([]),
  markApplicantMessagesRead: vi.fn().mockResolvedValue(undefined),
}));

const fixture = (over: Partial<StaffCase['app']> = {}): StaffCase => ({
  app: {
    id: 'a1', application_number: 'APP-2026-000001', applicant_id: 'u1', status: 'committee_review', title: 'Most push-ups',
    description: 'One hour, strict form.', measurement_value: 2806, measurement_unit: 'reps', record_date: '2026-08-14',
    city: 'Almaty', country_code: 'KZ', venue: 'Central Stadium', holder_name: 'Aigerim', assigned_expert_id: 'e1',
    submitted_at: '2026-09-01T10:00:00Z', created_at: '2026-08-20T10:00:00Z', updated_at: '2026-09-10T10:00:00Z',
    previous_record_note: null, category_id: 'cat',
    ...over,
  } as StaffCase['app'],
  category: 'Sport', applicantName: 'Aigerim', expertName: 'Expert E',
  files: [{ id: 'f1', evidence_number: 'EV-00000001', evidence_type: 'video', status: 'accepted', title: 'Full video',
    currentVersion: { id: 'v1', evidence_file_id: 'f1', version: 1, file_name: 'run.mp4', mime_type: 'video/mp4', size_bytes: 5 * 1048576,
      sha256: 'abc', storage_path: 'a1/f1/1', created_at: '2026-08-21T10:00:00Z' }, versionCount: 2, commentCount: 1 }],
  witnesses: [], requests: [], reviews: [],
  votes: [{ id: 'cv1', member_id: 'c1', vote: 'approve', comment: 'Agree', created_at: '2026-09-11T10:00:00Z', memberName: null }],
  payment: { amount: 15000, currency: 'USD', created_at: '2026-08-30T10:00:00Z' },
});

// a member who already voted: no action bar (Task 12), so the vote summary appears once
const member = { userId: 'c1', email: 'c@test', kind: { isAdmin: false, isExpert: false, isCommittee: true } };

test('shows the case, its evidence and the committee votes', async () => {
  void i18n.changeLanguage('en');
  vi.mocked(loadCase).mockResolvedValue(fixture());
  const user = userEvent.setup();
  renderUi(<StaffContext.Provider value={member}><CasePage /></StaffContext.Provider>, { route: '/case/a1', path: '/case/:id' });
  expect(await screen.findByText('Most push-ups')).toBeInTheDocument();
  expect(screen.getByText('APP-2026-000001')).toBeInTheDocument();
  expect(screen.getByText('2806 reps')).toBeInTheDocument();
  expect(screen.getByText('EV-00000001')).toBeInTheDocument();
  expect(screen.getByText(i18n.t('case.versions', { count: 2 }))).toBeInTheDocument();
  await user.click(screen.getByRole('tab', { name: i18n.t('case.tabs.votes') }));
  expect(screen.getByText(i18n.t('case.votesSummary', { approve: 1, reject: 0, abstain: 0 }))).toBeInTheDocument();
  expect(screen.getByText('Agree')).toBeInTheDocument();
  expect(loadCase).toHaveBeenCalledWith('a1');
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm run web:test`
Expected: FAIL — `../CasePage` not found.

- [ ] **Step 3: Implement the components**

`web/src/components/case/CaseHeader.tsx`:

```tsx
import { Anchor, Group, Stack, Text, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import type { StaffCase } from '../../lib/case';
import { StatusBadge } from '../StatusBadge';

export function CaseHeader({ data }: { data: StaffCase }) {
  const { t } = useTranslation();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/queue';
  return (
    <Stack gap={4}>
      <Anchor component={Link} to={from} size="sm">← {t('app.back')}</Anchor>
      <Group gap="sm">
        <Text ff="monospace" fw={700}>{data.app.application_number ?? t('app.none')}</Text>
        <StatusBadge status={data.app.status} />
      </Group>
      <Title order={2}>{data.app.title ?? t('app.none')}</Title>
    </Stack>
  );
}
```

`web/src/components/case/CaseDetails.tsx`:

```tsx
import { Paper, SimpleGrid, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatMoney, type StaffCase } from '../../lib/case';
import { formatDate } from '../../lib/i18n';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <Text size="xs" c="dimmed">{label}</Text>
      <Text size="sm">{children}</Text>
    </div>
  );
}

export function CaseDetails({ data }: { data: StaffCase }) {
  const { t } = useTranslation();
  const a = data.app;
  const none = t('app.none');
  const place = [a.venue, a.city, a.country_code].filter(Boolean).join(', ');
  const measurement = a.measurement_value !== null ? `${a.measurement_value} ${a.measurement_unit ?? ''}`.trim() : none;
  return (
    <Paper withBorder p="md">
      <SimpleGrid cols={2} spacing="sm">
        <Field label={t('case.category')}>{data.category || none}</Field>
        <Field label={t('case.applicant')}>{data.applicantName ?? none}</Field>
        <Field label={t('case.holder')}>{a.holder_name || none}</Field>
        <Field label={t('case.measurement')}>{measurement}</Field>
        <Field label={t('case.recordDate')}>{formatDate(a.record_date, false)}</Field>
        <Field label={t('case.place')}>{place || none}</Field>
        <Field label={t('case.previous')}>{a.previous_record_note || none}</Field>
        <Field label={t('case.expert')}>{a.assigned_expert_id ? data.expertName ?? none : t('case.unassigned')}</Field>
        <Field label={t('case.submitted')}>{formatDate(a.submitted_at)}</Field>
        <Field label={t('case.fee')}>
          {data.payment
            ? t('case.paid', { amount: formatMoney(data.payment.amount, data.payment.currency), date: formatDate(data.payment.created_at, false) })
            : t('case.unpaid')}
        </Field>
      </SimpleGrid>
      {a.description ? (
        <>
          <Text size="xs" c="dimmed" mt="md">{t('case.description')}</Text>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{a.description}</Text>
        </>
      ) : null}
    </Paper>
  );
}
```

`web/src/components/case/WitnessList.tsx`:

```tsx
import { Badge, Button, Group, Loader, Paper, Popover, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { witnessAudit, type CaseWitness } from '../../lib/case';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/i18n';

type Audit = Awaited<ReturnType<typeof witnessAudit>>;
const COLORS = { pending: 'gray', verified: 'teal', declined: 'gbrRed' } as const;

function WitnessItem({ w }: { w: CaseWitness }) {
  const { t } = useTranslation();
  const [audit, setAudit] = useState<Audit | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const none = t('app.none');
  const load = () => { if (audit === undefined) witnessAudit(w.id).then(setAudit, setError); };
  return (
    <div>
      <Group justify="space-between">
        <Text fw={600} size="sm">{w.full_name}</Text>
        <Badge variant="light" color={COLORS[w.status]}>{t(`case.witnessStatus.${w.status}`)}</Badge>
      </Group>
      <Text size="xs" c="dimmed">{w.email}</Text>
      {w.statement ? (
        <>
          {w.statement.statement ? <Text size="sm" mt={4} style={{ whiteSpace: 'pre-wrap' }}>{w.statement.statement}</Text> : null}
          <Text size="xs" c="dimmed">
            {w.statement.confirmed_presence ? `${t('case.presence')} · ` : ''}{t('case.signed', { date: formatDate(w.statement.signed_at) })}
          </Text>
          <Popover width={320} position="bottom-start" onOpen={load}>
            <Popover.Target>
              <Button size="compact-xs" variant="subtle">{t('case.audit')}</Button>
            </Popover.Target>
            <Popover.Dropdown>
              {error ? <Text size="xs">{errorMessage(error)}</Text>
                : audit === undefined ? <Loader size="xs" />
                : audit === null ? <Text size="xs">{none}</Text>
                : (
                  <Stack gap={2}>
                    <Text size="xs">{t('case.auditIp')}: {audit.ip ?? none}</Text>
                    <Text size="xs">{t('case.auditAgent')}: {audit.user_agent ?? none}</Text>
                    <Text size="xs">{t('case.auditId')}: {audit.id_last4 ?? none}</Text>
                  </Stack>
                )}
            </Popover.Dropdown>
          </Popover>
        </>
      ) : null}
    </div>
  );
}

export function WitnessList({ witnesses }: { witnesses: CaseWitness[] }) {
  const { t } = useTranslation();
  return (
    <Paper withBorder p="md">
      <Title order={5} mb="sm">{t('case.witnesses')}</Title>
      {witnesses.length === 0
        ? <Text size="sm" c="dimmed">{t('case.noWitnesses')}</Text>
        : <Stack gap="md">{witnesses.map((w) => <WitnessItem key={w.id} w={w} />)}</Stack>}
    </Paper>
  );
}
```

`web/src/components/case/CaseTimeline.tsx`:

```tsx
import { Paper, Stack, Text, Timeline, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { formatMoney, type StaffCase } from '../../lib/case';
import { formatDate } from '../../lib/i18n';
import { buildTimeline } from '../../lib/timeline';

export function CaseTimeline({ data }: { data: StaffCase }) {
  const { t } = useTranslation();
  const a = data.app;
  const steps = buildTimeline(
    {
      status: a.status, createdAt: a.created_at, submittedAt: a.submitted_at, updatedAt: a.updated_at,
      paidAt: data.payment?.created_at ?? null,
      paidAmount: data.payment ? formatMoney(data.payment.amount, data.payment.currency) : null,
    },
    (key, opts) => String(t(key, opts ?? {})),
    (iso) => formatDate(iso, false),
  );
  const active = steps.reduce((acc, s, i) => (s.state === 'upcoming' ? acc : i), 0);
  return (
    <Paper withBorder p="md">
      <Title order={5} mb="sm">{t('case.timeline')}</Title>
      <Timeline active={active} bulletSize={14} lineWidth={2}>
        {steps.map((s) => (
          <Timeline.Item key={s.key} title={t(`timeline.${s.key}`)} color={s.state === 'failed' ? 'gbrRed' : undefined}>
            <Text size="xs" c="dimmed">{s.note}</Text>
          </Timeline.Item>
        ))}
      </Timeline>
      {data.requests.length ? (
        <Stack gap="xs" mt="md">
          <Title order={6}>{t('case.requests')}</Title>
          {data.requests.map((r) => (
            <div key={r.id}>
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{r.message}</Text>
              <Text size="xs" c="dimmed">
                {formatDate(r.created_at, false)}
                {r.due_at ? ` · ${t('case.due', { date: formatDate(r.due_at, false) })}` : ''}
                {r.resolved_at ? ` · ${t('case.resolved')}` : ''}
              </Text>
            </div>
          ))}
        </Stack>
      ) : null}
    </Paper>
  );
}
```

`web/src/components/case/EvidenceTab.tsx`:

```tsx
import { Badge, Table, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { formatBytes, type CaseFile, type EvidenceStatus } from '../../lib/case';

export const EVIDENCE_COLORS: Record<EvidenceStatus, string> = {
  uploaded: 'gray', processing: 'blue', accepted: 'teal', rejected: 'gbrRed', superseded: 'gray',
};

export function EvidenceTab({ appId, files }: { appId: string; files: CaseFile[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  if (!files.length) return <Text c="dimmed" p="md">{t('case.noEvidence')}</Text>;
  return (
    <Table highlightOnHover verticalSpacing="xs">
      <Table.Tbody>
        {files.map((f) => (
          <Table.Tr key={f.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/case/${appId}/evidence/${f.id}`)}>
            <Table.Td><Text size="sm" ff="monospace">{f.evidence_number}</Text></Table.Td>
            <Table.Td>
              <Text size="sm" fw={600}>{f.title || t(`evidenceType.${f.evidence_type}`)}</Text>
              <Text size="xs" c="dimmed">
                {t(`evidenceType.${f.evidence_type}`)}
                {f.currentVersion ? ` · ${f.currentVersion.file_name} · ${formatBytes(f.currentVersion.size_bytes)}` : ''}
              </Text>
            </Table.Td>
            <Table.Td><Badge variant="light" color={EVIDENCE_COLORS[f.status]}>{t(`evidenceStatus.${f.status}`)}</Badge></Table.Td>
            <Table.Td><Text size="xs" c="dimmed">{t('case.versions', { count: f.versionCount })}</Text></Table.Td>
            <Table.Td><Text size="xs" c="dimmed">{t('case.comments', { count: f.commentCount })}</Text></Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
```

`web/src/components/case/ReviewsTab.tsx`:

```tsx
import { Badge, Group, Paper, Stack, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { CaseReview } from '../../lib/case';
import { formatDate } from '../../lib/i18n';

const COLORS = { approve: 'teal', reject: 'gbrRed', committee: 'grape' } as const;

export function ReviewsTab({ reviews }: { reviews: CaseReview[] }) {
  const { t } = useTranslation();
  if (!reviews.length) return <Text c="dimmed" p="md">{t('case.noReviews')}</Text>;
  return (
    <Stack p="md">
      {reviews.map((r) => (
        <Paper key={r.id} withBorder p="sm">
          <Group justify="space-between" mb={4}>
            <Badge variant="light" color={COLORS[r.recommendation]}>{t(`recommendation.${r.recommendation}`)}</Badge>
            <Text size="xs" c="dimmed">{r.expertName ?? t('case.expert')} · {formatDate(r.created_at)}</Text>
          </Group>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{r.assessment}</Text>
        </Paper>
      ))}
    </Stack>
  );
}
```

`web/src/components/case/VotesTab.tsx`:

```tsx
import { Badge, Group, Paper, Stack, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { voteSummary, type CommitteeVote } from '../../lib/case';
import { formatDate } from '../../lib/i18n';

const COLORS = { approve: 'teal', reject: 'gbrRed', abstain: 'gray' } as const;

export function VotesTab({ votes }: { votes: CommitteeVote[] }) {
  const { t } = useTranslation();
  if (!votes.length) return <Text c="dimmed" p="md">{t('case.noVotes')}</Text>;
  return (
    <Stack p="md">
      <Text fw={600}>{t('case.votesSummary', voteSummary(votes))}</Text>
      {votes.map((v) => (
        <Paper key={v.id} withBorder p="sm">
          <Group justify="space-between" mb={v.comment ? 4 : 0}>
            <Badge variant="light" color={COLORS[v.vote]}>{t(`vote.${v.vote}`)}</Badge>
            <Text size="xs" c="dimmed">{v.memberName ?? t('case.member')} · {formatDate(v.created_at)}</Text>
          </Group>
          {v.comment ? <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{v.comment}</Text> : null}
        </Paper>
      ))}
    </Stack>
  );
}
```

`web/src/components/case/MessagesTab.tsx`:

```tsx
import { Button, Group, Paper, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/i18n';
import { loadMessages, markApplicantMessagesRead, sendMessage, senderLabel } from '../../lib/messages';
import { useStaffUser } from '../../lib/staffContext';
import { useLoad } from '../../lib/useLoad';
import { ErrorState, Loading } from '../LoadState';

export function MessagesTab({ appId, applicantId }: { appId: string; applicantId: string }) {
  const { t } = useTranslation();
  const { userId } = useStaffUser();
  const msgs = useLoad(() => loadMessages(appId), [appId]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { void markApplicantMessagesRead(appId, applicantId); }, [appId, applicantId]);

  const send = async () => {
    setBusy(true);
    try {
      await sendMessage(appId, body);
      setBody('');
      msgs.reload();
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  if (msgs.error && !msgs.data) return <ErrorState error={msgs.error} onRetry={msgs.reload} />;
  if (!msgs.data) return <Loading />;
  return (
    <Stack p="md">
      {msgs.data.length === 0 ? <Text c="dimmed">{t('messages.empty')}</Text> : null}
      {msgs.data.map((m) => {
        const who = senderLabel(m.sender_id, userId, applicantId);
        return (
          <Paper key={m.id} withBorder p="sm" bg={who === 'applicant' ? undefined : 'var(--mantine-color-default-hover)'}>
            <Text size="xs" c="dimmed" mb={4}>{t(`messages.${who}`)} · {formatDate(m.created_at)}</Text>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{m.body}</Text>
          </Paper>
        );
      })}
      <Textarea placeholder={t('messages.placeholder')} autosize minRows={2} maxLength={5000}
        value={body} onChange={(e) => setBody(e.currentTarget.value)} />
      <Group justify="flex-end">
        <Button onClick={() => void send()} loading={busy} disabled={!body.trim()}>{t('messages.send')}</Button>
      </Group>
    </Stack>
  );
}
```

`web/src/pages/CasePage.tsx`:

```tsx
import { Grid, Paper, Stack, Tabs } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { CaseDetails } from '../components/case/CaseDetails';
import { CaseHeader } from '../components/case/CaseHeader';
import { CaseTimeline } from '../components/case/CaseTimeline';
import { EvidenceTab } from '../components/case/EvidenceTab';
import { MessagesTab } from '../components/case/MessagesTab';
import { ReviewsTab } from '../components/case/ReviewsTab';
import { VotesTab } from '../components/case/VotesTab';
import { WitnessList } from '../components/case/WitnessList';
import { ErrorState, Loading } from '../components/LoadState';
import { loadCase } from '../lib/case';
import { useLoad } from '../lib/useLoad';

export function CasePage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const c = useLoad(() => loadCase(id), [id]);

  if (c.error && !c.data) return <ErrorState error={c.error} onRetry={c.reload} />;
  if (!c.data) return <Loading />;
  const data = c.data;

  return (
    <Stack gap="md">
      <CaseHeader data={data} />
      <Grid gutter="md">
        <Grid.Col span={{ base: 12, md: 5 }}>
          <Stack gap="md">
            <CaseDetails data={data} />
            <WitnessList witnesses={data.witnesses} />
            <CaseTimeline data={data} />
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 7 }}>
          <Paper withBorder>
            <Tabs defaultValue="evidence">
              <Tabs.List>
                <Tabs.Tab value="evidence">{t('case.tabs.evidence')}</Tabs.Tab>
                <Tabs.Tab value="reviews">{t('case.tabs.reviews')}</Tabs.Tab>
                <Tabs.Tab value="votes">{t('case.tabs.votes')}</Tabs.Tab>
                <Tabs.Tab value="messages">{t('case.tabs.messages')}</Tabs.Tab>
              </Tabs.List>
              <Tabs.Panel value="evidence"><EvidenceTab appId={data.app.id} files={data.files} /></Tabs.Panel>
              <Tabs.Panel value="reviews"><ReviewsTab reviews={data.reviews} /></Tabs.Panel>
              <Tabs.Panel value="votes"><VotesTab votes={data.votes} /></Tabs.Panel>
              <Tabs.Panel value="messages"><MessagesTab appId={data.app.id} applicantId={data.app.applicant_id} /></Tabs.Panel>
            </Tabs>
          </Paper>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
```

In `web/src/router.tsx` add the import `import { CasePage } from './pages/CasePage';` and the child route after `queue`:

```tsx
          { path: 'case/:id', element: <CasePage /> },
```

- [ ] **Step 4: Run tests and build**

Run: `npm run web:test && npm --prefix web run build`
Expected: all pass. (Mantine `Tabs` mounts only the active panel by default in tests? It keeps all panels mounted with `display: none`; the test clicks the Votes tab before asserting, which works either way.)

- [ ] **Step 5: Commit**

```bash
git add web/src
git commit -m "feat(web): case page with details, witnesses, timeline, evidence, reviews, votes and messages

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Case actions — request evidence, expert review, committee vote, assign, approve/reject

**Files:**
- Create: `web/src/lib/actions.ts`
- Create: `web/src/components/actions/useAction.ts`, `web/src/components/actions/ActionModals.tsx`, `web/src/components/actions/ActionBar.tsx`
- Modify: `web/src/pages/CasePage.tsx`
- Test: `web/src/lib/__tests__/actions.test.ts`, `web/src/components/actions/__tests__/ActionBar.test.tsx`

**Interfaces:**
- Consumes: `availableActions` (`@shared/staff/permissions`), `dueAt` (`@shared/staff/format`); `StaffCase`, `hasVoted`, `voteSummary`, `Recommendation`, `Vote` (Task 10); `loadExperts`, `Expert` (Task 8); `sendMessage` (Task 10); `callFunction`, `errorCode`, `errorMessage` (Task 4); `useStaffUser` (Task 7).
- Produces (`lib/actions.ts`): `requestEvidence(appId, message, days: number | null)`, `submitReview(appId, assessment, recommendation)`, `castVote(appId, vote, comment)` (unique violation → `ALREADY_VOTED`), `assignExpert(appId, expertId)`, `decideApprove(appId): Promise<{ record_id: string; certificate_number: string }>`, `decideReject(appId, reason)`, `isStale(e: unknown, extra?: string[]): boolean`.
- Produces (components): `<ActionBar data={StaffCase} onChanged={() => void} />`.

- [ ] **Step 1: Write the failing tests**

`web/src/lib/__tests__/actions.test.ts`:

```ts
import { FunctionError } from '../functions';
import { supabase } from '../supabase';
import { castVote, isStale, requestEvidence, submitReview } from '../actions';

vi.mock('../supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

test('validation happens before any request', async () => {
  await expect(requestEvidence('a1', '  ', 14)).rejects.toThrow('MESSAGE_REQUIRED');
  await expect(submitReview('a1', '', 'approve')).rejects.toThrow('ASSESSMENT_REQUIRED');
  expect(supabase.rpc).not.toHaveBeenCalled();
});

test('a second vote becomes ALREADY_VOTED; comment is trimmed or null', async () => {
  const insert = vi.fn().mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { code: '23505', message: 'dup' } });
  vi.mocked(supabase.from).mockReturnValue({ insert } as never);
  await castVote('a1', 'approve', '  ');
  expect(insert).toHaveBeenCalledWith({ application_id: 'a1', vote: 'approve', comment: null });
  await expect(castVote('a1', 'reject', 'no')).rejects.toThrow('ALREADY_VOTED');
});

test('stale-case errors', () => {
  expect(isStale(new FunctionError(409, 'TRANSITION_NOT_ALLOWED', ''))).toBe(true);
  expect(isStale({ code: 'P0001', message: 'TRANSITION_NOT_ALLOWED' })).toBe(true);
  expect(isStale({ code: '42501', message: 'rls' })).toBe(false);
  expect(isStale({ code: '42501', message: 'rls' }, ['PG_42501'])).toBe(true);
});
```

`web/src/components/actions/__tests__/ActionBar.test.tsx`:

```tsx
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { castVote } from '../../../lib/actions';
import type { StaffCase } from '../../../lib/case';
import i18n from '../../../lib/i18n';
import { StaffContext, type StaffUser } from '../../../lib/staffContext';
import { renderUi } from '../../../test/render';
import { ActionBar } from '../ActionBar';

vi.mock('../../../lib/actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/actions')>()),
  castVote: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../lib/experts', () => ({ loadExperts: vi.fn().mockResolvedValue([]) }));

const data = (status: StaffCase['app']['status'], votes: StaffCase['votes'] = []): StaffCase => ({
  app: { id: 'a1', application_number: 'APP-1', title: 'T', status, assigned_expert_id: 'e1', applicant_id: 'u1' } as StaffCase['app'],
  category: '', applicantName: null, expertName: null, files: [], witnesses: [], requests: [], reviews: [], votes, payment: null,
});
const user = (kind: Partial<StaffUser['kind']>, userId = 'me'): StaffUser =>
  ({ userId, email: 'x@test', kind: { isAdmin: false, isExpert: false, isCommittee: false, ...kind } });
const render = (u: StaffUser, d: StaffCase, onChanged = vi.fn()) =>
  renderUi(<StaffContext.Provider value={u}><ActionBar data={d} onChanged={onChanged} /></StaffContext.Provider>);

beforeEach(() => { void i18n.changeLanguage('en'); vi.clearAllMocks(); });

test('assigned expert: request evidence and review', () => {
  render(user({ isExpert: true }, 'e1'), data('under_review'));
  expect(screen.getByRole('button', { name: i18n.t('actions.requestEvidence') })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: i18n.t('actions.review') })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: i18n.t('actions.approve') })).toBeNull();
});

test('super admin on a committee case: assign, decide and the vote summary', () => {
  render(user({ isAdmin: true }), data('committee_review', [{ id: 'v', member_id: 'c1', vote: 'approve', comment: null, created_at: '', memberName: null }]));
  expect(screen.getByRole('button', { name: i18n.t('actions.assign') })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: i18n.t('actions.approve') })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: i18n.t('actions.reject') })).toBeInTheDocument();
  expect(screen.getByText(i18n.t('case.votesSummary', { approve: 1, reject: 0, abstain: 0 }))).toBeInTheDocument();
});

test('committee member who already voted sees no actions', () => {
  const { container } = render(user({ isCommittee: true }, 'c1'),
    data('committee_review', [{ id: 'v', member_id: 'c1', vote: 'approve', comment: null, created_at: '', memberName: null }]));
  expect(container.querySelector('button')).toBeNull();
});

test('a vote is sent only after the confirmation', async () => {
  const onChanged = vi.fn();
  const u = userEvent.setup();
  render(user({ isCommittee: true }, 'c1'), data('committee_review'), onChanged);
  await u.click(screen.getByRole('button', { name: i18n.t('actions.vote') }));
  await u.click(await screen.findByRole('radio', { name: i18n.t('vote.reject') }));
  await u.click(screen.getByRole('button', { name: i18n.t('actions.submit') }));
  expect(await screen.findByText(i18n.t('actions.voteConfirm', { number: 'APP-1' }))).toBeInTheDocument();
  expect(castVote).not.toHaveBeenCalled();
  await u.click(screen.getByRole('button', { name: i18n.t('app.confirm') }));
  await waitFor(() => expect(castVote).toHaveBeenCalledWith('a1', 'reject', ''));
  expect(onChanged).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test`
Expected: FAIL — `../actions`, `../ActionBar` not found.

- [ ] **Step 3: Implement the actions library**

`web/src/lib/actions.ts`:

```ts
import { dueAt } from '@shared/staff/format';
import type { Recommendation, Vote } from './case';
import { errorCode } from './errors';
import { callFunction } from './functions';
import { sendMessage } from './messages';
import { supabase } from './supabase';

export async function requestEvidence(appId: string, message: string, days: number | null): Promise<void> {
  const text = message.trim();
  if (!text) throw new Error('MESSAGE_REQUIRED');
  const due = dueAt(days);
  const { error } = await supabase.rpc('request_additional_evidence', { p_app: appId, p_message: text, ...(due ? { p_due_at: due } : {}) });
  if (error) throw error;
}

export async function submitReview(appId: string, assessment: string, recommendation: Recommendation): Promise<void> {
  const text = assessment.trim();
  if (!text) throw new Error('ASSESSMENT_REQUIRED');
  const { error } = await supabase.rpc('submit_expert_review', { p_app: appId, p_assessment: text, p_recommendation: recommendation });
  if (error) throw error;
}

/** One vote per member and case (unique constraint); votes are insert-only. */
export async function castVote(appId: string, vote: Vote, comment: string): Promise<void> {
  const { error } = await supabase.from('committee_reviews').insert({ application_id: appId, vote, comment: comment.trim() || null });
  if (error) throw error.code === '23505' ? new Error('ALREADY_VOTED') : error;
}

export async function assignExpert(appId: string, expertId: string): Promise<void> {
  const { error } = await supabase.rpc('assign_expert', { p_app: appId, p_expert: expertId });
  if (error) throw error;
}

export async function decideApprove(appId: string): Promise<{ record_id: string; certificate_number: string }> {
  const out = await callFunction<{ record_id: string; certificate_number: string }>('decide', { body: { application_id: appId, decision: 'approve' } });
  return { record_id: out.record_id, certificate_number: out.certificate_number };
}

/** decide keeps the reason in the audit log only; the applicant reads it as a message. */
export async function decideReject(appId: string, reason: string): Promise<void> {
  const text = reason.trim();
  if (!text) throw new Error('REASON_REQUIRED');
  await callFunction('decide', { body: { application_id: appId, decision: 'reject', reason: text } });
  await sendMessage(appId, text);
}

const STALE = ['TRANSITION_NOT_ALLOWED', 'APPLICATION_NOT_FOUND'];

/** The case moved on (someone else acted first): reload instead of showing an error. */
export function isStale(e: unknown, extra: string[] = []): boolean {
  const code = errorCode(e);
  return STALE.includes(code) || extra.includes(code);
}
```

- [ ] **Step 4: Implement the components**

`web/src/components/actions/useAction.ts`:

```ts
import { notifications } from '@mantine/notifications';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isStale } from '../../lib/actions';
import { errorMessage } from '../../lib/errors';

/** Runs an action once at a time; success and "case changed" both reload the case. Resolves true on success. */
export function useAction(onChanged: () => void) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<string | void>, staleCodes: string[] = []): Promise<boolean> => {
    setBusy(true);
    try {
      const message = await fn();
      notifications.show({ color: 'teal', message: message || t('actions.saved') });
      onChanged();
      return true;
    } catch (e) {
      if (isStale(e, staleCodes)) {
        notifications.show({ color: 'yellow', message: t('actions.stale') });
        onChanged();
      } else {
        notifications.show({ color: 'gbrRed', message: errorMessage(e) });
      }
      return false;
    } finally {
      setBusy(false);
    }
  }, [onChanged, t]);
  return { busy, run };
}
```

`web/src/components/actions/ActionModals.tsx`:

```tsx
import { Button, Group, Modal, NumberInput, SegmentedControl, Select, Stack, Text, Textarea } from '@mantine/core';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { assignExpert, castVote, decideApprove, decideReject, requestEvidence, submitReview } from '../../lib/actions';
import type { Recommendation, StaffCase, Vote } from '../../lib/case';
import { loadExperts, type Expert } from '../../lib/experts';
import { useAction } from './useAction';

interface ModalProps { opened: boolean; onClose: () => void; data: StaffCase; onChanged: () => void }

function Footer({ busy, disabled, label, color, onSubmit, onClose }: {
  busy: boolean; disabled?: boolean; label: string; color?: string; onSubmit: () => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Group justify="flex-end" mt="md">
      <Button variant="default" onClick={onClose} disabled={busy}>{t('app.cancel')}</Button>
      <Button color={color} onClick={onSubmit} loading={busy} disabled={disabled}>{label}</Button>
    </Group>
  );
}

export function RequestEvidenceModal({ opened, onClose, data, onChanged }: ModalProps) {
  const { t } = useTranslation();
  const { busy, run } = useAction(onChanged);
  const [message, setMessage] = useState('');
  const [days, setDays] = useState<number | string>(14);
  const submit = async () => {
    const d = typeof days === 'number' ? days : null;
    if (await run(() => requestEvidence(data.app.id, message, d))) { setMessage(''); onClose(); }
  };
  return (
    <Modal opened={opened} onClose={onClose} title={t('actions.requestEvidence')} size="lg">
      <Stack>
        <Textarea label={t('actions.requestMessage')} autosize minRows={4} maxLength={5000} required
          value={message} onChange={(e) => setMessage(e.currentTarget.value)} />
        <NumberInput label={t('actions.requestDays')} description={t('actions.requestDaysHint')} min={1} max={90}
          allowDecimal={false} value={days} onChange={setDays} w={200} />
      </Stack>
      <Footer busy={busy} disabled={!message.trim()} label={t('actions.submit')} onSubmit={() => void submit()} onClose={onClose} />
    </Modal>
  );
}

export function ReviewModal({ opened, onClose, data, onChanged }: ModalProps) {
  const { t } = useTranslation();
  const { busy, run } = useAction(onChanged);
  const [assessment, setAssessment] = useState('');
  const [rec, setRec] = useState<Recommendation>('approve');
  const submit = async () => {
    if (await run(() => submitReview(data.app.id, assessment, rec))) { setAssessment(''); onClose(); }
  };
  return (
    <Modal opened={opened} onClose={onClose} title={t('actions.review')} size="lg">
      <Stack>
        <Textarea label={t('actions.assessment')} autosize minRows={6} maxLength={20000} required
          value={assessment} onChange={(e) => setAssessment(e.currentTarget.value)} />
        <div>
          <Text size="sm" fw={500} mb={4}>{t('actions.recommendation')}</Text>
          <SegmentedControl value={rec} onChange={(v) => setRec(v as Recommendation)}
            data={(['approve', 'reject', 'committee'] as const).map((v) => ({ value: v, label: t(`recommendation.${v}`) }))} />
        </div>
      </Stack>
      <Footer busy={busy} disabled={!assessment.trim()} label={t('actions.submit')} onSubmit={() => void submit()} onClose={onClose} />
    </Modal>
  );
}

export function VoteModal({ opened, onClose, data, onChanged }: ModalProps) {
  const { t } = useTranslation();
  const { busy, run } = useAction(onChanged);
  const [vote, setVote] = useState<Vote>('approve');
  const [comment, setComment] = useState('');
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { if (!opened) setConfirming(false); }, [opened]);
  // a case that left committee review rejects the insert through RLS: reload instead of an access error
  const submit = async () => { if (await run(() => castVote(data.app.id, vote, comment), ['PG_42501'])) onClose(); };
  return (
    <Modal opened={opened} onClose={onClose} title={t('actions.vote')}>
      {confirming ? (
        <>
          <Text>{t('actions.voteConfirm', { number: data.app.application_number ?? '' })}</Text>
          <Footer busy={busy} label={t('app.confirm')} onSubmit={() => void submit()} onClose={() => setConfirming(false)} />
        </>
      ) : (
        <>
          <Stack>
            <div>
              <Text size="sm" fw={500} mb={4}>{t('actions.yourVote')}</Text>
              <SegmentedControl value={vote} onChange={(v) => setVote(v as Vote)}
                data={(['approve', 'reject', 'abstain'] as const).map((v) => ({ value: v, label: t(`vote.${v}`) }))} />
            </div>
            <Textarea label={t('actions.voteComment')} autosize minRows={3} maxLength={5000}
              value={comment} onChange={(e) => setComment(e.currentTarget.value)} />
          </Stack>
          <Footer busy={false} label={t('actions.submit')} onSubmit={() => setConfirming(true)} onClose={onClose} />
        </>
      )}
    </Modal>
  );
}

export function AssignModal({ opened, onClose, data, onChanged }: ModalProps) {
  const { t } = useTranslation();
  const { busy, run } = useAction(onChanged);
  const [experts, setExperts] = useState<Expert[] | null>(null);
  const [expertId, setExpertId] = useState<string | null>(data.app.assigned_expert_id);
  useEffect(() => {
    if (opened && experts === null) loadExperts().then(setExperts, () => setExperts([]));
  }, [opened, experts]);
  const submit = async () => { if (expertId && (await run(() => assignExpert(data.app.id, expertId)))) onClose(); };
  return (
    <Modal opened={opened} onClose={onClose} title={t('actions.assign')}>
      <Select label={t('actions.expert')} searchable value={expertId} onChange={setExpertId}
        data={(experts ?? []).map((e) => ({ value: e.id, label: t('actions.expertOption', { name: e.name, count: e.openCases }) }))} />
      <Footer busy={busy} disabled={!expertId || expertId === data.app.assigned_expert_id} label={t('actions.submit')}
        onSubmit={() => void submit()} onClose={onClose} />
    </Modal>
  );
}

export function DecideModal({ opened, onClose, data, onChanged, mode }: ModalProps & { mode: 'approve' | 'reject' }) {
  const { t } = useTranslation();
  const { busy, run } = useAction(onChanged);
  const [reason, setReason] = useState('');
  const vars = { number: data.app.application_number ?? '', title: data.app.title ?? '' };
  const submit = async () => {
    const ok = mode === 'approve'
      ? await run(async () => {
          const r = await decideApprove(data.app.id);
          return t('actions.approved', { recordId: r.record_id, certificate: r.certificate_number });
        })
      : await run(() => decideReject(data.app.id, reason));
    if (ok) onClose();
  };
  return (
    <Modal opened={opened} onClose={onClose} title={t(mode === 'approve' ? 'actions.approve' : 'actions.reject')}>
      <Stack>
        <Text>{t(mode === 'approve' ? 'actions.approveConfirm' : 'actions.rejectConfirm', vars)}</Text>
        {mode === 'reject' ? (
          <Textarea label={t('actions.reason')} autosize minRows={4} maxLength={5000} required
            value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
        ) : null}
      </Stack>
      <Footer busy={busy} color={mode === 'approve' ? 'teal' : 'gbrRed'} label={t('app.confirm')}
        disabled={mode === 'reject' && !reason.trim()} onSubmit={() => void submit()} onClose={onClose} />
    </Modal>
  );
}
```

`web/src/components/actions/ActionBar.tsx`:

```tsx
import { Button, Group, Paper, Text } from '@mantine/core';
import { availableActions } from '@shared/staff/permissions';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hasVoted, voteSummary, type StaffCase } from '../../lib/case';
import { useStaffUser } from '../../lib/staffContext';
import { AssignModal, DecideModal, RequestEvidenceModal, ReviewModal, VoteModal } from './ActionModals';

type Dialog = null | 'request' | 'review' | 'vote' | 'assign' | 'approve' | 'reject';

export function ActionBar({ data, onChanged }: { data: StaffCase; onChanged: () => void }) {
  const { t } = useTranslation();
  const { userId, kind } = useStaffUser();
  const [dialog, setDialog] = useState<Dialog>(null);
  const a = availableActions(kind, data.app, userId, hasVoted(data.votes, userId));
  if (!Object.values(a).some(Boolean)) return null;
  const close = () => setDialog(null);
  const props = { data, onChanged, onClose: close };
  const showSummary = a.decide && (data.app.status === 'committee_review' || data.votes.length > 0);

  return (
    <Paper withBorder p="sm">
      <Group justify="space-between">
        <Group gap="xs">
          {a.requestEvidence ? <Button variant="light" onClick={() => setDialog('request')}>{t('actions.requestEvidence')}</Button> : null}
          {a.review ? <Button onClick={() => setDialog('review')}>{t('actions.review')}</Button> : null}
          {a.vote ? <Button onClick={() => setDialog('vote')}>{t('actions.vote')}</Button> : null}
          {a.assign ? <Button variant="default" onClick={() => setDialog('assign')}>{t('actions.assign')}</Button> : null}
        </Group>
        {a.decide ? (
          <Group gap="xs">
            {showSummary ? <Text size="sm" c="dimmed">{t('case.votesSummary', voteSummary(data.votes))}</Text> : null}
            <Button color="teal" onClick={() => setDialog('approve')}>{t('actions.approve')}</Button>
            <Button color="gbrRed" variant="light" onClick={() => setDialog('reject')}>{t('actions.reject')}</Button>
          </Group>
        ) : null}
      </Group>
      <RequestEvidenceModal opened={dialog === 'request'} {...props} />
      <ReviewModal opened={dialog === 'review'} {...props} />
      <VoteModal opened={dialog === 'vote'} {...props} />
      <AssignModal opened={dialog === 'assign'} {...props} />
      <DecideModal opened={dialog === 'approve'} mode="approve" {...props} />
      <DecideModal opened={dialog === 'reject'} mode="reject" {...props} />
    </Paper>
  );
}
```

In `web/src/pages/CasePage.tsx` add `import { ActionBar } from '../components/actions/ActionBar';` and render it right after `<CaseHeader data={data} />`:

```tsx
      <ActionBar data={data} onChanged={c.reload} />
```

- [ ] **Step 5: Run tests and build**

Run: `npm run web:test && npm --prefix web run build`
Expected: all pass, including `CasePage.test.tsx` from Task 11 (its user already voted, so no action bar). If the vote test cannot find `role="radio"`, Mantine's `SegmentedControl` renders radio inputs labelled by the option text — use `screen.getByLabelText(i18n.t('vote.reject'))` instead.

- [ ] **Step 6: Check against the local stack**

With `npm run fn:serve` running (needs `CERT_SIGNING_KEY` in `supabase/functions/.env`) and the dev server: as super admin assign an expert; as that expert request evidence and submit a review "Refer to committee"; as a committee member vote (confirmation appears, second visit shows no Vote button); as super admin approve → notification with Record ID and certificate number, status "Certified". Trigger a stale action: open the same case in two tabs as super admin, approve in one, reject in the other → "The case has changed, data reloaded."

- [ ] **Step 7: Commit**

```bash
git add web/src
git commit -m "feat(web): case actions — evidence requests, reviews, committee votes, assignment and decisions

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 13: Evidence page — viewer, version history, assessment, comments, previous/next

**Files:**
- Create: `web/src/lib/evidence.ts`
- Create: `web/src/components/evidence/EvidenceViewer.tsx`, `web/src/components/evidence/VersionList.tsx`, `web/src/components/evidence/EvidenceComments.tsx`
- Create: `web/src/pages/EvidencePage.tsx`
- Modify: `web/src/router.tsx`
- Test: `web/src/lib/__tests__/evidence.test.ts`, `web/src/components/evidence/__tests__/EvidenceViewer.test.tsx`

**Interfaces:**
- Consumes: `FileVersion`, `EvidenceStatus`, `formatBytes` (Task 10); `EVIDENCE_COLORS` (Task 11); `canAssess`, `CaseRef` (`@shared/staff/permissions`); `viewerKind` (`@shared/staff/format`).
- Produces (`lib/evidence.ts`): `interface EvidenceView { app: CaseRef & { id: string; application_number: string | null }; file: { id; evidence_number; evidence_type; status; title; current_version_id: string | null }; versions: FileVersion[] /* newest first */; siblings: string[] }`, `loadEvidence(fileId): Promise<EvidenceView>`, `neighbours(ids: string[], id: string): { prev: string | null; next: string | null }`, `signedUrl(path: string, seconds?: number): Promise<string>`, `setAssessment(fileId, status: 'accepted' | 'rejected')`, `interface EvidenceComment { id; body; created_at }`, `loadComments(fileId)`, `addComment(fileId, body)` (throws `COMMENT_REQUIRED`).
- Produces: route `/case/:id/evidence/:fileId`.

- [ ] **Step 1: Write the failing tests**

`web/src/lib/__tests__/evidence.test.ts`:

```ts
import { addComment, neighbours } from '../evidence';

vi.mock('../supabase', () => ({ supabase: {} }));

test('neighbours in case order', () => {
  expect(neighbours(['a', 'b', 'c'], 'b')).toEqual({ prev: 'a', next: 'c' });
  expect(neighbours(['a', 'b', 'c'], 'a')).toEqual({ prev: null, next: 'b' });
  expect(neighbours(['a'], 'a')).toEqual({ prev: null, next: null });
  expect(neighbours(['a'], 'zzz')).toEqual({ prev: null, next: null });
});

test('blank comments are refused', async () => {
  await expect(addComment('f1', ' ')).rejects.toThrow('COMMENT_REQUIRED');
});
```

`web/src/components/evidence/__tests__/EvidenceViewer.test.tsx`:

```tsx
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { FileVersion } from '../../../lib/case';
import { signedUrl } from '../../../lib/evidence';
import i18n from '../../../lib/i18n';
import { renderUi } from '../../../test/render';
import { EvidenceViewer } from '../EvidenceViewer';

vi.mock('../../../lib/evidence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/evidence')>()),
  signedUrl: vi.fn(),
}));

const photo: FileVersion = {
  id: 'v1', evidence_file_id: 'f1', version: 1, file_name: 'finish.png', mime_type: 'image/png', size_bytes: 100,
  sha256: 'x', storage_path: 'a1/f1/1', created_at: '2026-10-01T00:00:00Z',
};

test('re-requests an expired URL once, then shows an error', async () => {
  void i18n.changeLanguage('en');
  vi.mocked(signedUrl).mockResolvedValueOnce('https://s/1').mockResolvedValueOnce('https://s/2');
  renderUi(<EvidenceViewer version={photo} />);
  const img = await screen.findByAltText('finish.png');
  expect(img).toHaveAttribute('src', 'https://s/1');
  fireEvent.error(img);
  await waitFor(() => expect(screen.getByAltText('finish.png')).toHaveAttribute('src', 'https://s/2'));
  fireEvent.error(screen.getByAltText('finish.png'));
  expect(await screen.findByText(i18n.t('evidence.loadFailed'))).toBeInTheDocument();
  expect(signedUrl).toHaveBeenCalledTimes(2);
});

test('PDFs open in an iframe, other documents as a download link', async () => {
  vi.mocked(signedUrl).mockResolvedValue('https://s/doc');
  const { unmount } = renderUi(<EvidenceViewer version={{ ...photo, mime_type: 'application/pdf', file_name: 'protocol.pdf' }} />);
  expect(await screen.findByTitle('protocol.pdf')).toHaveAttribute('src', 'https://s/doc');
  unmount();
  renderUi(<EvidenceViewer version={{ ...photo, mime_type: 'application/vnd.ms-excel', file_name: 'log.xls' }} />);
  expect(await screen.findByRole('link', { name: i18n.t('evidence.download') })).toHaveAttribute('href', 'https://s/doc');
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test`
Expected: FAIL — `../evidence`, `../EvidenceViewer` not found.

- [ ] **Step 3: Implement the library**

`web/src/lib/evidence.ts`:

```ts
import type { CaseRef } from '@shared/staff/permissions';
import type { EvidenceStatus, EvidenceType, FileVersion } from './case';
import { supabase } from './supabase';

export interface EvidenceView {
  app: CaseRef & { id: string; application_number: string | null };
  file: { id: string; evidence_number: string; evidence_type: EvidenceType; status: EvidenceStatus; title: string | null; current_version_id: string | null };
  versions: FileVersion[];
  siblings: string[];
}

export async function loadEvidence(fileId: string): Promise<EvidenceView> {
  const { data: f, error } = await supabase.from('evidence_files')
    .select('id, application_id, evidence_number, evidence_type, status, title, current_version_id').eq('id', fileId).maybeSingle();
  if (error) throw error;
  if (!f) throw new Error('EVIDENCE_NOT_FOUND');
  const [app, versions, siblings] = await Promise.all([
    supabase.from('applications').select('id, application_number, status, assigned_expert_id').eq('id', f.application_id).single(),
    supabase.from('evidence_versions')
      .select('id, evidence_file_id, version, file_name, mime_type, size_bytes, sha256, storage_path, created_at')
      .eq('evidence_file_id', fileId).order('version', { ascending: false }),
    supabase.from('evidence_files').select('id').eq('application_id', f.application_id).neq('status', 'superseded').order('created_at'),
  ]);
  for (const r of [app, versions, siblings]) if (r.error) throw r.error;
  const { application_id: _app, ...file } = f;
  return {
    app: app.data!,
    file,
    versions: (versions.data ?? []) as FileVersion[],
    siblings: (siblings.data ?? []).map((s) => s.id),
  };
}

export function neighbours(ids: string[], id: string): { prev: string | null; next: string | null } {
  const i = ids.indexOf(id);
  if (i < 0) return { prev: null, next: null };
  return { prev: i > 0 ? ids[i - 1] : null, next: i < ids.length - 1 ? ids[i + 1] : null };
}

export async function signedUrl(path: string, seconds = 600): Promise<string> {
  const { data, error } = await supabase.storage.from('evidence').createSignedUrl(path, seconds);
  if (error) throw error;
  return data.signedUrl;
}

export async function setAssessment(fileId: string, status: 'accepted' | 'rejected'): Promise<void> {
  const { error } = await supabase.from('evidence_files').update({ status }).eq('id', fileId);
  if (error) throw error;
}

export interface EvidenceComment { id: string; body: string; created_at: string }

export async function loadComments(fileId: string): Promise<EvidenceComment[]> {
  const { data, error } = await supabase.from('evidence_comments').select('id, body, created_at').eq('evidence_file_id', fileId).order('created_at');
  if (error) throw error;
  return data ?? [];
}

export async function addComment(fileId: string, body: string): Promise<void> {
  const text = body.trim();
  if (!text) throw new Error('COMMENT_REQUIRED');
  const { error } = await supabase.from('evidence_comments').insert({ evidence_file_id: fileId, body: text });
  if (error) throw error;
}
```

(If `noUnusedLocals` flags `_app`, replace the destructuring with an explicit object: `file: { id: f.id, evidence_number: f.evidence_number, evidence_type: f.evidence_type, status: f.status, title: f.title, current_version_id: f.current_version_id }`.)

- [ ] **Step 4: Implement the components and page**

`web/src/components/evidence/EvidenceViewer.tsx`:

```tsx
import { Alert, Anchor, Button, Center, Image, Loader, Stack, Text } from '@mantine/core';
import { viewerKind } from '@shared/staff/format';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FileVersion } from '../../lib/case';
import { signedUrl } from '../../lib/evidence';

/** Signed URLs live 10 minutes: a media error re-requests the URL once before giving up. */
export function EvidenceViewer({ version }: { version: FileVersion | null }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retried = useRef(false);
  const path = version?.storage_path ?? null;

  useEffect(() => { retried.current = false; }, [path]);
  useEffect(() => {
    if (!path) return;
    let active = true;
    setUrl(null);
    setFailed(false);
    signedUrl(path).then((u) => { if (active) setUrl(u); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [path, attempt]);

  const onMediaError = () => {
    if (retried.current) { setFailed(true); return; }
    retried.current = true;
    setAttempt((n) => n + 1);
  };

  if (!version) return <Text c="dimmed" p="md">{t('evidence.noFile')}</Text>;
  if (failed) {
    return (
      <Alert color="gbrRed" variant="light">
        <Stack gap="xs" align="flex-start">
          {t('evidence.loadFailed')}
          <Button size="xs" variant="light" color="gbrRed" onClick={() => { retried.current = false; setAttempt((n) => n + 1); }}>{t('app.retry')}</Button>
        </Stack>
      </Alert>
    );
  }
  if (!url) return <Center py="xl"><Loader /></Center>;

  const kind = viewerKind(version.mime_type);
  if (kind === 'image') return <Image src={url} alt={version.file_name} fit="contain" mah="75vh" onError={onMediaError} />;
  if (kind === 'video') {
    return <video key={url} src={url} controls style={{ width: '100%', maxHeight: '75vh' }} onError={onMediaError} />;
  }
  if (version.mime_type === 'application/pdf') {
    return <iframe src={url} title={version.file_name} style={{ width: '100%', height: '75vh', border: 0 }} />;
  }
  return <Anchor href={url} download={version.file_name} p="md" display="block">{t('evidence.download')}</Anchor>;
}
```

`web/src/components/evidence/VersionList.tsx`:

```tsx
import { Badge, Group, Paper, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { formatBytes, type FileVersion } from '../../lib/case';
import { formatDate } from '../../lib/i18n';

interface Props { versions: FileVersion[]; currentId: string | null; selectedId: string | null; onSelect: (id: string) => void }

export function VersionList({ versions, currentId, selectedId, onSelect }: Props) {
  const { t } = useTranslation();
  return (
    <Paper withBorder p="sm">
      <Title order={6} mb="xs">{t('evidence.versions')}</Title>
      <Stack gap={4}>
        {versions.map((v) => (
          <UnstyledButton key={v.id} onClick={() => onSelect(v.id)} p="xs"
            style={{ borderRadius: 8, background: v.id === selectedId ? 'var(--mantine-color-default-hover)' : undefined }}>
            <Group justify="space-between" wrap="nowrap">
              <Text size="sm" fw={600}>{t('evidence.version', { n: v.version })}</Text>
              {v.id === currentId ? <Badge size="xs" variant="light">{t('evidence.current')}</Badge> : null}
            </Group>
            <Text size="xs" c="dimmed">{v.file_name} · {formatBytes(v.size_bytes)} · {formatDate(v.created_at)}</Text>
            <Text size="xs" c="dimmed" ff="monospace" title={v.sha256} truncate>{t('evidence.sha')}: {v.sha256}</Text>
          </UnstyledButton>
        ))}
      </Stack>
    </Paper>
  );
}
```

`web/src/components/evidence/EvidenceComments.tsx`:

```tsx
import { Button, Paper, Stack, Text, Textarea, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../../lib/errors';
import { addComment, loadComments } from '../../lib/evidence';
import { formatDate } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

export function EvidenceComments({ fileId, canComment }: { fileId: string; canComment: boolean }) {
  const { t } = useTranslation();
  const comments = useLoad(() => loadComments(fileId), [fileId]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      await addComment(fileId, body);
      setBody('');
      comments.reload();
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Paper withBorder p="sm">
      <Title order={6} mb="xs">{t('evidence.comments')}</Title>
      <Stack gap="xs">
        {(comments.data ?? []).length === 0 ? <Text size="sm" c="dimmed">{t('evidence.noComments')}</Text> : null}
        {(comments.data ?? []).map((c) => (
          <div key={c.id}>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{c.body}</Text>
            <Text size="xs" c="dimmed">{formatDate(c.created_at)}</Text>
          </div>
        ))}
        {canComment ? (
          <>
            <Textarea placeholder={t('evidence.commentPlaceholder')} autosize minRows={2} maxLength={5000}
              value={body} onChange={(e) => setBody(e.currentTarget.value)} />
            <Button size="xs" onClick={() => void add()} loading={busy} disabled={!body.trim()}>{t('evidence.add')}</Button>
          </>
        ) : null}
      </Stack>
    </Paper>
  );
}
```

`web/src/pages/EvidencePage.tsx`:

```tsx
import { Anchor, Badge, Button, Grid, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { canAssess } from '@shared/staff/permissions';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { EVIDENCE_COLORS } from '../components/case/EvidenceTab';
import { EvidenceComments } from '../components/evidence/EvidenceComments';
import { EvidenceViewer } from '../components/evidence/EvidenceViewer';
import { VersionList } from '../components/evidence/VersionList';
import { ErrorState, Loading } from '../components/LoadState';
import { errorMessage } from '../lib/errors';
import { loadEvidence, neighbours, setAssessment } from '../lib/evidence';
import { useStaffUser } from '../lib/staffContext';
import { useLoad } from '../lib/useLoad';

export function EvidencePage() {
  const { t } = useTranslation();
  const { id = '', fileId = '' } = useParams();
  const navigate = useNavigate();
  const { userId, kind } = useStaffUser();
  const ev = useLoad(() => loadEvidence(fileId), [fileId]);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setVersionId(null), [fileId]);

  if (ev.error && !ev.data) return <ErrorState error={ev.error} onRetry={ev.reload} />;
  if (!ev.data) return <Loading />;
  const { app, file, versions, siblings } = ev.data;
  const version = versions.find((v) => v.id === (versionId ?? file.current_version_id)) ?? versions[0] ?? null;
  const { prev, next } = neighbours(siblings, fileId);
  const assessable = canAssess(kind, app, userId);
  const go = (target: string) => navigate(`/case/${id}/evidence/${target}`);

  const assess = async (status: 'accepted' | 'rejected') => {
    setBusy(true);
    try {
      await setAssessment(file.id, status);
      ev.reload();
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start">
        <Stack gap={4}>
          <Anchor component={Link} to={`/case/${id}`} size="sm">← {app.application_number ?? t('app.back')}</Anchor>
          <Group gap="sm">
            <Text ff="monospace" fw={700}>{file.evidence_number}</Text>
            <Badge variant="outline">{t(`evidenceType.${file.evidence_type}`)}</Badge>
            <Badge variant="light" color={EVIDENCE_COLORS[file.status]}>{t(`evidenceStatus.${file.status}`)}</Badge>
          </Group>
          {file.title ? <Title order={3}>{file.title}</Title> : null}
        </Stack>
        <Group gap="xs">
          <Button variant="default" disabled={!prev} onClick={() => prev && go(prev)}>{t('evidence.prev')}</Button>
          <Button variant="default" disabled={!next} onClick={() => next && go(next)}>{t('evidence.next')}</Button>
        </Group>
      </Group>
      <Grid gutter="md">
        <Grid.Col span={{ base: 12, md: 8 }}>
          <Paper withBorder p="sm"><EvidenceViewer version={version} /></Paper>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 4 }}>
          <Stack gap="md">
            {assessable ? (
              <Paper withBorder p="sm">
                <Text size="sm" fw={600} mb="xs">{t('evidence.status')}</Text>
                <Group grow>
                  <Button color="teal" variant={file.status === 'accepted' ? 'filled' : 'light'} loading={busy}
                    onClick={() => void assess('accepted')}>{t('evidence.accept')}</Button>
                  <Button color="gbrRed" variant={file.status === 'rejected' ? 'filled' : 'light'} loading={busy}
                    onClick={() => void assess('rejected')}>{t('evidence.reject')}</Button>
                </Group>
              </Paper>
            ) : null}
            <VersionList versions={versions} currentId={file.current_version_id} selectedId={version?.id ?? null} onSelect={setVersionId} />
            <EvidenceComments fileId={file.id} canComment={assessable} />
          </Stack>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
```

In `web/src/router.tsx` add `import { EvidencePage } from './pages/EvidencePage';` and the child route after `case/:id`:

```tsx
          { path: 'case/:id/evidence/:fileId', element: <EvidencePage /> },
```

- [ ] **Step 5: Run tests and build**

Run: `npm run web:test && npm --prefix web run build`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add web/src
git commit -m "feat(web): evidence viewer with version history, assessment and comments

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: Notifications bell

**Files:**
- Create: `web/src/lib/notifications.ts`, `web/src/components/NotificationsBell.tsx`
- Modify: `web/src/components/AppLayout.tsx`
- Test: `web/src/lib/__tests__/notifications.test.ts`, `web/src/components/__tests__/NotificationsBell.test.tsx`

**Interfaces:**
- Consumes: notification rows (Task 2 types plus existing `status_changed`, `message_received`); `useStaffUser` (Task 7).
- Produces: `interface StaffNotification { id; type; payload: Record<string, unknown>; created_at; read_at: string | null }`, `loadNotifications(): Promise<StaffNotification[]>` (latest 30), `unreadCount(userId): Promise<number>`, `markRead(id): Promise<void>`, `notificationLink(n): string | null`, `notificationText(n): string`; `<NotificationsBell />`.

- [ ] **Step 1: Write the failing tests**

`web/src/lib/__tests__/notifications.test.ts`:

```ts
import i18n from '../i18n';
import { notificationLink, notificationText } from '../notifications';

vi.mock('../supabase', () => ({ supabase: {} }));
beforeAll(() => i18n.changeLanguage('en'));

const n = (type: string, payload: Record<string, unknown>) => ({ id: '1', type, payload, created_at: '2026-10-08T10:00:00Z', read_at: null });

test('links open the case in the portal', () => {
  expect(notificationLink(n('case_assigned', { application_id: 'a1' }))).toBe('/case/a1');
  expect(notificationLink(n('case_assigned', {}))).toBeNull();
});

test('texts per type', () => {
  expect(notificationText(n('case_assigned', { application_number: 'APP-1' }))).toBe(i18n.t('notifications.case_assigned', { number: 'APP-1' }));
  expect(notificationText(n('committee_review', { application_number: 'APP-1' }))).toBe(i18n.t('notifications.committee_review', { number: 'APP-1' }));
  expect(notificationText(n('status_changed', { to: 'approved' }))).toBe(i18n.t('notifications.status_changed', { status: i18n.t('status.approved') }));
  expect(notificationText(n('message_received', {}))).toBe(i18n.t('notifications.message_received'));
  expect(notificationText(n('something_new', {}))).toBe(i18n.t('notifications.generic'));
});
```

`web/src/components/__tests__/NotificationsBell.test.tsx`:

```tsx
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../lib/i18n';
import { loadNotifications, markRead, unreadCount } from '../../lib/notifications';
import { StaffContext } from '../../lib/staffContext';
import { renderUi } from '../../test/render';
import { NotificationsBell } from '../NotificationsBell';

vi.mock('../../lib/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/notifications')>()),
  loadNotifications: vi.fn(), unreadCount: vi.fn(), markRead: vi.fn(),
}));

test('shows the unread count, lists notifications and marks one read on click', async () => {
  void i18n.changeLanguage('en');
  vi.mocked(unreadCount).mockResolvedValue(2);
  vi.mocked(markRead).mockResolvedValue();
  vi.mocked(loadNotifications).mockResolvedValue([
    { id: 'n1', type: 'case_assigned', payload: { application_id: 'a1', application_number: 'APP-1' }, created_at: '2026-10-08T10:00:00Z', read_at: null },
  ]);
  const user = userEvent.setup();
  renderUi(
    <StaffContext.Provider value={{ userId: 'e1', email: 'e@test', kind: { isAdmin: false, isExpert: true, isCommittee: false } }}>
      <NotificationsBell />
    </StaffContext.Provider>,
  );
  expect(await screen.findByText('2')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: i18n.t('notifications.title') }));
  await user.click(await screen.findByText(i18n.t('notifications.case_assigned', { number: 'APP-1' })));
  await waitFor(() => expect(markRead).toHaveBeenCalledWith('n1'));
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`web/src/lib/notifications.ts`:

```ts
import i18n from './i18n';
import { supabase } from './supabase';

export interface StaffNotification { id: string; type: string; payload: Record<string, unknown>; created_at: string; read_at: string | null }

export async function loadNotifications(): Promise<StaffNotification[]> {
  const { data, error } = await supabase.from('notifications').select('id, type, payload, created_at, read_at')
    .order('created_at', { ascending: false }).limit(30);
  if (error) throw error;
  return (data ?? []) as StaffNotification[];
}

export async function unreadCount(userId: string): Promise<number> {
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).is('read_at', null);
  if (error) throw error;
  return count ?? 0;
}

export async function markRead(id: string): Promise<void> {
  const { error } = await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id).is('read_at', null);
  if (error) throw error;
}

export function notificationLink(n: StaffNotification): string | null {
  const id = n.payload.application_id;
  return typeof id === 'string' ? `/case/${id}` : null;
}

export function notificationText(n: StaffNotification): string {
  const t = i18n.t.bind(i18n);
  const number = String(n.payload.application_number ?? '');
  if (n.type === 'case_assigned') return t('notifications.case_assigned', { number });
  if (n.type === 'committee_review') return t('notifications.committee_review', { number });
  if (n.type === 'status_changed') return t('notifications.status_changed', { status: t(`status.${String(n.payload.to)}`) });
  if (n.type === 'message_received') return t('notifications.message_received');
  return t('notifications.generic');
}
```

`web/src/components/NotificationsBell.tsx`:

```tsx
import { ActionIcon, Indicator, Popover, ScrollArea, Text, UnstyledButton } from '@mantine/core';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { formatDate } from '../lib/i18n';
import {
  loadNotifications, markRead, notificationLink, notificationText, unreadCount, type StaffNotification,
} from '../lib/notifications';
import { useStaffUser } from '../lib/staffContext';
import { Loading } from './LoadState';

const POLL_MS = 60_000;

export function NotificationsBell() {
  const { t } = useTranslation();
  const { userId } = useStaffUser();
  const navigate = useNavigate();
  const [opened, setOpened] = useState(false);
  const [count, setCount] = useState(0);
  const [items, setItems] = useState<StaffNotification[] | null>(null);

  const refresh = useCallback(() => { unreadCount(userId).then(setCount, () => {}); }, [userId]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, POLL_MS);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);

  useEffect(() => {
    if (!opened) { setItems(null); return; }
    loadNotifications().then(setItems, () => setItems([]));
  }, [opened]);

  const open = async (n: StaffNotification) => {
    setOpened(false);
    if (!n.read_at) {
      await markRead(n.id).catch(() => {});
      refresh();
    }
    const link = notificationLink(n);
    if (link) navigate(link);
  };

  return (
    <Popover opened={opened} onChange={setOpened} width={360} position="bottom-end" shadow="md">
      <Popover.Target>
        <Indicator label={count} size={16} disabled={!count} color="gbrRed.8" offset={4}>
          <ActionIcon variant="default" size="lg" aria-label={t('notifications.title')} onClick={() => setOpened((o) => !o)}>
            🔔
          </ActionIcon>
        </Indicator>
      </Popover.Target>
      <Popover.Dropdown p={0}>
        <ScrollArea.Autosize mah={420}>
          {items === null ? <Loading />
            : items.length === 0 ? <Text p="md" size="sm" c="dimmed">{t('notifications.empty')}</Text>
            : items.map((n) => (
              <UnstyledButton key={n.id} onClick={() => void open(n)} p="sm" w="100%"
                style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
                <Text size="sm" fw={n.read_at ? 400 : 700}>{notificationText(n)}</Text>
                <Text size="xs" c="dimmed">{formatDate(n.created_at)}</Text>
              </UnstyledButton>
            ))}
        </ScrollArea.Autosize>
      </Popover.Dropdown>
    </Popover>
  );
}
```

In `web/src/components/AppLayout.tsx` add `import { NotificationsBell } from './NotificationsBell';` and render `<NotificationsBell />` as the first child of the right-hand `<Group gap="sm" wrap="nowrap">`, before `<LanguageSwitch />`.

- [ ] **Step 4: Run tests and build**

Run: `npm run web:test && npm --prefix web run build`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add web/src
git commit -m "feat(web): notifications bell with unread count and case links

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Demo staff and cases, documentation, handoff, end-to-end check

**Files:**
- Create: `scripts/lib/totp.ts`, `scripts/lib/totp.test.ts`, `scripts/lib/local.ts`, `scripts/demo-staff.ts`, `scripts/totp.ts`
- Create: `web/README.md`, `docs/superpowers/notes/2026-10-08-expert-portal-handoff.md`
- Modify: root `package.json`, `.gitignore`, `README.md`, `mobile/README.md`

**Interfaces:**
- Consumes: every earlier task.
- Produces: `npm run demo:staff` (idempotent: 4 staff users with roles and enrolled TOTP, 1 demo applicant, 3 demo cases with files); `npm run demo:totp -- <email>` prints the current code; `npm run scripts:test`.

- [ ] **Step 1: Write the failing TOTP test**

`scripts/lib/totp.test.ts`:

```ts
import { assertEquals } from "@std/assert";
import { totp } from "./totp.ts";

// RFC 6238 appendix B, SHA-1, T = 59 s → 94287082; the last 6 digits are the 6-digit code
Deno.test("totp matches the RFC 6238 test vector", async () => {
  assertEquals(await totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000), "287082");
});

Deno.test("totp ignores spaces and lower case in the key", async () => {
  assertEquals(await totp("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", 59_000), "287082");
});
```

Add to the root `package.json` `scripts`:

```json
    "scripts:test": "deno test --allow-all --config supabase/functions/deno.json scripts/",
    "demo:staff": "deno run --allow-all --config supabase/functions/deno.json scripts/demo-staff.ts",
    "demo:totp": "deno run --allow-read --config supabase/functions/deno.json scripts/totp.ts"
```

Run: `npm run scripts:test`
Expected: FAIL — `./totp.ts` not found.

- [ ] **Step 2: Implement TOTP and the local-env helper**

`scripts/lib/totp.ts`:

```ts
import { decodeBase32 } from "@std/encoding/base32";

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) — what authenticator apps and Supabase Auth use. */
export async function totp(secret: string, now = Date.now()): Promise<string> {
  const clean = secret.replace(/\s/g, "").toUpperCase();
  const padded = clean.padEnd(Math.ceil(clean.length / 8) * 8, "=");
  const key = await crypto.subtle.importKey("raw", decodeBase32(padded), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new ArrayBuffer(8);
  new DataView(msg).setBigUint64(0, BigInt(Math.floor(now / 1000 / 30)));
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[h.length - 1] & 15;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}
```

`scripts/lib/local.ts`:

```ts
/** API URL and keys of the running local Supabase (`supabase status`). Local development only. */
export async function localSupabase(): Promise<{ url: string; anonKey: string; serviceKey: string }> {
  const out = await new Deno.Command("supabase", { args: ["status", "-o", "env"], stdout: "piped", stderr: "null" }).output();
  const env: Record<string, string> = {};
  for (const line of new TextDecoder().decode(out.stdout).split("\n")) {
    const i = line.indexOf("=");
    if (i > 0) env[line.slice(0, i)] = line.slice(i + 1).replace(/^"|"$/g, "");
  }
  if (!env.API_URL || !env.ANON_KEY || !env.SERVICE_ROLE_KEY) throw new Error("Local Supabase is not running: run `supabase start`");
  return { url: env.API_URL, anonKey: env.ANON_KEY, serviceKey: env.SERVICE_ROLE_KEY };
}
```

Run: `npm run scripts:test`
Expected: 2 tests pass.

- [ ] **Step 3: Demo script**

`scripts/demo-staff.ts`:

```ts
// DEMO ONLY, local stack. Idempotent: creates demo staff (password + enrolled TOTP), a demo applicant and
// three demo cases with evidence files. TOTP secrets go to supabase/demo/.staff-totp.json (git-ignored).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { localSupabase } from "./lib/local.ts";
import { totp } from "./lib/totp.ts";

const PASSWORD = "gbr-demo-staff";
const SECRETS = new URL("../supabase/demo/.staff-totp.json", import.meta.url);
const STAFF = [
  { email: "expert@demo.gbr.test", name: "Demo Expert", roles: ["expert"] },
  { email: "committee1@demo.gbr.test", name: "Committee Member One", roles: ["committee"] },
  { email: "committee2@demo.gbr.test", name: "Committee Member Two", roles: ["committee"] },
  { email: "admin@demo.gbr.test", name: "Demo Super Admin", roles: ["super_admin"] },
] as const;
const APPLICANT = { email: "applicant@demo.gbr.test", name: "Demo Applicant" };
const CATEGORY = "20000000-0000-0000-0000-000000000001"; // seed: sport

const env = await localSupabase();
const svc = createClient(env.url, env.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function ensureUser(email: string, name: string): Promise<string> {
  const { data, error } = await svc.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw error;
  const found = data.users.find((u) => u.email === email);
  if (found) return found.id;
  const created = await svc.auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: name, locale: "ru" },
  });
  if (created.error) throw created.error;
  return created.data.user.id;
}

async function readSecrets(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await Deno.readTextFile(SECRETS));
  } catch {
    return {};
  }
}

async function ensureTotp(userId: string, email: string, secrets: Record<string, string>): Promise<void> {
  const user = createClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const signIn = await user.auth.signInWithPassword({ email, password: PASSWORD });
  if (signIn.error) throw signIn.error;
  const factors = await user.auth.mfa.listFactors();
  if (factors.error) throw factors.error;
  const verified = factors.data.all.find((f) => f.factor_type === "totp" && f.status === "verified");
  if (verified && secrets[email]) return;
  // a factor whose secret we no longer know is useless for the demo: replace it
  for (const f of factors.data.all) {
    const del = await svc.auth.admin.mfa.deleteFactor({ id: f.id, userId });
    if (del.error) throw del.error;
  }
  const enrolled = await user.auth.mfa.enroll({ factorType: "totp", friendlyName: `GBR demo ${Date.now()}` });
  if (enrolled.error) throw enrolled.error;
  const code = await totp(enrolled.data.totp.secret);
  const ok = await user.auth.mfa.challengeAndVerify({ factorId: enrolled.data.id, code });
  if (ok.error) throw ok.error;
  secrets[email] = enrolled.data.totp.secret;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 1×1 PNGs (navy and red) and a one-page PDF — enough to exercise the viewer and version history
const PNG_NAVY = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mPg9pb7DwADUgGaBmuhAgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const PNG_RED = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mPYIcDwHwAEbQIBCQnw5QAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const PDF = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
  "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n" +
  "4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 40 70 Td (GBR demo protocol) Tj ET\nendstream endobj\n" +
  "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

async function addFile(appId: string, fileId: string, applicantId: string, type: string, title: string,
  versions: { name: string; mime: string; bytes: Uint8Array }[]) {
  const { data: existing } = await svc.from("evidence_files").select("id").eq("id", fileId).maybeSingle();
  if (existing) return;
  const f = await svc.from("evidence_files").insert({ id: fileId, application_id: appId, evidence_type: type, title, created_by: applicantId });
  if (f.error) throw f.error;
  let current = "";
  for (const [i, v] of versions.entries()) {
    const path = `${appId}/${fileId}/${i + 1}`;
    const up = await svc.storage.from("evidence").upload(path, v.bytes, { contentType: v.mime, upsert: true });
    if (up.error) throw up.error;
    const ver = await svc.from("evidence_versions").insert({
      evidence_file_id: fileId, version: i + 1, storage_path: path, file_name: v.name, mime_type: v.mime,
      size_bytes: v.bytes.byteLength, sha256: await sha256Hex(v.bytes), uploaded_by: applicantId,
    }).select("id").single();
    if (ver.error) throw ver.error;
    current = ver.data.id;
  }
  const upd = await svc.from("evidence_files").update({ current_version_id: current }).eq("id", fileId);
  if (upd.error) throw upd.error;
}

async function addCase(c: {
  id: string; number: string; title: string; status: string; expertId: string | null; applicantId: string; daysAgo: number;
}) {
  const { data: existing } = await svc.from("applications").select("id").eq("id", c.id).maybeSingle();
  if (existing) return;
  const ins = await svc.from("applications").insert({
    id: c.id, application_number: c.number, applicant_id: c.applicantId, category_id: CATEGORY, status: c.status,
    title: c.title, description: "Demo case for the Expert Portal.", measurement_value: 100, measurement_unit: "reps",
    record_date: "2026-09-01", city: "Almaty", country_code: "KZ", venue: "Central Stadium", holder_name: APPLICANT.name,
    assigned_expert_id: c.expertId, submitted_at: new Date(Date.now() - c.daysAgo * 86400000).toISOString(),
  });
  if (ins.error) throw ins.error;
}

async function main(client: SupabaseClient) {
  const secrets = await readSecrets();
  const ids: Record<string, string> = {};
  for (const s of STAFF) {
    const id = await ensureUser(s.email, s.name);
    ids[s.email] = id;
    const roles = await client.from("staff_roles").upsert(s.roles.map((role) => ({ user_id: id, role })), { onConflict: "user_id,role", ignoreDuplicates: true });
    if (roles.error) throw roles.error;
    await ensureTotp(id, s.email, secrets);
  }
  await Deno.writeTextFile(SECRETS, JSON.stringify(secrets, null, 2) + "\n");

  const applicantId = await ensureUser(APPLICANT.email, APPLICANT.name);
  const expertId = ids["expert@demo.gbr.test"];
  await addCase({ id: "33000000-0000-4000-8000-000000000001", number: "APP-2026-900001", title: "Most push-ups in one hour (demo)", status: "under_review", expertId: null, applicantId, daysAgo: 6 });
  await addCase({ id: "33000000-0000-4000-8000-000000000002", number: "APP-2026-900002", title: "Longest plank (demo)", status: "under_review", expertId, applicantId, daysAgo: 4 });
  await addCase({ id: "33000000-0000-4000-8000-000000000003", number: "APP-2026-900003", title: "Largest pilaf (demo)", status: "committee_review", expertId, applicantId, daysAgo: 12 });
  for (const n of [1, 2, 3]) {
    const appId = `33000000-0000-4000-8000-00000000000${n}`;
    await addFile(appId, `34000000-0000-4000-8000-00000000000${n}`, applicantId, "photo", "Finish line photo", [
      { name: "finish-v1.png", mime: "image/png", bytes: PNG_NAVY },
      { name: "finish-v2.png", mime: "image/png", bytes: PNG_RED },
    ]);
    await addFile(appId, `35000000-0000-4000-8000-00000000000${n}`, applicantId, "protocol", "Judges' protocol", [
      { name: "protocol.pdf", mime: "application/pdf", bytes: PDF },
    ]);
  }
  const { data: review } = await client.from("expert_reviews").select("id").eq("application_id", "33000000-0000-4000-8000-000000000003").maybeSingle();
  if (!review) {
    const r = await client.from("expert_reviews").insert({
      application_id: "33000000-0000-4000-8000-000000000003", expert_id: expertId,
      assessment: "Evidence is consistent; the result needs a committee view.", recommendation: "committee",
    });
    if (r.error) throw r.error;
  }

  console.log(`Demo staff (password: ${PASSWORD}) — current code: npm run demo:totp -- <email>`);
  for (const s of STAFF) console.log(`  ${s.email.padEnd(28)} ${s.roles.join(", ")}`);
  console.log(`Demo cases: APP-2026-900001 (unassigned), 900002 (Demo Expert), 900003 (committee review)`);
}

await main(svc);
```

`scripts/totp.ts`:

```ts
// Prints the current TOTP code of a demo staff user (or of a raw base32 key). Local demo only.
import { totp } from "./lib/totp.ts";

const arg = Deno.args[0];
if (!arg) {
  console.error("usage: npm run demo:totp -- <email | base32 key>");
  Deno.exit(1);
}
let secret = arg;
if (arg.includes("@")) {
  const secrets = JSON.parse(await Deno.readTextFile(new URL("../supabase/demo/.staff-totp.json", import.meta.url)));
  secret = secrets[arg];
  if (!secret) {
    console.error(`No demo secret for ${arg}: run npm run demo:staff first`);
    Deno.exit(1);
  }
}
console.log(await totp(secret));
```

Add to `.gitignore`:

```
supabase/demo/.staff-totp.json
web/dist/
```

- [ ] **Step 4: Run the demo script against the local stack**

Run: `npm run db:reset && npm run demo:staff && npm run demo:staff && npm run demo:totp -- admin@demo.gbr.test`
Expected: both runs succeed (the second changes nothing), the table of staff is printed, the last command prints 6 digits.

If an insert into `evidence_versions` or `applications` is rejected by a trigger, read the trigger in `supabase/migrations/20261004000600_evidence.sql` / `20261004000400_applications.sql` and satisfy it in the script (the service role bypasses RLS, not triggers). If `storage.upload` rejects a MIME type, check `allowed_mime_types` of the `evidence` bucket in `20261004000600_evidence.sql`.

- [ ] **Step 5: Documentation**

`web/README.md`:

````markdown
# GBR Expert Portal (web)

Desktop web app for GBR staff: experts, committee members and super admins work on submitted applications. Static Vite + React SPA on top of the Supabase backend (RLS, RPCs, Edge Functions). Spec: `docs/superpowers/specs/2026-10-08-gbr-expert-portal-design.md`.

## Run locally

```bash
supabase start && npm run db:reset
npm run fn:serve          # in another terminal: decide, certificate-url
npm run demo:staff        # demo staff with TOTP + three demo cases
npm run web:env           # writes web/.env.local from `supabase status`
npm run web:dev           # http://localhost:5173
```

Sign in as `admin@demo.gbr.test`, `expert@demo.gbr.test`, `committee1@demo.gbr.test` or `committee2@demo.gbr.test` (password `gbr-demo-staff`); the code: `npm run demo:totp -- <email>`.

## Who sees what

| Role | Queue tabs | Case actions |
|---|---|---|
| Expert | Mine · Waiting for applicant · Finished (assigned cases only) | assess and comment evidence, request evidence, expert review |
| Committee | Awaiting my vote · I voted (cases in committee review) | one final vote: approve / reject / abstain with a comment |
| Super admin | Unassigned · Awaiting decision · In review · Waiting for applicant · Finished | assign expert, assess evidence, request evidence, approve / reject (`decide`) |

Committee votes are advisory: only the super admin decides. Every staff action needs an aal2 session (TOTP). Staff accounts are granted as in `mobile/README.md` → Staff mode; committee members only use the portal.

## Tests

```bash
npm run web:test                    # Vitest: web/src and shared/staff
npm --prefix web run typecheck
npm --prefix web run build          # static files in web/dist
```

## Production

- Build with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` of the project (see `.env.example`). Never the service-role key.
- Host `web/dist/` on any static host with an SPA fallback: every unknown path serves `index.html` (React Router).
- Supabase Auth → URL configuration: add the portal origin to Redirect URLs.
- Edge Function secret `PORTAL_URL=<portal origin>` so assignment and committee e-mails link to `/case/<id>`.
- Send `X-Frame-Options: DENY` (or `frame-ancestors 'none'`) and `Referrer-Policy: no-referrer` from the host.
````

In the root `README.md`, after the "Mobile app" bullet at the top add:

```markdown
- Web Expert Portal: see `web/README.md`.
```

and add `PORTAL_URL` to the Production step 1 list of secrets: `(live Stripe keys, Resend key, signing key, APP_LINK_BASE, PORTAL_URL)`.

In `mobile/README.md` → "Staff mode", append:

```markdown
Committee members (`committee` role) work in the web Expert Portal (`web/README.md`), not in the app. Experts get an in-app and e-mail notification when a case is assigned to them; tapping it opens the staff case.
```

`docs/superpowers/notes/2026-10-08-expert-portal-handoff.md`:

```markdown
# Expert Portal (2a) — handoff notes for 2b (Control Center) and later work

Built: `web/` (Vite + React + Mantine), `shared/staff/` (pure rules shared with `mobile/`), migrations `20261008000500_staff_queue.sql` (server-side queue: `staff_bucket`, `staff_buckets_for`, `staff_queue`, `staff_queue_counts`) and `20261008000600_staff_notifications.sql` (`case_assigned`, `committee_review`), `notify` templates with `PORTAL_URL` links, demo staff/cases (`npm run demo:staff`).

## Known gaps

- Mobile staff mode still uses its own client-side `bucketOf` and the 200-case limit; it could switch to `staff_queue`.
- Committee members lose sight of a case once it leaves `committee_review` (RLS `can_review_application`).
- Notifications are polled every 60 s; no Realtime subscription.
- Country officer and finance roles, appeals, reports, Control Center (categories, fees, evidence matrix, rules, staff and roles) — 2b.
- No Playwright E2E; the end-to-end check is manual (plan Task 15).
- Hosting not chosen; `web/README.md` lists what the host must do.
- Carried over from 3c: MFA recovery codes, orphaned draft files, measurement method field, pre-check failure path.
```

- [ ] **Step 6: Full verification**

Run every suite:

```bash
npm run db:reset && npm run db:test && npm run db:lint
npm run db:reset && npm run fn:test && npm run fn:check
npm run scripts:test
npm run web:test && npm --prefix web run build
cd mobile && npm test && npx tsc --noEmit && cd ..
```

Expected: everything green.

End-to-end in the browser pane (`npm run db:reset && npm run db:secrets && npm run demo:staff`, `npm run fn:serve`, `npm run web:dev`):
1. `admin@…` → queue shows Unassigned 1, Awaiting decision 1, In review 1; assign `Demo Expert` to APP-2026-900001.
2. `expert@…` → bell shows "Case APP-2026-900001 is assigned to you"; open it, open the photo, switch between versions 1 and 2 in the history, accept it; open the PDF (inline viewer); request evidence with a 1-day deadline; check the "Due" column in "Waiting for applicant".
3. `committee1@…` and `committee2@…` → APP-2026-900003 in "Awaiting my vote"; vote approve and abstain; the case moves to "I voted".
4. `admin@…` → APP-2026-900003 shows "1 approve · 0 reject · 1 abstain"; approve → Record ID and certificate number; status Certified.
5. Switch to RU and to the dark theme on the queue and the case page; nothing is untranslated or unreadable.
Take a screenshot of the case page with the vote summary as proof.

- [ ] **Step 7: Commit**

```bash
git add scripts package.json .gitignore README.md mobile/README.md web/README.md docs/superpowers/notes/2026-10-08-expert-portal-handoff.md
git commit -m "docs: Expert Portal README, demo staff and cases, handoff notes

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
