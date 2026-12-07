begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

create or replace function pg_temp.login(uid uuid) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@test.local');
insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
values ('user', '00000000-0000-0000-0000-00000000000a', 'pd_processing', public.current_policy_version(), now());

create or replace function pg_temp.submit(p_age int, p_g_name text default null, p_g_phone text default null,
  p_g_consent boolean default false) returns uuid
language sql as $$
  select (public.submit_record_request('Aru', 'Sadyk', p_age, '+7 701 000 0000', 'a@test.local',
          'A long enough description of the record', p_g_name, p_g_phone, p_g_consent)).id;
$$;

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;

-- a minor needs all three guardian fields
select throws_ok($$ select pg_temp.submit(15) $$, '22023', 'INVALID_GUARDIAN_NAME', 'minor without a guardian name');
select throws_ok($$ select pg_temp.submit(15, '  ') $$, '22023', 'INVALID_GUARDIAN_NAME', 'blank guardian name');
select throws_ok($$ select pg_temp.submit(15, 'Dana Sadyk') $$, '22023', 'INVALID_GUARDIAN_PHONE',
  'minor without a guardian phone');
select throws_ok($$ select pg_temp.submit(15, 'Dana Sadyk', 'abc') $$, '22023', 'INVALID_GUARDIAN_PHONE',
  'bad guardian phone');
select throws_ok($$ select pg_temp.submit(15, 'Dana Sadyk', '+7 701 111 1111') $$, '22023', 'GUARDIAN_CONSENT_REQUIRED',
  'minor without the guardian consent');
select throws_ok($$ select pg_temp.submit(17, 'Dana Sadyk', '+7 701 111 1111', false) $$, '22023',
  'GUARDIAN_CONSENT_REQUIRED', 'age 17 is still a minor');

-- a minor with a guardian is stored with the trimmed guardian fields
create temp table t_minor on commit drop as select pg_temp.submit(9, ' Dana Sadyk ', ' +7 701 111 1111 ', true) as id;
select is((select guardian_name || '|' || guardian_phone || '|' || guardian_consent from public.record_requests
           where id = (select id from t_minor)), 'Dana Sadyk|+7 701 111 1111|true', 'guardian stored and trimmed');

-- an adult: guardian fields are ignored
create temp table t_adult on commit drop as select pg_temp.submit(18, 'Someone', '+7 701 222 2222', true) as id;
select is((select row(guardian_name, guardian_phone, guardian_consent)::text from public.record_requests
           where id = (select id from t_adult)), '(,,f)', 'adult: guardian fields stay empty');
select lives_ok($$ select public.submit_record_request('Aru', 'Sadyk', 30, '+7 701 000 0000', 'a@test.local',
  'A long enough description of the record') $$, 'the six-field call still works for an adult');
select is((select guardian_name from public.record_requests where id = (select id from t_minor)), 'Dana Sadyk',
  'applicant reads the guardian of their own request');
reset role;

-- anonymisation clears the guardian, in the row and in the audit trail
select set_config('request.jwt.claims', '', true);
select ok((select count(*) from public.audit_log where entity = 'record_requests'
           and entity_id = (select id::text from t_minor) and new_value ? 'guardian_phone') > 0,
  'audit snapshot held the guardian phone');
set local role service_role;
select public.anonymise_record_requests('00000000-0000-0000-0000-00000000000a');
reset role;
select is((select row(guardian_name, guardian_phone)::text from public.record_requests where id = (select id from t_minor)),
  '(,)', 'anonymised row has no guardian');
select is((select count(*)::int from public.audit_log where entity = 'record_requests'
           and entity_id = (select id::text from t_minor)
           and (old_value ?| array['guardian_name', 'guardian_phone'] or new_value ?| array['guardian_name', 'guardian_phone'])),
  0, 'no audit snapshot keeps the guardian');

select * from finish();
rollback;
