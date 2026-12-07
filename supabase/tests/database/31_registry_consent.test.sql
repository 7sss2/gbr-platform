begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

create or replace function pg_temp.consent(uid uuid, p public.consent_purpose) returns void
language sql as $$
  insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
  values ('user', uid, p, public.current_policy_version(), now());
$$;
create or replace function pg_temp.login(uid uuid) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
$$;
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local');
select pg_temp.consent('00000000-0000-0000-0000-00000000000a', 'pd_processing');
select pg_temp.consent('00000000-0000-0000-0000-00000000000a', 'public_registry');
select pg_temp.consent('00000000-0000-0000-0000-00000000000b', 'pd_processing');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, application_number, holder_name, record_date) values
  ('39000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'With consent', 'KZ', 'approved', 'APP-2026-840001', 'Zhibek Visible', '2026-09-01'),
  ('39000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-000000000001', 'No consent', 'KZ', 'approved', 'APP-2026-840002', 'Zhibek Hidden', '2026-09-02');

select pg_temp.as_service();
set local role service_role;
create temp table r1 on commit drop as select (public.create_record('39000000-0000-0000-0000-000000000001')).*;
create temp table r2 on commit drop as select (public.create_record('39000000-0000-0000-0000-000000000002')).*;
reset role;
grant select on r1, r2 to anon;

set local role anon;
select is((select holder_name from public.public_records where id = (select id from r1)), 'Zhibek Visible',
  'anon sees the name with public_registry consent');
select is((select holder_name from public.public_records where id = (select id from r2)), null,
  'anon sees null without public_registry consent');
select is((select count(*)::int from public.public_records where id in ((select id from r1), (select id from r2))), 2,
  'the record without consent is still listed');
select is((select count(*)::int from public.search_public_records('Zhibek')), 1, 'name search finds only the consenting holder');
select is((select count(*)::int from public.search_public_records((select record_id from r2))), 1,
  'Record ID search still finds the hidden-name record');
select is((select holder_name from public.search_public_records((select record_id from r2))), null,
  'search result carries a null name');
reset role;

-- a policy bump keeps the registry consent (RULING I6) but re-requires pd_processing
insert into public.policy_versions (version, url, sha256) values ('2099-01-01-v2', 'https://example.org/privacy', 'abc');
set local role anon;
select is((select holder_name from public.public_records where id = (select id from r1)), 'Zhibek Visible',
  'a new policy version keeps the name shown');
reset role;
select is(public.has_current_consent('00000000-0000-0000-0000-00000000000a', 'public_registry'), true,
  'public_registry stays valid under a newer policy version');
select is(public.has_current_consent('00000000-0000-0000-0000-00000000000a', 'pd_processing'), false,
  'pd_processing is re-required after a policy bump');
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is(public.consent_status(),
  '{"current_version":"2099-01-01-v2","pd_processing":false,"public_registry":true}'::jsonb,
  'consent_status reports public_registry with the same rule');
select throws_ok($$ select public.consent_give('public_registry', '2026-10-17-draft') $$, 'P0001', 'BAD_REQUEST',
  'public_registry give still requires the current version');
reset role;

-- withdrawing hides the name
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select public.consent_withdraw('public_registry');
reset role;
set local role anon;
select is((select holder_name from public.public_records where id = (select id from r1)), null,
  'withdrawn consent hides the name');
select is((select count(*)::int from public.search_public_records('Zhibek')), 0, 'name search finds nothing after withdrawal');
reset role;
select is(public.has_current_consent('00000000-0000-0000-0000-00000000000a', 'public_registry'), false,
  'withdrawn public_registry is not current');

select * from finish();
rollback;
