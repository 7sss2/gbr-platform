begin;
create extension if not exists pgtap with schema extensions;
select plan(20);
alter table public.staff_roles drop constraint staff_roles_admin_only; -- old-flow test: needs the retired staff roles (rolled back with the test)

create or replace function pg_temp.consent(uid uuid) returns void
language sql as $$
  insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
  values ('user', uid, 'pd_processing', public.current_policy_version(), now());
$$;

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000005', 's@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-000000000005',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000b'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000005', 'super_admin'),
  ('00000000-0000-0000-0000-00000000000e', 'expert');

-- who may write
select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select public.category_save(null,
  '{"slug":"x","name":{"en":"X","ru":"Х"},"fee_individual":1,"fee_organization":1}'::jsonb, null) $$,
  'P0001', 'FORBIDDEN', 'an expert cannot create a category');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005', 'aal1');
set local role authenticated;
select throws_ok($$ select public.category_save(null,
  '{"slug":"x","name":{"en":"X","ru":"Х"},"fee_individual":1,"fee_organization":1}'::jsonb, null) $$,
  'P0001', 'FORBIDDEN', 'a super admin without MFA cannot create a category');
reset role;

-- create and validate
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ select public.category_save(null,
  '{"slug":"cc-test","name":{"en":"Test","ru":"Тест"},"fee_individual":1000,"fee_organization":5000,"currency":"usd","min_witnesses":1}'::jsonb,
  null) $$, 'super admin creates a category');
select is((select currency::text from public.record_categories where slug = 'cc-test'), 'USD', 'currency is stored upper-case');
select throws_ok($$ select public.category_save(null,
  '{"slug":"sport","name":{"en":"Dup","ru":"Дубль"},"fee_individual":1,"fee_organization":1}'::jsonb, null) $$,
  'P0001', 'SLUG_TAKEN', 'a used slug is refused');
select throws_ok($$ select public.category_save(null,
  '{"slug":"only-en","name":{"en":"Only"},"fee_individual":1,"fee_organization":1}'::jsonb, null) $$,
  'P0001', 'TRANSLATION_MISSING', 'a name without Russian is refused');
select throws_ok($$ select public.category_save((select id from public.record_categories where slug = 'cc-test'),
  '{"name":{"en":"T2","ru":"Т2"},"fee_individual":1,"fee_organization":1}'::jsonb, '2000-01-01'::timestamptz) $$,
  'P0001', 'CONFLICT', 'a stale updated_at is a conflict');

-- evidence matrix
select throws_ok($$ select public.category_requirements_replace(id,
  '[{"evidence_type":"video","min_count":1,"required":true},{"evidence_type":"video","min_count":2,"required":false}]'::jsonb,
  updated_at) from public.record_categories where slug = 'cc-test' $$,
  'P0001', 'DUPLICATE_EVIDENCE_TYPE', 'a type may appear once');
select lives_ok($$ select public.category_requirements_replace(id,
  '[{"evidence_type":"photo","min_count":2,"required":true,"description":{"en":"Photos","ru":"Фото"}}]'::jsonb,
  updated_at) from public.record_categories where slug = 'cc-test' $$, 'matrix is replaced');
select is((select count(*)::int from public.category_requirements r
           join public.record_categories c on c.id = r.category_id where c.slug = 'cc-test'), 1,
  'the matrix holds exactly the new rows');
reset role;

-- a draft on the category, then switch it off
insert into public.applications (id, applicant_id, category_id, title, country_code, status)
values ('33000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        (select id from public.record_categories where slug = 'cc-test'), 'Draft on test', 'KZ', 'draft');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select is(public.category_drafts_count((select id from public.record_categories where slug = 'cc-test')), 1,
  'one draft uses the category');
select lives_ok($$ select public.category_save(id, jsonb_build_object(
    'name', name, 'description', description, 'fee_individual', fee_individual, 'fee_organization', fee_organization,
    'currency', currency, 'min_witnesses', min_witnesses, 'active', false), updated_at)
  from public.record_categories where slug = 'cc-test' $$, 'super admin switches the category off');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000a', 'aal1');
set local role authenticated;
select is((select name ->> 'en' from public.record_categories where slug = 'cc-test'), 'Test',
  'the draft owner still reads the switched-off category');
select is((select count(*)::int from public.category_requirements r
           join public.record_categories c on c.id = r.category_id where c.slug = 'cc-test'), 1,
  '... and its requirements');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000b', 'aal1');
set local role authenticated;
select is((select count(*)::int from public.record_categories where slug = 'cc-test'), 0,
  'another user does not see it');
reset role;

-- countries
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ insert into public.countries (code, name) values ('VA', '{"en":"Vatican City","ru":"Ватикан"}') $$,
  'super admin adds a country');
select throws_ok($$ update public.countries set code = 'VX' where code = 'VA' $$, '42501', null,
  'a country code cannot change');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ insert into public.countries (code, name) values ('DE', '{"en":"Germany","ru":"Германия"}') $$,
  '42501', null, 'an expert cannot add a country');
reset role;

-- audit
select is((select count(*)::int from public.audit_log
           where entity = 'countries' and entity_id = 'VA' and actor_id = '00000000-0000-0000-0000-000000000005'), 1,
  'a country insert is audited under its code');
select ok(exists (select 1 from public.audit_log where entity = 'record_categories' and action = 'insert'
                  and actor_id = '00000000-0000-0000-0000-000000000005'), 'a category insert is audited');

select * from finish();
rollback;
