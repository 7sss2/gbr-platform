begin;
create extension if not exists pgtap with schema extensions;
select plan(28);
alter table public.staff_roles drop constraint staff_roles_admin_only; -- old-flow test: needs the retired staff roles (rolled back with the test)

create or replace function pg_temp.consent(uid uuid) returns void
language sql as $$
  insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
  values ('user', uid, 'pd_processing', public.current_policy_version(), now());
$$;

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'f@test.local'),
  ('00000000-0000-0000-0000-00000000000c', 'c@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000b',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000f',
  '00000000-0000-0000-0000-00000000000c'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-00000000000f', 'expert'),
  ('00000000-0000-0000-0000-00000000000c', 'committee');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, assigned_expert_id)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ', 'under_review',
        '00000000-0000-0000-0000-00000000000e');

-- expert requests more evidence
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select lives_ok($$ select public.request_additional_evidence('30000000-0000-0000-0000-000000000001',
  'Please upload the uncut video', now() + interval '14 days') $$, 'expert requests evidence');
reset role;
select is((select status::text from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  'additional_evidence', 'case waits for evidence');
select is((select count(*)::int from public.evidence_requests where resolved_at is null), 1, 'open request exists');
select is((select count(*)::int from public.notifications
           where user_id = '00000000-0000-0000-0000-00000000000a' and type = 'status_changed'
             and payload ->> 'to' = 'additional_evidence'), 1, 'applicant notified');

-- messaging
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ insert into public.messages (application_id, body)
  values ('30000000-0000-0000-0000-000000000001', 'Uploading now') $$, 'applicant writes message');
select throws_ok($$ insert into public.notifications (user_id, type) values (auth.uid(), 'fake') $$,
  '42501', null, 'clients cannot create notifications');
select lives_ok($$ update public.notifications set read_at = now() where user_id = auth.uid() $$,
  'applicant marks notifications read');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.messages), 1, 'assigned expert reads messages');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select count(*)::int from public.messages), 0, 'outsider reads nothing');
reset role;

-- applicant returns the case; request resolved
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'under_review') $$,
  'applicant returns case after uploading');
reset role;
select is((select count(*)::int from public.evidence_requests where resolved_at is null), 0, 'request resolved');

-- unassigned expert cannot review; assigned expert refers to committee
select pg_temp.login('00000000-0000-0000-0000-00000000000f', 'aal2');
set local role authenticated;
select throws_ok($$ select public.submit_expert_review('30000000-0000-0000-0000-000000000001', 'x', 'approve') $$,
  'P0001', 'FORBIDDEN', 'unassigned expert cannot review');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select lives_ok($$ select public.submit_expert_review('30000000-0000-0000-0000-000000000001',
  'Evidence consistent; result exceeds previous best.', 'committee') $$, 'expert refers to committee');
reset role;
select throws_ok($$ update public.expert_reviews set recommendation = 'reject' $$,
  'P0001', 'IMMUTABLE_ROW', 'expert reviews are immutable');
select throws_ok($$ truncate public.expert_reviews $$,
  'P0001', 'IMMUTABLE_ROW', 'expert reviews cannot be truncated');

-- committee votes once
select pg_temp.login('00000000-0000-0000-0000-00000000000c', 'aal2');
set local role authenticated;
select lives_ok($$ insert into public.committee_reviews (application_id, vote, comment)
  values ('30000000-0000-0000-0000-000000000001', 'approve', 'Agree') $$, 'committee member votes');
select throws_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'approved') $$,
  'P0001', 'TRANSITION_NOT_ALLOWED', 'committee votes are advisory: member cannot decide');
reset role;

-- decision-trail hardening
select pg_temp.login('00000000-0000-0000-0000-00000000000c', 'aal2');
set local role authenticated;
select throws_ok($$ insert into public.committee_reviews (application_id, vote, comment)
  values ('30000000-0000-0000-0000-000000000001', 'reject', 'Again') $$,
  '23505', null, 'second vote by same member rejected');
select throws_ok($$ insert into public.committee_reviews (application_id, member_id, vote)
  values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000f', 'approve') $$,
  '42501', null, 'member_id cannot be supplied');
select throws_ok($$ insert into public.committee_reviews (application_id, vote, created_at)
  values ('30000000-0000-0000-0000-000000000001', 'approve', now() - interval '1 year') $$,
  '42501', null, 'created_at cannot be backdated');
reset role;

insert into public.applications (id, applicant_id, category_id, title, country_code, status)
values ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Rejected case', 'KZ', 'rejected');

select pg_temp.login('00000000-0000-0000-0000-00000000000c', 'aal2');
set local role authenticated;
select throws_ok($$ insert into public.committee_reviews (application_id, vote)
  values ('30000000-0000-0000-0000-000000000002', 'approve') $$,
  '42501', null, 'no vote when case not in committee review');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select throws_ok($$ insert into public.committee_reviews (application_id, vote)
  values ('30000000-0000-0000-0000-000000000001', 'approve') $$,
  '42501', null, 'non-committee user cannot vote');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select count(*)::int from public.expert_reviews), 0, 'applicant reads no expert reviews');
select is((select count(*)::int from public.committee_reviews), 0, 'applicant reads no committee reviews');
select throws_ok($$ insert into public.appeals (application_id, reason)
  values ('30000000-0000-0000-0000-000000000001', 'not rejected') $$,
  '42501', null, 'no appeal on non-rejected case');
select lives_ok($$ insert into public.appeals (application_id, reason)
  values ('30000000-0000-0000-0000-000000000002', 'Please reconsider') $$,
  'applicant appeals own rejected case');
update public.messages set read_at = now();
reset role;
select is((select count(*)::int from public.messages where read_at is not null), 0,
  'sender cannot mark own message read');

select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select throws_ok($$ update public.messages set body = 'tampered' $$,
  '42501', null, 'recipient cannot change message body');
reset role;

select * from finish();
rollback;
