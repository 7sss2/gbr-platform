begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

-- the privacy page and the consent screens read the current version before anyone signs in
set local role anon;
select lives_ok($$ select version from public.policy_versions $$, 'anon reads policy_versions');
select ok((select count(*) from public.policy_versions) > 0, 'anon sees the published versions');
select throws_ok($$ insert into public.policy_versions (version, url, sha256) values ('x', 'y', 'z') $$, '42501', null,
  'anon cannot publish a version');
reset role;

set local role authenticated;
select throws_ok($$ delete from public.policy_versions $$, '42501', null, 'a signed-in user cannot delete versions');
reset role;

select * from finish();
rollback;
