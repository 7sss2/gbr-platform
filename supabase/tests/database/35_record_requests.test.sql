begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

-- A and B applicants, S and T super admins
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local'),
  ('00000000-0000-0000-0000-000000000005', 's@test.local'),
  ('00000000-0000-0000-0000-000000000006', 't@test.local');
insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
select 'user', u, 'pd_processing', public.current_policy_version(), now()
from unnest(array['00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b',
  '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000006']::uuid[]) u;
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000005', 'super_admin'),
  ('00000000-0000-0000-0000-000000000006', 'super_admin');

create or replace function pg_temp.submit(p_age int default 30, p_phone text default '+7 (701) 123-45-67',
  p_email text default 'a@test.local', p_description text default 'A long enough description of the record') returns uuid
language sql as $$
  select (public.submit_record_request('  Aibek ', ' Nurlan  ', p_age, p_phone, p_email, p_description)).id;
$$;

-- direct writes are closed
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ insert into public.record_requests (applicant_id, first_name, last_name, age, phone, email, description)
  values ('00000000-0000-0000-0000-00000000000a', 'A', 'B', 30, '1234567', 'a@b.co', 'twenty characters or more') $$,
  '42501', null, 'applicant cannot insert directly');
select throws_ok($$ update public.record_requests set staff_note = 'x' $$, '42501', null, 'applicant cannot update directly');

-- submit: happy path
select is((select (public.submit_record_request('  Aibek ', ' Nurlan  ', 30, ' +7 (701) 123-45-67 ', ' a@test.local ',
  '  Most push-ups in one minute  ')).status::text), 'unseen', 'submit returns an unseen request');
select is((select first_name || '|' || last_name || '|' || phone || '|' || email || '|' || description
           from public.record_requests),
  'Aibek|Nurlan|+7 (701) 123-45-67|a@test.local|Most push-ups in one minute', 'text fields are trimmed');
reset role;
select is((select count(*)::int from public.notifications
           where user_id = '00000000-0000-0000-0000-00000000000a' and type = 'request_received'), 1, 'applicant gets request_received');
select is((select count(*)::int from public.notifications where type = 'request_new'
           and user_id in ('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000006')
           and payload ? 'request_id'), 2, 'every super admin gets request_new');
select is((select count(*)::int from public.audit_log where entity = 'record_requests' and action = 'insert'), 1, 'insert is audited');

-- validation
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select pg_temp.submit(p_age => 0) $$, '22023', 'INVALID_AGE', 'age 0');
select throws_ok($$ select pg_temp.submit(p_age => 121) $$, '22023', 'INVALID_AGE', 'age 121');
select throws_ok($$ select pg_temp.submit(p_description => '1234567890123456789') $$, '22023', 'INVALID_DESCRIPTION', 'description of 19 chars');
select throws_ok($$ select pg_temp.submit(p_phone => 'abc') $$, '22023', 'INVALID_PHONE', 'phone abc');
select throws_ok($$ select pg_temp.submit(p_email => 'x@') $$, '22023', 'INVALID_EMAIL', 'e-mail x@');
select throws_ok($$ select public.submit_record_request('   ', 'N', 30, '1234567', 'a@b.co', 'twenty characters or more') $$,
  '22023', 'INVALID_FIRST_NAME', 'blank first name');
select throws_ok($$ select public.submit_record_request('N', repeat('x', 101), 30, '1234567', 'a@b.co', 'twenty characters or more') $$,
  '22023', 'INVALID_LAST_NAME', 'last name over 100 chars');
select lives_ok($$ select pg_temp.submit(p_age => 120) $$, 'age 120 is fine');

-- rate limit: 5 per window (2 valid submits so far, validation errors do not count)
select lives_ok($$ select pg_temp.submit(), pg_temp.submit(), pg_temp.submit() $$, 'five accepted');
select throws_ok($$ select pg_temp.submit() $$, 'P0001', 'RATE_LIMITED', 'the sixth is rate limited');
reset role;

-- visibility
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select count(*)::int from public.record_requests), 0, 'another applicant sees nothing');
reset role;
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select is((select count(*)::int from public.record_requests), 5, 'admin at aal2 sees all');
reset role;
select pg_temp.login('00000000-0000-0000-0000-000000000005', 'aal1');
set local role authenticated;
select is((select count(*)::int from public.record_requests), 0, 'admin at aal1 sees none');
reset role;

-- open and status
create temp table t_req as select id from public.record_requests order by created_at, id limit 1;
grant select on t_req to authenticated;

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.open_record_request((select id from t_req)) $$, '42501', null, 'applicant cannot open');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select is((select (public.open_record_request((select id from t_req))).status::text), 'in_review', 'open moves unseen to in_review');
select is((select (public.open_record_request((select id from t_req))).status::text), 'in_review', 'open again changes nothing');
reset role;
select is((select count(*)::int from public.notifications where type = 'request_status_changed'
           and payload ->> 'request_id' = (select id::text from t_req)
           and payload ->> 'from' = 'unseen' and payload ->> 'to' = 'in_review'
           and user_id = '00000000-0000-0000-0000-00000000000a'), 1, 'open twice notifies once');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.set_record_request_status((select id from t_req), 'accepted') $$, '42501', null, 'non-admin cannot set status');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$ select public.set_record_request_status((select id from t_req), 'unseen') $$, '22023', null, 'status unseen is rejected');
select is((select (public.set_record_request_status((select id from t_req), 'accepted', 'Call on Monday')).staff_note), 'Call on Monday', 'accepted with a note');
select is((select (public.set_record_request_status((select id from t_req), 'accepted')).status::text), 'accepted', 'same status again is a no-op');
reset role;
select is((select count(*)::int from public.notifications where type = 'request_status_changed'
           and payload ->> 'to' = 'accepted'), 1, 'accepted writes one request_status_changed');
select is((select count(*)::int from public.audit_log where entity = 'record_requests' and action = 'update'
           and new_value ->> 'status' = 'accepted'), 1, 'accepted is audited once');

select * from finish();
rollback;
