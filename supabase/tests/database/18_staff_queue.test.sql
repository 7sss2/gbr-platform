begin;
create extension if not exists pgtap with schema extensions;
select plan(33);
alter table public.staff_roles drop constraint staff_roles_admin_only; -- old-flow test: needs the retired staff roles (rolled back with the test)

create or replace function pg_temp.consent(uid uuid) returns void
language sql as $$
  insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
  values ('user', uid, 'pd_processing', public.current_policy_version(), now());
$$;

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
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000f',
  '00000000-0000-0000-0000-00000000000c',
  '00000000-0000-0000-0000-00000000000d',
  '00000000-0000-0000-0000-000000000005'
]::uuid[]) u;
-- sign-up no longer copies full_name (the name is entered after consent): set it as a fixture
update public.profiles p set full_name = u.raw_user_meta_data ->> 'full_name'
from auth.users u where u.id = p.id and u.raw_user_meta_data ? 'full_name';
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
