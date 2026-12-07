begin;
create extension if not exists pgtap with schema extensions;
select plan(8);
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

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'f@test.local'),
  ('00000000-0000-0000-0000-00000000000c', 'c@test.local'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local'),
  ('00000000-0000-0000-0000-000000000005', 's@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000f',
  '00000000-0000-0000-0000-00000000000c',
  '00000000-0000-0000-0000-00000000000d',
  '00000000-0000-0000-0000-000000000005'
]::uuid[]) u;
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
