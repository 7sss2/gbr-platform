begin;
create extension if not exists pgtap with schema extensions;
select plan(5);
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

create or replace function pg_temp.message_notifications() returns int
language sql as $$
  select count(*)::int from public.notifications
  where user_id = '00000000-0000-0000-0000-00000000000a' and type = 'message_received'
    and payload ->> 'application_id' = '33000000-0000-0000-0000-000000000001';
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000e'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000e', 'expert');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, assigned_expert_id)
values ('33000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Chat case', 'KZ', 'under_review',
        '00000000-0000-0000-0000-00000000000e');

-- the applicant's own message notifies nobody
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
insert into public.messages (application_id, body) values ('33000000-0000-0000-0000-000000000001', 'Hello');
reset role;
select is(pg_temp.message_notifications(), 0, 'own message creates no notification');

-- a staff message notifies the applicant
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
insert into public.messages (application_id, body) values ('33000000-0000-0000-0000-000000000001', 'Which stopwatch?');
reset role;
select is(pg_temp.message_notifications(), 1, 'staff message notifies the applicant');
select is((select payload ->> 'message_id' from public.notifications where type = 'message_received'),
  (select id::text from public.messages where body = 'Which stopwatch?'), 'payload points at the message');

-- a burst of staff messages stays one unread notification
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
insert into public.messages (application_id, body) values ('33000000-0000-0000-0000-000000000001', 'And the judge?');
reset role;
select is(pg_temp.message_notifications(), 1, 'second message while unread adds nothing');

-- once read, the next staff message notifies again
update public.notifications set read_at = now() where type = 'message_received';
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
insert into public.messages (application_id, body) values ('33000000-0000-0000-0000-000000000001', 'Thanks, noted.');
reset role;
select is(pg_temp.message_notifications(), 2, 'message after reading notifies again');

select * from finish();
rollback;
