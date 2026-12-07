begin;
create extension if not exists pgtap with schema extensions;
select plan(16);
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
  ('00000000-0000-0000-0000-00000000000a', 'applicant@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'finance@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'expert@test.local'),
  ('00000000-0000-0000-0000-000000000005', 'admin@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000f',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-000000000005'
]::uuid[]) u;
update public.profiles set full_name = 'Aigerim Applicant' where id = '00000000-0000-0000-0000-00000000000a';
update public.profiles set full_name = 'Fatima Finance' where id = '00000000-0000-0000-0000-00000000000f';
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000f', 'finance'),
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-000000000005', 'super_admin');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, application_number) values
  ('35000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'One', 'KZ', 'under_review', 'APP-2026-800001'),
  ('35000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Two', 'TR', 'draft', 'APP-2026-800002');
insert into public.payments (id, application_id, amount, currency, status, stripe_session_id, created_at) values
  ('45000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001', 15000, 'USD', 'paid', 'cs_l1', '2026-10-01 10:00+00'),
  ('45000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000002', 15000, 'USD', 'failed', 'cs_l2', '2026-10-05 10:00+00');

-- payments
select pg_temp.login('00000000-0000-0000-0000-00000000000f');
set local role authenticated;
select is((select count(*)::int from public.payments_list('{"q":"APP-2026-8"}')), 2, 'finance lists payments');
select is((select applicant_name || ' / ' || applicant_email from public.payments_list('{"q":"APP-2026-800001"}')),
  'Aigerim Applicant / applicant@test.local', 'rows carry the applicant name and e-mail');
select is((select total_count::int from public.payments_list('{"q":"app-2026-8"}', 1, 0)), 2,
  'total_count counts all matches; q is case-insensitive');
select is((select count(*)::int from public.payments_list('{"q":"APP-2026-8","status":["failed"]}')), 1, 'status filter');
select is((select count(*)::int from public.payments_list('{"q":"APP-2026-8","from":"2026-10-02","to":"2026-10-05"}')), 1,
  'date filter is inclusive of the end day');
select is((select count(*)::int from public.payments_list('{"country":"tr","q":"APP-2026-8"}')), 1, 'country filter');
select is((select application_number from public.payments_list('{"id":"45000000-0000-0000-0000-000000000001"}')),
  'APP-2026-800001', 'one payment by id');
select throws_ok($$ select * from public.payments_list('{"status":["lost"]}') $$, 'P0001', 'BAD_REQUEST', 'unknown status');
select throws_ok($$ select * from public.payments_list('{"from":"yesterday"}') $$, 'P0001', 'BAD_REQUEST', 'bad date');
select is((select count(*)::int from public.payments_export('{"q":"APP-2026-8"}')), 2, 'finance exports');
select throws_ok($$ select * from public.audit_log_list() $$, 'P0001', 'FORBIDDEN', 'finance cannot read the audit log');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000f', 'aal1');
set local role authenticated;
select throws_ok($$ select * from public.payments_list() $$, 'P0001', 'FORBIDDEN', 'not without MFA');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select * from public.payments_export() $$, 'P0001', 'FORBIDDEN', 'an expert cannot export payments');
reset role;

-- audit log
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select ok((select count(*) > 0 from public.audit_log_list('{"entity":"payments","entity_id":"45000000-0000-0000-0000-000000000001"}')),
  'the super admin reads the history of a payment');
select ok((select bool_and(entity = 'payments') from public.audit_log_list('{"entity":"payments"}')), 'entity filter');
select ok('payments' in (select public.audit_log_entities()), 'entities for the filter');
reset role;

select * from finish();
rollback;
