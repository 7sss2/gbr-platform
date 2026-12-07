begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

create or replace function pg_temp.login(uid uuid) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
$$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@test.local');

-- a staging project bootstrapped before KZ part A: no policy version at all
delete from public.consents;
delete from public.policy_versions;
select is(public.current_policy_version(), null, 'no current version on an empty table');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.consent_give('pd_processing', null) $$, 'P0001', 'BAD_REQUEST',
  'consent_give without a current version is BAD_REQUEST (not a not-null error)');
select throws_ok($$ select public.consent_give('pd_processing', '2026-10-17-draft') $$, 'P0001', 'BAD_REQUEST',
  'an unknown version is BAD_REQUEST too');
reset role;

-- the same guarded insert the migration runs
select lives_ok($$ select public.policy_placeholder_ensure() $$, 'placeholder insert runs');
select is((select array_agg(version || ' ' || url || ' ' || sha256) from public.policy_versions),
  array['2026-10-17-draft <PORTAL>/privacy draft'], 'placeholder inserted with the seed values');
select lives_ok($$ select public.policy_placeholder_ensure() $$, 'a second run is harmless');
select is((select count(*)::int from public.policy_versions), 1, 'still one row: inserts only when empty');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ select public.consent_give('pd_processing', public.current_policy_version()) $$,
  'consent can be given to the placeholder');
reset role;

select * from finish();
rollback;
