begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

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

-- anon: public reference data and registry only
select is(has_table_privilege('anon', 'public.applications', 'SELECT'), false, 'anon cannot select applications');
select is(has_table_privilege('anon', 'public.applications', 'TRUNCATE'), false, 'anon cannot truncate applications');
select is(has_table_privilege('anon', 'public.profiles', 'TRUNCATE'), false, 'anon cannot truncate profiles');
select is(has_table_privilege('anon', 'public.settings', 'TRUNCATE'), false, 'anon cannot truncate settings');
select is(has_table_privilege('anon', 'public.staff_roles', 'SELECT'), false, 'anon cannot select staff_roles');
select is(has_table_privilege('anon', 'public.witness_invites', 'SELECT'), false, 'anon cannot select witness_invites');
select is(has_table_privilege('anon', 'public.languages', 'SELECT'), true, 'anon can select languages');
select is(has_table_privilege('anon', 'public.languages', 'INSERT'), false, 'anon cannot insert languages');

set local role anon;
select lives_ok($$ select * from public.public_records $$, 'anon can still read the public registry');
select lives_ok($$ select * from public.search_public_records('GBR') $$, 'anon can still search the registry');
reset role;

-- authenticated: no TRUNCATE / REFERENCES / TRIGGER
select is(has_table_privilege('authenticated', 'public.applications', 'TRUNCATE'), false,
  'authenticated cannot truncate applications');
select is(has_table_privilege('authenticated', 'public.profiles', 'TRUNCATE'), false,
  'authenticated cannot truncate profiles');
select is(has_table_privilege('authenticated', 'public.organizations', 'REFERENCES, TRIGGER'), false,
  'authenticated has no REFERENCES / TRIGGER');

-- organizations: owner_id is never client-written
select is(has_column_privilege('authenticated', 'public.organizations', 'owner_id', 'UPDATE'), false,
  'owner_id not updatable by clients');
select is(has_column_privilege('authenticated', 'public.organizations', 'owner_id', 'INSERT'), false,
  'owner_id not insertable by clients');
select is(has_column_privilege('authenticated', 'public.organizations', 'name', 'UPDATE'), true,
  'name updatable by clients (RLS gates rows)');

-- future tables created by postgres start closed
create table public.t_hardening_probe (id int);
select is(has_table_privilege('anon', 'public.t_hardening_probe', 'SELECT'), false,
  'new tables grant nothing to anon');
select is(has_table_privilege('authenticated', 'public.t_hardening_probe', 'TRUNCATE'), false,
  'new tables grant no TRUNCATE to authenticated');

-- staff_roles writes remain available to the super admin through RLS only
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000d',
  '00000000-0000-0000-0000-00000000000e'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000d', 'super_admin');

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ insert into public.staff_roles (user_id, role) values (auth.uid(), 'super_admin') $$,
  '42501', null, 'non-admin cannot grant roles');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select throws_ok($$ insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000e', 'expert') $$,
  '42501', null, 'even a super admin cannot write staff_roles directly');
select lives_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000e', '{super_admin}', null) $$,
  'super admin (aal2) grants roles through staff_set_roles');
reset role;

select * from finish();
rollback;
