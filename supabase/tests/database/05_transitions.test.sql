begin;
create extension if not exists pgtap with schema extensions;
select plan(21);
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
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{"full_name":"Applicant A"}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local', '{"full_name":"   "}');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000b'
]::uuid[]) u;
-- sign-up no longer copies full_name (the name is entered after consent): set it as a fixture
update public.profiles p set full_name = u.raw_user_meta_data ->> 'full_name'
from auth.users u where u.id = p.id and u.raw_user_meta_data ? 'full_name';
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'f@test.local'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000f',
  '00000000-0000-0000-0000-00000000000d'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-00000000000f', 'expert'),
  ('00000000-0000-0000-0000-00000000000d', 'super_admin');
insert into public.applications (id, applicant_id, category_id, title, country_code)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ');

-- applicant cannot submit directly (payment/pre-check go through the system)
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'submitted') $$,
  'P0001', 'TRANSITION_NOT_ALLOWED', 'applicant cannot submit directly');
reset role;

-- system path
select pg_temp.as_service();
set local role service_role;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'submitted') $$,
  'system submits');
reset role;
select matches((select application_number from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  '^APP-\d{4}-\d{6}$', 'application number assigned on submit');
select isnt((select submitted_at from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  null, 'submitted_at set');
select is((select holder_name from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  'Applicant A', 'holder name snapshotted on submit');

-- submit needs a holder name
insert into public.applications (id, applicant_id, category_id, title, country_code)
values ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b',
        '20000000-0000-0000-0000-000000000001', 'Nameless', 'KZ');
select pg_temp.as_service();
set local role service_role;
select throws_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000002', 'submitted') $$,
  'P0001', 'HOLDER_NAME_REQUIRED', 'blank holder name blocks submit');
reset role;

-- a case returned to draft by pre-check keeps its trail: it can no longer be deleted
insert into public.applications (id, applicant_id, category_id, title, country_code)
values ('30000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Returned', 'KZ');
select pg_temp.as_service();
do $$ begin
  perform setval('public.application_number_seq', 999999);
  set local role service_role;
  perform public.transition_application('30000000-0000-0000-0000-000000000003', 'submitted');
  perform public.transition_application('30000000-0000-0000-0000-000000000003', 'pre_check');
  perform public.transition_application('30000000-0000-0000-0000-000000000003', 'draft');
  reset role;
end $$;
select matches((select application_number from public.applications where id = '30000000-0000-0000-0000-000000000003'),
  '^APP-\d{4}-1000000$', 'application number widens instead of truncating');
select throws_ok($$ delete from public.applications where id = '30000000-0000-0000-0000-000000000003' $$,
  'P0001', 'IMMUTABLE_ROW', 'once-submitted draft cannot be deleted');

select pg_temp.as_service();
set local role service_role;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'pre_check') $$,
  'system starts pre-check');
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'under_review') $$,
  'system moves to under_review');
reset role;

-- assigning experts
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.assign_expert('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e') $$,
  'P0001', 'FORBIDDEN', 'applicant cannot assign experts');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select throws_ok($$ select public.assign_expert('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a') $$,
  'P0001', 'NOT_AN_EXPERT', 'only experts can be assigned');
select lives_ok($$ select public.assign_expert('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e') $$,
  'super admin assigns expert');
reset role;

-- an expert never reviews their own case
insert into public.applications (id, applicant_id, category_id, title, country_code, status)
values ('30000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000f',
        '20000000-0000-0000-0000-000000000001', 'Expert own attempt', 'KZ', 'under_review');
select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select throws_ok($$ select public.assign_expert('30000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000f') $$,
  'P0001', 'FORBIDDEN', 'expert cannot be assigned to own case');
reset role;

-- unassigned expert F cannot act; assigned expert E can request more evidence
select pg_temp.login('00000000-0000-0000-0000-00000000000f', 'aal2');
set local role authenticated;
select throws_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'additional_evidence') $$,
  'P0001', 'TRANSITION_NOT_ALLOWED', 'unassigned expert blocked');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'additional_evidence', 'Need full video') $$,
  'assigned expert requests evidence');
reset role;

-- applicant returns the case
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'under_review') $$,
  'applicant returns case after uploading');
reset role;

-- expert cannot approve; super admin can
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select throws_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'committee_review') $$,
  'P0001', 'TRANSITION_NOT_ALLOWED', 'expert refers to committee only by filing a review');
select throws_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'approved') $$,
  'P0001', 'TRANSITION_NOT_ALLOWED', 'expert cannot approve');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'approved') $$,
  'super admin approves');
reset role;

select is(
  (select count(*)::int from public.audit_log
   where action = 'status_change' and entity_id = '30000000-0000-0000-0000-000000000001'),
  6, 'every successful transition audited (6), failed attempts write nothing');

select * from finish();
rollback;
