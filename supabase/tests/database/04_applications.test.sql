begin;
create extension if not exists pgtap with schema extensions;
select plan(12);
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
  ('00000000-0000-0000-0000-000000000001', 'o@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000b',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-000000000001'
]::uuid[]) u;
insert into public.staff_roles (user_id, role, country_code) values
  ('00000000-0000-0000-0000-00000000000e', 'expert', null),
  ('00000000-0000-0000-0000-000000000001', 'country_officer', 'KZ');

-- Applicant A creates a draft
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$
  insert into public.applications (id, category_id, title, country_code, rules_accepted_at)
  values ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
          'Most push-ups', 'KZ', '2000-01-01')
$$, 'applicant creates a draft');
select is((select status::text from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  'draft', 'new application is a draft');
select throws_ok($$
  insert into public.applications (category_id, title, status)
  values ('20000000-0000-0000-0000-000000000001', 'Sneaky', 'approved')
$$, '42501', null, 'applicant cannot set status on insert');
select throws_ok($$
  update public.applications set status = 'approved' where id = '30000000-0000-0000-0000-000000000001'
$$, '42501', null, 'applicant cannot update status');
select lives_ok($$
  update public.applications set title = 'Most push-ups in one hour'
  where id = '30000000-0000-0000-0000-000000000001'
$$, 'applicant edits own draft');
reset role;

select ok(
  (select rules_accepted_at > now() - interval '1 minute'
   from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  'rules_accepted_at normalised to server time');

-- Applicant B sees nothing of A
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select count(*)::int from public.applications), 0, 'other applicant sees nothing');
reset role;

-- Expert sees only assigned
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.applications), 0, 'unassigned expert sees nothing');
reset role;
update public.applications set assigned_expert_id = '00000000-0000-0000-0000-00000000000e',
  status = 'under_review' where id = '30000000-0000-0000-0000-000000000001';
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.applications), 1, 'assigned expert sees the case');
reset role;

-- Country officer sees KZ cases
select pg_temp.login('00000000-0000-0000-0000-000000000001', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.applications), 1, 'KZ officer sees KZ case');
reset role;

-- Applicant can no longer edit once out of draft
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
update public.applications set title = 'Changed later' where id = '30000000-0000-0000-0000-000000000001';
select is((select title from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  'Most push-ups in one hour', 'applicant cannot edit after draft');
reset role;

set local role anon;
select throws_ok($$ select count(*) from public.applications $$, '42501', null, 'anon has no access to applications');
reset role;

select * from finish();
rollback;
