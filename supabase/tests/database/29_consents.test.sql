begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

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

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local', '{}'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local', '{}');
-- only the super admin consents up front: A and B are the subjects of this test
select pg_temp.consent('00000000-0000-0000-0000-00000000000d');
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000d', 'super_admin');

select is(public.current_policy_version(), '2026-10-25-consent-v2', 'the consent v2 version is current, not the seeded placeholder');

-- user A gives consent
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is(public.has_current_consent('00000000-0000-0000-0000-00000000000a'), false, 'no consent before giving');
select lives_ok($$ select public.consent_give('pd_processing', public.current_policy_version()) $$, 'user gives consent');
select is(public.has_current_consent('00000000-0000-0000-0000-00000000000a'), true, 'consent is current');
select ok((select granted_at > now() - interval '1 minute' and subject_kind = 'user'
             from public.consents where user_id = '00000000-0000-0000-0000-00000000000a' limit 1),
  'server stamped granted_at, subject_kind is user');
select throws_ok($$ select public.consent_give('pd_processing', 'old') $$, 'P0001', 'BAD_REQUEST', 'wrong version rejected');
select lives_ok($$ select public.consent_give('pd_processing', public.current_policy_version()) $$, 'second give is idempotent');
select is((select count(*)::int from public.consents
            where user_id = '00000000-0000-0000-0000-00000000000a' and purpose = 'pd_processing' and withdrawn_at is null),
  1, 'one active row after repeated give');
select throws_ok($$ insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
  values ('user', '00000000-0000-0000-0000-00000000000a', 'pd_processing', '2026-10-17-draft', now()) $$,
  '42501', null, 'direct insert denied');
reset role;

-- user B sees nothing of A
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select count(*)::int from public.consents), 0, 'other user sees no consent rows');
reset role;

-- new policy version invalidates consent
select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select lives_ok($$ select public.policy_version_publish('2099-01-01-v2', 'https://example.org/privacy', 'abc123') $$,
  'super admin publishes a new version');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is(public.has_current_consent('00000000-0000-0000-0000-00000000000a'), false, 'consent not current after new version');
select is(public.consent_status(),
  '{"current_version":"2099-01-01-v2","pd_processing":false,"public_registry":false}'::jsonb,
  'status reflects new version');

-- withdraw
select lives_ok($$ select public.consent_give('pd_processing', '2099-01-01-v2') $$, 'give on new version');
select lives_ok($$ select public.consent_withdraw('pd_processing') $$, 'withdraw');
select is(public.has_current_consent('00000000-0000-0000-0000-00000000000a'), false, 'withdrawn consent not current');
reset role;

-- anon cannot call
set local role anon;
select throws_ok($$ select public.consent_give('pd_processing', '2099-01-01-v2') $$, '42501', null, 'anon cannot give consent');
reset role;

select * from finish();
rollback;
