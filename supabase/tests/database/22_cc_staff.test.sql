begin;
create extension if not exists pgtap with schema extensions;
select plan(19);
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
  ('00000000-0000-0000-0000-000000000005', 's@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-000000000005',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000b'
]::uuid[]) u;
-- this test owns the only super admin: drop any left by demo data
delete from public.staff_roles where role = 'super_admin';
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000005', 'super_admin'),
  ('00000000-0000-0000-0000-00000000000e', 'expert');

create or replace function pg_temp.roles(p uuid) returns text[]
language sql as $$
  select coalesce(array_agg(role::text order by role), '{}') from public.staff_roles where user_id = p;
$$;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000a', '{expert}', null) $$,
  'P0001', 'FORBIDDEN', 'an expert cannot change roles');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000a', '{committee,expert}', null) $$,
  'super admin grants roles');
reset role;
select is(pg_temp.roles('00000000-0000-0000-0000-00000000000a'), '{expert,committee}'::text[], 'roles are stored');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000a',
  '{expert,committee,country_officer}', null) $$, 'P0001', 'COUNTRY_REQUIRED', 'a country officer needs a country');
select lives_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000a',
  '{expert,committee,country_officer}', 'KZ') $$, 'country officer with a country');
reset role;
select is((select country_code::text from public.staff_roles
           where user_id = '00000000-0000-0000-0000-00000000000a' and role = 'country_officer'), 'KZ', 'country stored');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-000000000005', '{expert}', null) $$,
  'P0001', 'SELF_DEMOTION', 'an admin cannot drop their own super_admin');
select lives_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000b', '{super_admin}', null) $$,
  'a second super admin');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select lives_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-000000000005', '{}', null) $$,
  'B removes all roles of S while two admins exist');
reset role;
select throws_ok($$ select public.staff_apply_roles(null, '00000000-0000-0000-0000-00000000000b', '{}', null, false) $$,
  'P0001', 'LAST_SUPER_ADMIN', 'the last super admin cannot be removed');
select lives_ok($$ select public.staff_apply_roles(null, '00000000-0000-0000-0000-00000000000a', '{finance}', null, true) $$,
  'add-only mode');
select is(pg_temp.roles('00000000-0000-0000-0000-00000000000a'), '{expert,committee,country_officer,finance}'::text[],
  'add-only keeps the existing roles');

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select throws_ok($$ insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000000005', 'expert') $$,
  '42501', null, 'direct writes to staff_roles are closed');
select throws_ok($$ select public.staff_apply_roles(null, '00000000-0000-0000-0000-000000000005', '{expert}', null, true) $$,
  '42501', null, 'staff_apply_roles is not callable by users');
select throws_ok($$ select public.auth_user_by_email('a@test.local') $$, '42501', null,
  'auth_user_by_email is not callable by users');
reset role;

insert into public.applications (id, applicant_id, category_id, title, country_code, status, assigned_expert_id)
values ('33000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Open case', 'KZ', 'under_review', '00000000-0000-0000-0000-00000000000e');

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select email || ':' || mfa_enabled::text from public.staff_directory()
           where user_id = '00000000-0000-0000-0000-00000000000a'), 'a@test.local:false', 'directory lists e-mail and MFA');
select is((select open_cases from public.staff_directory() where user_id = '00000000-0000-0000-0000-00000000000e'), 1,
  'directory counts open cases');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select * from public.staff_directory() $$, 'P0001', 'FORBIDDEN', 'an expert cannot list staff');
reset role;

select is((select id from public.auth_user_by_email('A@Test.Local')), '00000000-0000-0000-0000-00000000000a'::uuid,
  'lookup by e-mail ignores case');

select * from finish();
rollback;
