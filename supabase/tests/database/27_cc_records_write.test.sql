begin;
create extension if not exists pgtap with schema extensions;
select plan(31);
alter table public.staff_roles drop constraint staff_roles_admin_only; -- old-flow test: needs the retired staff roles (rolled back with the test)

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
  ('00000000-0000-0000-0000-000000000005', 'admin@test.local');
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-000000000005', 'super_admin');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, application_number, holder_name, record_date, city) values
  ('37000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ', 'approved', 'APP-2026-820001', 'Aigerim Nurlanova', '2026-09-01', 'Almaty');

select pg_temp.as_service();
set local role service_role;
create temp table rec on commit drop as select (public.create_record('37000000-0000-0000-0000-000000000001')).*;
create temp table cert0 on commit drop as select (public.issue_certificate((select id from rec))).*;
reset role;
grant select on rec, cert0 to authenticated, service_role;

-- clients cannot call the write functions
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$ select * from public.record_update((select id from rec), '{"holder_name":"X Y"}', 'Typo in the name', '00000000-0000-0000-0000-000000000005') $$,
  '42501', null, 'a client cannot call record_update');
select throws_ok($$ select public.record_cancel((select id from rec), 'Fraud found', '00000000-0000-0000-0000-000000000005') $$,
  '42501', null, 'a client cannot call record_cancel');
select throws_ok($$ select public.set_record_status((select id from rec), 'cancelled', 'x') $$,
  '42501', null, 'set_record_status is closed to clients');
reset role;

-- validation (service role)
select pg_temp.as_service();
set local role service_role;
select throws_ok($$ select * from public.record_update((select id from rec), '{"holder_name":"X Y"}', 'abc', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'a short reason');
select throws_ok($$ select * from public.record_update((select id from rec), '{"color":"red"}', 'Typo in the name', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'an unknown field');
select throws_ok($$ select * from public.record_update((select id from rec), '{"holder_name":"  "}', 'Typo in the name', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'an empty holder name');
select throws_ok($$ select * from public.record_update((select id from rec), '{"public_title":{"en":"","ru":""}}', 'Typo in the name', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'a title without any language');
select throws_ok(format($$ select * from public.record_update((select id from rec), '{"record_date":"%s"}', 'Typo in the name', '00000000-0000-0000-0000-000000000005') $$,
  current_date + 1), 'P0001', 'BAD_REQUEST', 'a record date in the future');
select throws_ok(format($$ select * from public.record_update((select id from rec), '{"location":"%s"}', 'Typo in the name', '00000000-0000-0000-0000-000000000005') $$,
  repeat('x', 201)), 'P0001', 'BAD_REQUEST', 'a place over 200 characters');
select throws_ok($$ select * from public.record_update((select id from rec), '{"holder_name":"Aigerim Nurlanova"}', 'Typo in the name', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'NO_CHANGES', 'a value equal to the current one');

-- a real correction
create temp table upd on commit drop as
  select * from public.record_update((select id from rec), '{"holder_name":"Aigerim Nurlanqyzy","public_title":{"en":"Most push-ups in one hour","ru":""}}',
    'Typo in the name', '00000000-0000-0000-0000-000000000005');
select isnt((select certificate_number from upd), (select certificate_number from cert0), 'a new certificate number');
select is((select previous_certificate_number from upd), (select certificate_number from cert0), 'the old number is returned');
select is((select status from public.records where id = (select id from rec)), 'updated'::public.record_status, 'the record is updated');
select is((select public_title from public.records where id = (select id from rec)), '{"en":"Most push-ups in one hour"}'::jsonb,
  'the empty language is dropped');
select is((select holder_name from public.records where id = (select id from rec)), 'Aigerim Nurlanqyzy', 'the holder name is corrected');
select ok((select revoked_at is not null and revoke_reason = 'reissued' and revoked_by = '00000000-0000-0000-0000-000000000005'
  and replaced_by = (select certificate_id from upd) from public.certificates where id = (select id from cert0)),
  'the old certificate is revoked, by whom, and points at the new one');
select is((select count(*)::int from public.certificates where record_pk = (select id from rec) and revoked_at is null), 1,
  'one current certificate');
select is((select changed_by from public.record_history where record_pk = (select id from rec) order by id desc limit 1),
  '00000000-0000-0000-0000-000000000005'::uuid, 'the history names the staff member');
select is((select snapshot ->> 'holder_name' from public.record_history where record_pk = (select id from rec) order by id desc limit 1),
  'Aigerim Nurlanova', 'the history keeps the old value');
select ok((select actor_id = '00000000-0000-0000-0000-000000000005' and new_value -> 'changes' ? 'holder_name'
  from public.audit_log where action = 'record_update' and entity_id = (select id::text from rec)), 'the audit row names the actor and the change');
select is((select count(*)::int from public.notifications where type = 'record_updated'
  and user_id = '00000000-0000-0000-0000-00000000000a'
  and payload ->> 'certificate_number' = (select certificate_number from upd)
  and payload ->> 'previous_certificate_number' = (select certificate_number from cert0)), 1, 'the applicant is told both numbers');
select lives_ok($$ select * from public.record_update((select id from rec), '{"location":""}', 'Place was wrong', '00000000-0000-0000-0000-000000000005') $$,
  'an empty place clears it');
select is((select location from public.records where id = (select id from rec)), null, 'the place is cleared');

-- cancellation
select is((public.record_cancel((select id from rec), 'Fraud found in the video', '00000000-0000-0000-0000-000000000005')).status,
  'cancelled'::public.record_status, 'the record is cancelled');
select is((select count(*)::int from public.certificates where record_pk = (select id from rec) and revoked_at is null), 0,
  'no current certificate after cancelling');
select is((select revoke_reason from public.certificates where record_pk = (select id from rec) and replaced_by is null),
  'cancelled', 'the last certificate is revoked as cancelled');
select is((select count(*)::int from public.notifications where type = 'record_cancelled'
  and payload ->> 'reason' = 'Fraud found in the video'), 1, 'the applicant is told the reason');
select is((select count(*)::int from public.audit_log where action = 'record_cancel' and entity_id = (select id::text from rec)), 1,
  'the cancellation is in the audit log');
select throws_ok($$ select public.record_cancel((select id from rec), 'Fraud found again', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'RECORD_CANCELLED', 'a cancelled record cannot be cancelled again');
select throws_ok($$ select * from public.record_update((select id from rec), '{"holder_name":"Z Z"}', 'Typo in the name', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'RECORD_CANCELLED', 'a cancelled record cannot be corrected');
select throws_ok($$ select public.record_cancel(gen_random_uuid(), 'Fraud found again', '00000000-0000-0000-0000-000000000005') $$,
  'P0002', 'RECORD_NOT_FOUND', 'an unknown record');
reset role;

select * from finish();
rollback;
