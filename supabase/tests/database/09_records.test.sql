begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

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
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{"full_name":"Aigerim Applicant","locale":"ru"}'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local', '{}');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000d'
]::uuid[]) u;
insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
values ('user', '00000000-0000-0000-0000-00000000000a', 'public_registry', public.current_policy_version(), now());
-- sign-up no longer copies full_name (the name is entered after consent): set it as a fixture
update public.profiles p set full_name = u.raw_user_meta_data ->> 'full_name'
from auth.users u where u.id = p.id and u.raw_user_meta_data ? 'full_name';
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000d', 'super_admin');
insert into public.applications (id, applicant_id, category_id, title, country_code, city, venue,
                                 measurement_value, measurement_unit, record_date)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups in one hour', 'KZ', 'Astana', 'Barys Arena',
        2806, 'push-ups', '2026-09-01');
-- submit through the system path so the holder name is snapshotted, then fast-forward to review
select pg_temp.as_service();
do $$ begin
  set local role service_role;
  perform public.transition_application('30000000-0000-0000-0000-000000000001', 'submitted');
  reset role;
end $$;
update public.applications set status = 'under_review' where id = '30000000-0000-0000-0000-000000000001';

-- allocators
select is(public.format_identifier('A-{SEQ2}', 2099, null, 123), 'A-123', 'sequence is never truncated');
select pg_temp.as_service();
set local role service_role;
select is(public.allocate_record_id('KZ', 2099), 'GBR-WR-2099-KZ-000001', 'first KZ 2099 id');
select is(public.allocate_record_id('KZ', 2099), 'GBR-WR-2099-KZ-000002', 'sequence increments');
select is(public.allocate_record_id('TR', 2099), 'GBR-WR-2099-TR-000001', 'separate sequence per country');
select throws_ok($$ select public.create_record('30000000-0000-0000-0000-000000000001') $$,
  'P0001', 'RECORD_NOT_APPROVED', 'cannot register an unapproved case');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.allocate_record_id('KZ', 2099) $$, '42501', null,
  'clients cannot allocate ids');
reset role;

update public.applications set status = 'approved' where id = '30000000-0000-0000-0000-000000000001';
-- renaming the profile after submit does not change the registered holder
update public.profiles set full_name = 'Someone Else' where id = '00000000-0000-0000-0000-00000000000a';

select pg_temp.as_service();
set local role service_role;
select matches((public.create_record('30000000-0000-0000-0000-000000000001')).record_id,
  '^GBR-WR-\d{4}-KZ-\d{6}$', 'record created with formatted id');
select is((select count(*)::int from public.records), 1, 'one record');
select is((select holder_name from public.records), 'Aigerim Applicant',
  'record holder is the submit-time snapshot');
select is((select public_title ->> 'ru' from public.records), 'Most push-ups in one hour',
  'public title keyed by the applicant locale');
select is((public.create_record('30000000-0000-0000-0000-000000000001')).id,
  (select id from public.records), 'create_record is idempotent');
select matches((public.issue_certificate((select id from public.records))).certificate_number,
  '^GBR-C-\d{4}-\d{7}$', 'certificate number allocated');
select is((public.issue_certificate((select id from public.records))).certificate_number,
  (select certificate_number from public.certificates), 'issue_certificate is idempotent');
reset role;

-- public view
select id as rec_pk from public.records \gset
set local role anon;
select is((select holder_name from public.public_records), 'Aigerim Applicant', 'anon sees published record');
select isnt((select certificate_number from public.public_records), null, 'public record shows certificate number');
select is((select id from public.public_records), :'rec_pk'::uuid, 'public record exposes the record uuid');
select throws_ok($$ select count(*) from public.records $$, '42501', null, 'anon cannot read the records table directly');
select is((select count(*)::int from public.search_public_records('aigerim')), 1, 'search by holder name');
reset role;

-- unpublished records are hidden
update public.records set published = false;
set local role anon;
select is((select count(*)::int from public.public_records), 0, 'unpublished record is hidden');
reset role;
update public.records set published = true;

-- immutability and status changes
select throws_ok($$ update public.records set record_id = 'HACKED' $$, 'P0001', 'RECORD_ID_IMMUTABLE',
  'record id never changes');
select throws_ok($$ delete from public.records $$, 'P0001', 'IMMUTABLE_ROW', 'records cannot be deleted');
-- 2b-2c: cancelling goes through record_cancel (service role, via record-manage); set_record_status is closed
select pg_temp.as_service();
set local role service_role;
select lives_ok($$ select public.record_cancel((select id from public.records), 'Evidence found falsified', '00000000-0000-0000-0000-00000000000d') $$,
  'super admin cancels record');
reset role;
select is((select status::text from public.public_records), 'cancelled', 'public view shows cancelled status');
select throws_ok($$ truncate public.record_history $$, 'P0001', 'IMMUTABLE_ROW',
  'record history cannot be truncated');

-- configurable format
update public.settings set value = '"X-{YYYY}-{SEQ4}"' where key = 'record_id_format';
select pg_temp.as_service();
set local role service_role;
select throws_ok($$ select public.allocate_record_id('KZ', 2099) $$, 'P0001', 'INVALID_ID_FORMAT',
  'format without country token is rejected');
reset role;
update public.settings set value = '"X-{YYYY}-{CC}-{SEQ4}"' where key = 'record_id_format';
set local role service_role;
select is(public.allocate_record_id('KZ', 2099), 'X-2099-KZ-0003', 'format comes from settings');
reset role;

select * from finish();
rollback;
