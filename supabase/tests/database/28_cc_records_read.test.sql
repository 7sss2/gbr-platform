begin;
create extension if not exists pgtap with schema extensions;
select plan(26);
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
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'applicant@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'expert@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'finance@test.local'),
  ('00000000-0000-0000-0000-000000000005', 'admin@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000f',
  '00000000-0000-0000-0000-000000000005'
]::uuid[]) u;
update public.profiles set full_name = 'Sara Admin' where id = '00000000-0000-0000-0000-000000000005';
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-00000000000f', 'finance'),
  ('00000000-0000-0000-0000-000000000005', 'super_admin');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, application_number, holder_name, record_date) values
  ('38000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Corrected', 'KZ', 'approved', 'APP-2026-830001', 'Zhanar Corrected', '2026-09-01'),
  ('38000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Cancelled', 'KZ', 'approved', 'APP-2026-830002', 'Zhanar Cancelled', '2026-09-02');

select pg_temp.as_service();
set local role service_role;
create temp table r1 on commit drop as select (public.create_record('38000000-0000-0000-0000-000000000001')).*;
create temp table r2 on commit drop as select (public.create_record('38000000-0000-0000-0000-000000000002')).*;
create temp table c1 on commit drop as select (public.issue_certificate((select id from r1))).*;
create temp table c2 on commit drop as select (public.issue_certificate((select id from r2))).*;
create temp table u1 on commit drop as select * from public.record_update((select id from r1), '{"holder_name":"Zhanar Fixed"}',
  'Typo in the name', '00000000-0000-0000-0000-000000000005');
select public.record_cancel((select id from r2), 'Fraud found in the video', '00000000-0000-0000-0000-000000000005');
reset role;
grant select on r1, r2, c1, c2, u1 to authenticated, anon;

-- super admin: list and detail
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select is((select count(*)::int from public.records_list('{"q":"Zhanar"}')), 2, 'search by holder name');
select is((select count(*)::int from public.records_list(jsonb_build_object('q', (select record_id from r1)))), 1, 'search by Record ID');
select is((select id from public.records_list(jsonb_build_object('q', (select certificate_number from c1)))), (select id from r1),
  'search by a revoked certificate number');
select is((select count(*)::int from public.records_list('{"q":"%"}')), 0, 'a % in the search is literal');
select is((select count(*)::int from public.records_list('{"q":"Zhanar","status":["cancelled"]}')), 1, 'status filter');
select throws_ok($$ select * from public.records_list('{"status":["bogus"]}') $$, 'P0001', 'BAD_REQUEST', 'an unknown status');
select is((select count(*)::int from public.records_list('{"q":"Zhanar","from":"2099-01-01"}')), 0, 'date filter');
select is((select total_count::int from public.records_list('{"q":"Zhanar"}', 1, 0)), 2, 'total_count counts all matches');
select ok((select certificate_number = (select certificate_number from u1) and not certificate_has_pdf and application_number = 'APP-2026-830001'
  from public.records_list(jsonb_build_object('id', (select id from r1)))), 'a row carries the current certificate and the application');
select is((select certificate_number from public.records_list(jsonb_build_object('id', (select id from r2)))), null,
  'a cancelled record has no current certificate');
select ok((select published from public.records_list(jsonb_build_object('id', (select id from r1)))), 'a row says it is published');
select is((select count(*)::int from public.records_list('{"q":"Zhanar","published":false}')), 0, 'the hidden filter finds nothing while all are shown');
select is((select count(*)::int from public.records_list('{"q":"Zhanar","published":true}')), 2, 'the published filter');
select throws_ok($$ select * from public.records_list('{"published":"maybe"}') $$, 'P0001', 'BAD_REQUEST', 'a bad published filter');
select is((select jsonb_array_length(public.record_detail((select id from r1)) -> 'certificates')), 2, 'the detail lists both certificates');
select ok((select bool_or(c ->> 'revoke_reason' = 'reissued' and c ->> 'replaced_by_number' = (select certificate_number from u1))
  from jsonb_array_elements(public.record_detail((select id from r1)) -> 'certificates') c), 'the revoked certificate points at its replacement');
select is((public.record_detail((select id from r1)) -> 'history' -> 0 ->> 'changed_by_name'), 'Sara Admin', 'the history names the staff member');
select is((public.record_detail((select id from r1)) ->> 'application_number'), 'APP-2026-830001', 'the detail carries the application number');
select throws_ok($$ select public.record_detail(gen_random_uuid()) $$, 'P0002', 'RECORD_NOT_FOUND', 'an unknown record');
reset role;

-- other roles
select pg_temp.login('00000000-0000-0000-0000-00000000000f');
set local role authenticated;
select throws_ok($$ select * from public.records_list() $$, 'P0001', 'FORBIDDEN', 'finance cannot list records');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select public.record_detail((select id from r1)) $$, 'P0001', 'FORBIDDEN', 'an expert cannot open a record');
reset role;
select pg_temp.login('00000000-0000-0000-0000-000000000005', 'aal1');
set local role authenticated;
select throws_ok($$ select * from public.records_list() $$, 'P0001', 'FORBIDDEN', 'not without MFA');
reset role;

-- public search
set local role anon;
select ok((select matched_revoked and matched_certificate = (select certificate_number from c1) and certificate_number = (select certificate_number from u1)
  from public.search_public_records((select certificate_number from c1))), 'an old certificate number finds the record and says it is revoked');
select ok((select not matched_revoked from public.search_public_records((select certificate_number from u1))), 'the current number is not revoked');
select ok((select status = 'cancelled' and certificate_number is null and matched_revoked
  from public.search_public_records((select certificate_number from c2))), 'a cancelled record by its old number shows as cancelled');
select is((select count(*)::int from public.search_public_records((select record_id from r1))), 1, 'Record ID search still works');
reset role;

select * from finish();
rollback;
