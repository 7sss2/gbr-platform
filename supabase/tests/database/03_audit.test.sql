begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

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
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000d'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000d', 'super_admin');

-- profiles are audited: an update writes an entry with old and new values
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
update public.profiles set full_name = 'New Name' where id = '00000000-0000-0000-0000-00000000000a';
reset role;

select is(
  (select count(*)::int from public.audit_log
   where entity = 'profiles' and action = 'update'
     and entity_id = '00000000-0000-0000-0000-00000000000a'
     and new_value ->> 'full_name' = 'New Name'
     and actor_id = '00000000-0000-0000-0000-00000000000a'),
  1, 'profile update is audited with actor and new value');

select lives_ok(
  $$ select public.log_action('test_action', 'thing', '42', 'because', '{"k":1}') $$,
  'log_action writes explicit entries');
select is(
  (select reason from public.audit_log where action = 'test_action'), 'because', 'reason stored');

select throws_ok(
  $$ update public.audit_log set reason = 'tampered' where action = 'test_action' $$,
  'P0001', 'IMMUTABLE_ROW', 'even the owner cannot update audit rows');
select throws_ok(
  $$ delete from public.audit_log where action = 'test_action' $$,
  'P0001', 'IMMUTABLE_ROW', 'even the owner cannot delete audit rows');

-- settings rows are keyed by "key": audit entity_id carries it
update public.settings set value = '"help@example.org"' where key = 'support_email';
select is(
  (select count(*)::int from public.audit_log
   where entity = 'settings' and action = 'update' and entity_id = 'support_email'),
  1, 'settings audit entries carry the key as entity_id');

-- applicants cannot read the audit log; super admin can
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select count(*)::int from public.audit_log), 0, 'applicant reads nothing');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select ok((select count(*) from public.audit_log) > 0, 'super admin reads audit log');
reset role;

select * from finish();
rollback;
