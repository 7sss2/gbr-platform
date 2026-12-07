begin;
create extension if not exists pgtap with schema extensions;
select plan(13);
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

insert into auth.users (id, email, encrypted_password) values
  ('00000000-0000-0000-0000-000000000005', 's@test.local', 'hash'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local', 'hash'),
  ('00000000-0000-0000-0000-00000000000a', 'nopass@test.local', null),
  ('00000000-0000-0000-0000-00000000000b', 'empty@test.local', '');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-000000000005',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000b'
]::uuid[]) u;
-- invited: GoTrue stores a random hash when the link is verified; only /welcome marks the password as chosen
insert into auth.users (id, email, encrypted_password, invited_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000c1', 'opened@test.local', 'random-hash', now(), '{}'),
  ('00000000-0000-0000-0000-0000000000c2', 'welcomed@test.local', 'hash', now(), '{"password_set": true}');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-0000000000c1',
  '00000000-0000-0000-0000-0000000000c2'
]::uuid[]) u;
delete from public.staff_roles where role = 'super_admin';
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000005', 'super_admin'),
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-00000000000a', 'expert');

-- F1: has_password in the e-mail lookup and the staff directory
select is((select has_password from public.auth_user_by_email('E@test.local')), true,
  'lookup: a user with a password');
select is((select has_password from public.auth_user_by_email('nopass@test.local')), false,
  'lookup: a user without a password (null)');
select is((select has_password from public.auth_user_by_email('empty@test.local')), false,
  'lookup: a user without a password (empty)');
select is((select has_password from public.auth_user_by_email('opened@test.local')), false,
  'lookup: an invitee who opened the link but did not finish /welcome');
select is((select has_password from public.auth_user_by_email('welcomed@test.local')), true,
  'lookup: an invitee who finished /welcome');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select is((select has_password from public.staff_directory() where user_id = '00000000-0000-0000-0000-00000000000e'),
  true, 'directory: a member with a password');
select is((select has_password from public.staff_directory() where user_id = '00000000-0000-0000-0000-00000000000a'),
  false, 'directory: a member without a password');
select throws_ok($$ select public.auth_user_has_password(u) from auth.users u limit 1 $$, '42501', null,
  'auth_user_has_password is not callable by users');
select throws_ok($$ select * from public.auth_user_by_email('e@test.local') $$, '42501', null,
  'auth_user_by_email stays closed to users');
reset role;

-- F2: staff keep reading a switched-off category and its requirements
insert into public.record_categories (id, slug, name, fee_individual, fee_organization, active)
values ('20000000-0000-0000-0000-0000000000f0', 'cc-off', '{"en":"Off","ru":"Выкл"}', 1, 1, false);
insert into public.category_requirements (category_id, evidence_type, min_count)
values ('20000000-0000-0000-0000-0000000000f0', 'video', 1);

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select is((select count(*)::int from public.record_categories where id = '20000000-0000-0000-0000-0000000000f0'), 1,
  'an expert reads a switched-off category');
select is((select count(*)::int from public.category_requirements
           where category_id = '20000000-0000-0000-0000-0000000000f0'), 1,
  'an expert reads the requirements of a switched-off category');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal1');
set local role authenticated;
select is((select count(*)::int from public.record_categories where id = '20000000-0000-0000-0000-0000000000f0'), 0,
  'an expert without MFA does not read a switched-off category');
select is((select count(*)::int from public.category_requirements
           where category_id = '20000000-0000-0000-0000-0000000000f0'), 0,
  'an expert without MFA does not read its requirements');
reset role;

select * from finish();
rollback;
