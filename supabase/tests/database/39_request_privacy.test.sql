begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

-- A applicant with consent, N applicant without, S super admin
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000c', 'n@test.local'),
  ('00000000-0000-0000-0000-000000000005', 's@test.local');
insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
select 'user', u, 'pd_processing', public.current_policy_version(), now()
from unnest(array['00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000005']::uuid[]) u;
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000000005', 'super_admin');

-- consent gate
select pg_temp.login('00000000-0000-0000-0000-00000000000c');
set local role authenticated;
select throws_ok($$ select public.submit_record_request('Ann', 'Lee', 30, '+7 701 000 0000', 'n@test.local',
  'A description long enough to pass') $$, 'P0001', 'CONSENT_REQUIRED', 'submit without a current consent fails');
reset role;
select is((select count(*)::int from public.record_requests), 0, 'nothing stored without consent');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
create temp table t_req on commit drop as
  select (public.submit_record_request('Ann', 'Lee', 30, '+7 701 000 0000', 'a@test.local',
          'A description long enough to pass')).id;
reset role;
grant select on t_req to authenticated;
update public.record_requests set staff_note = 'Secret staff note', inbox_emailed_at = now();

-- staff-only columns
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select staff_note from public.record_requests $$, '42501', null, 'applicant cannot read staff_note');
select throws_ok($$ select inbox_emailed_at from public.record_requests $$, '42501', null,
  'applicant cannot read inbox_emailed_at');
select throws_ok($$ select * from public.record_requests $$, '42501', null, 'applicant cannot select *');
select throws_ok($$ select r::text from public.record_requests r $$, '42501', null, 'applicant cannot read the whole row');
select is((select first_name || ' ' || status from public.record_requests), 'Ann unseen',
  'applicant still reads the other columns of their own request');
select throws_ok($$ select * from public.list_record_requests() $$, '42501', null, 'applicant cannot list');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005', 'aal1');
set local role authenticated;
select throws_ok($$ select * from public.list_record_requests() $$, '42501', null, 'admin at aal1 cannot list');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select is((select staff_note from public.list_record_requests()), 'Secret staff note', 'admin lists with the note');
select is((select (public.open_record_request((select id from t_req))).staff_note), 'Secret staff note',
  'admin opens with the note');
select is((select (public.set_record_request_status((select id from t_req), 'accepted', null)).staff_note),
  'Secret staff note', 'a null note keeps it');
select is((select (public.set_record_request_status((select id from t_req), 'rejected', '')).staff_note),
  null, 'an empty note clears it');
reset role;

-- audit redaction: anonymisation
select set_config('request.jwt.claims', '', true);
select ok((select count(*) from public.audit_log where entity = 'record_requests'
           and entity_id = (select id::text from t_req) and new_value ? 'phone') > 0, 'audit snapshots held the contacts');
set local role service_role;
select is(public.anonymise_record_requests('00000000-0000-0000-0000-00000000000a'), 1, 'anonymised');
reset role;
select is((select count(*)::int from public.audit_log where entity = 'record_requests'
           and entity_id = (select id::text from t_req)
           and (old_value ?| array['first_name', 'last_name', 'phone', 'email', 'age']
                or new_value ?| array['first_name', 'last_name', 'phone', 'email', 'age'])), 0,
  'no audit snapshot keeps a contact after anonymisation');

-- audit redaction: rejected-request retention delete
insert into public.record_requests (id, applicant_id, first_name, last_name, age, phone, email, description, status,
  updated_at)
values ('39000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Bo', 'Kim', 40,
        '+7 701 111 1111', 'bo@example.com', 'Another description that is long enough', 'rejected',
        now() - interval '13 months');
set local role service_role;
select is(public.retention_apply('{}')->'requests', '1'::jsonb, 'the old rejected request is deleted');
reset role;
select is((select count(*)::int from public.audit_log where entity = 'record_requests'
           and entity_id = '39000000-0000-0000-0000-000000000001'
           and (old_value ?| array['first_name', 'last_name', 'phone', 'email', 'age']
                or new_value ?| array['first_name', 'last_name', 'phone', 'email', 'age'])), 0,
  'no audit snapshot keeps a contact after the retention delete');

select * from finish();
rollback;
