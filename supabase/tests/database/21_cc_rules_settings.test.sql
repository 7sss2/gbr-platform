begin;
create extension if not exists pgtap with schema extensions;
select plan(21);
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
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-000000000005',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000a'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000005', 'super_admin'),
  ('00000000-0000-0000-0000-00000000000e', 'expert');

-- rules
select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select public.rule_version_save(null, '2.0', '{"en":"Rules"}') $$,
  'P0001', 'FORBIDDEN', 'an expert cannot write rules');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ select public.rule_version_save(null, '2.0', '{"en":"Rules v2"}') $$, 'super admin creates a draft');
select throws_ok($$ select public.rule_version_save(null, '1.0', '{"en":"x"}') $$,
  'P0001', 'VERSION_TAKEN', 'a used version number is refused');
select throws_ok($$ select public.rule_version_publish((select id from public.rule_versions where version = '2.0')) $$,
  'P0001', 'RULES_TEXT_MISSING', 'publishing needs the Russian text');
select lives_ok($$ select public.rule_version_save((select id from public.rule_versions where version = '2.0'), '2.0',
  '{"en":"Rules v2","ru":"Правила v2"}') $$, 'the draft is updated');
reset role;

insert into public.applications (id, applicant_id, category_id, title, country_code, status, rules_version_id, rules_accepted_at)
values ('33000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Draft with rules', 'KZ', 'draft',
        (select id from public.rule_versions where version = '1.0'), now());

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select is(public.rule_drafts_affected(), 1, 'one draft has accepted rules');
select is(public.rule_version_publish((select id from public.rule_versions where version = '2.0')), 1,
  'publish reports the drafts that must re-accept');
select throws_ok($$ select public.rule_version_save((select id from public.rule_versions where version = '2.0'), '2.0',
  '{"en":"changed","ru":"изменено"}') $$, 'P0001', 'IMMUTABLE_ROW', 'a published version cannot be edited');
select lives_ok($$ select public.rule_version_save(null, '3.0', '{"en":"Draft three"}') $$, 'another draft');
select is((select count(*)::int from public.rule_versions where published_at is null), 1, 'super admin sees drafts');
reset role;

select throws_ok($$ update public.rule_versions set body = '{"en":"x","ru":"x"}' where version = '2.0' $$,
  'P0001', 'IMMUTABLE_ROW', 'not even the owner role can edit a published version');

select pg_temp.login('00000000-0000-0000-0000-00000000000a', 'aal1');
set local role authenticated;
select is((select count(*)::int from public.rule_versions where published_at is null), 0,
  'an applicant does not see drafts');
reset role;

-- settings
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ select public.settings_update('support_email', '"help@gbr.example"') $$, 'support e-mail is updated');
select throws_ok($$ select public.settings_update('support_email', '"not-an-email"') $$,
  'P0001', 'BAD_FORMAT', 'an invalid e-mail is refused');
select throws_ok($$ select public.settings_update('stripe_key', '"x"') $$,
  'P0001', 'SETTING_UNKNOWN', 'unknown keys are refused');
select throws_ok($$ select public.settings_update('record_id_format', '"GBR-{YYYY}-{SEQ6}"') $$,
  'P0001', 'BAD_FORMAT', 'a Record ID format needs {CC}');
select lives_ok($$ select public.settings_update('certificate_number_format', '"GBR-CERT-{YYYY}-{SEQ5}"') $$,
  'a valid certificate format is saved while no record exists');
select is((public.admin_settings() ->> 'formats_locked')::boolean, false, 'formats are open without records');
reset role;

insert into public.records (record_id, application_id, public_title, holder_name)
values ('GBR-WR-2026-KZ-000001', '33000000-0000-0000-0000-000000000002', '{"en":"x"}', 'Holder');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$ select public.settings_update('record_id_format', '"GBR-{YYYY}-{CC}-{SEQ6}"') $$,
  'P0001', 'FORMAT_LOCKED', 'formats lock once a record exists');
select is((public.admin_settings() ->> 'formats_locked')::boolean, true, 'admin_settings reports the lock');
reset role;

select is((select count(*)::int from public.audit_log where entity = 'settings' and entity_id = 'support_email'
           and actor_id = '00000000-0000-0000-0000-000000000005'), 1, 'the settings change is audited');

select * from finish();
rollback;
