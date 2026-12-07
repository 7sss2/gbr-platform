begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local');

select has_table('public', 'push_tokens', 'push_tokens exists');
select has_column('public', 'notifications', 'pushed_at', 'notifications.pushed_at exists');

create or replace function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- register: caller owns the token, another user's token moves
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ select public.register_push_token('ExponentPushToken[abc]', 'ios') $$, 'A registers a token');
select throws_ok($$ select public.register_push_token('ExponentPushToken[x]', 'web') $$, '22023', 'INVALID_PLATFORM',
  'an unknown platform is refused');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select lives_ok($$ select public.register_push_token('ExponentPushToken[abc]', 'android') $$, 'B registers the same token');
select is((select count(*)::int from public.push_tokens), 1, 'B sees only own tokens');
reset role;
select is((select user_id::text from public.push_tokens where token = 'ExponentPushToken[abc]'),
  '00000000-0000-0000-0000-00000000000b', 'the token moved to B');
select set_config('request.jwt.claims', '', true);

-- redispatch
select vault.create_secret('http://localhost:9/notify', 'notify_url');
select vault.create_secret('key', 'service_role_key');
insert into public.notifications (id, user_id, type, created_at) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'old', now() - interval '10 minutes'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'new', now() - interval '1 minute'),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a', 'ancient', now() - interval '2 days'),
  ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000a', 'done', now() - interval '10 minutes');
update public.notifications set delivered_at = now() where id = '10000000-0000-0000-0000-000000000004';
-- requests: undelivered 10 minutes old, fresh, anonymised, already e-mailed
insert into public.record_requests (id, applicant_id, first_name, last_name, age, phone, email, description,
  created_at, inbox_emailed_at, anonymised_at)
select ('20000000-0000-0000-0000-00000000000' || n)::uuid, '00000000-0000-0000-0000-00000000000a',
  'Aibek', 'Nurlan', 30, '+7 701 123 45 67', 'a@test.local', 'A long enough description of the record',
  now() - m, e, an
from (values (1, interval '10 minutes', null::timestamptz, null::timestamptz),
             (2, interval '1 minute', null, null),
             (3, interval '10 minutes', null, now()),
             (4, interval '10 minutes', now(), null),
             (5, interval '2 days', null, null)) as t(n, m, e, an);

-- the inserts queued their own dispatches; count only what redispatch adds
create temp table queued_before on commit drop as select count(*)::int as n from net.http_request_queue;
select lives_ok($$ select public.redispatch_undelivered() $$, 'redispatch runs');
select is((select count(*)::int from net.http_request_queue) - (select n from queued_before), 2,
  'one post for the old undelivered notification and one for the old undelivered request');
select ok((select prosrc ilike '%raise warning%' from pg_proc where oid = 'public.redispatch_undelivered()'::regprocedure),
  'a missing secret is reported with a warning');
select is((select count(*)::int from cron.job where jobname = 'redispatch' and schedule = '*/10 * * * *'
           and command = 'select public.redispatch_undelivered()'), 1, 'cron job scheduled every 10 minutes');

select * from finish();
rollback;
