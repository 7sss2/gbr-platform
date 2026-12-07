begin;
create extension if not exists pgtap with schema extensions;
select plan(13);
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

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{"full_name":"Applicant A","locale":"ru"}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local', '{}'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local', '{}'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local', '{}'),
  ('00000000-0000-0000-0000-000000000002', 'n@test.local', '{}');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000b',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000d',
  '00000000-0000-0000-0000-000000000002'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-00000000000d', 'super_admin'),
  ('00000000-0000-0000-0000-000000000002', 'finance');
-- A's case is assigned to expert E; B has no case
insert into public.applications (id, applicant_id, category_id, title, country_code, status, assigned_expert_id)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ', 'under_review',
        '00000000-0000-0000-0000-00000000000e');

select is(
  (select full_name from public.profiles where id = '00000000-0000-0000-0000-00000000000a'),
  null, 'profile created without full_name from auth metadata (entered after consent)');
select is(
  (select locale from public.profiles where id = '00000000-0000-0000-0000-00000000000a'),
  'ru', 'locale copied from metadata');
select is(
  (select locale from public.profiles where id = '00000000-0000-0000-0000-00000000000b'),
  'en', 'locale defaults to en');

-- applicant A sees only own profile
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select count(*)::int from public.profiles), 1, 'applicant sees only own profile');
update public.profiles set full_name = 'Renamed' where id = '00000000-0000-0000-0000-00000000000b';
reset role;
select isnt(
  (select full_name from public.profiles where id = '00000000-0000-0000-0000-00000000000b'),
  'Renamed', 'applicant cannot update another profile');

-- staff role needs MFA
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal1');
set local role authenticated;
select is(public.has_role('expert'), false, 'expert role inactive without aal2');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select is(public.has_role('expert'), true, 'expert role active with aal2');
select is(public.is_staff(), true, 'is_staff true for expert with aal2');
select is((select count(*)::int from public.profiles), 2,
  'expert sees own profile and applicants of assigned cases only');
select is((select count(*)::int from public.profiles where id = '00000000-0000-0000-0000-00000000000b'), 0,
  'expert cannot see unrelated applicant profile');
select throws_ok(
  $$ insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000e', 'super_admin') $$,
  '42501', null, 'staff cannot grant themselves roles');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.profiles) >= 5, true, 'super admin sees all profiles');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000002', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.profiles), 1, 'finance sees only own profile');
reset role;

select * from finish();
rollback;
