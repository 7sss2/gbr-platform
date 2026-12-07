begin;
create extension if not exists pgtap with schema extensions;
select plan(46);
alter table public.staff_roles drop constraint staff_roles_admin_only; -- old-flow test: needs the retired staff roles (rolled back with the test)

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

create or replace function pg_temp.consent(uid uuid) returns void
language sql as $$
  insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
  values ('user', uid, 'pd_processing', public.current_policy_version(), now());
$$;

create or replace function pg_temp.logout() returns void
language sql as $$
  select set_config('request.jwt.claims', '', true);
$$;

-- U: applicant, E: expert, M: committee member, S: sign-up while an unconsented user is "logged in"
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'u@test.local', '{"full_name":"X","locale":"ru"}'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local', '{}'),
  ('00000000-0000-0000-0000-00000000000c', 'm@test.local', '{}'),
  ('00000000-0000-0000-0000-00000000000f', 'k@test.local', '{}');
insert into public.staff_roles (user_id, role, country_code) values
  ('00000000-0000-0000-0000-00000000000e', 'expert', null),
  ('00000000-0000-0000-0000-00000000000c', 'committee', null),
  ('00000000-0000-0000-0000-00000000000f', 'country_officer', 'KZ');

-- fixtures written as postgres without claims (not gated)
insert into public.organizations (id, owner_id, name) values
  ('40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Org One');
insert into public.applications (id, applicant_id, category_id, title, country_code, status) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ', 'under_review');
insert into public.evidence_files (id, application_id, evidence_type, created_by) values
  ('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'video',
   '00000000-0000-0000-0000-00000000000a');
insert into public.applications (id, applicant_id, category_id, title, country_code, status) values
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Draft case', 'KZ', 'draft');
insert into public.evidence_files (id, application_id, evidence_type, created_by) values
  ('50000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'video',
   '00000000-0000-0000-0000-00000000000a');
insert into public.witnesses (id, application_id, full_name, email) values
  ('60000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Witness One', 'w1@test.local');

-- sign-up: the profile is created, the name from metadata is not copied
select ok(exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-00000000000a'),
  'sign-up creates a profile');
select is((select full_name from public.profiles where id = '00000000-0000-0000-0000-00000000000a'), null,
  'sign-up does not copy full_name from metadata');
select is((select locale from public.profiles where id = '00000000-0000-0000-0000-00000000000a'), 'ru',
  'sign-up still copies locale');
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
select lives_ok($$ insert into auth.users (id, email, raw_user_meta_data)
  values ('00000000-0000-0000-0000-000000000005', 's@test.local', '{"full_name":"Y"}') $$,
  'sign-up trigger is not gated even with an unconsented user in the claims');
select pg_temp.logout();

-- U without consent, as the real authenticated role
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ update public.profiles set full_name = 'Applicant U' where id = auth.uid() $$,
  'P0001', 'CONSENT_REQUIRED', 'profiles: full_name update needs consent');
select throws_ok($$ update public.profiles set phone = '+77010000000' where id = auth.uid() $$,
  'P0001', 'CONSENT_REQUIRED', 'profiles: phone update needs consent');
select throws_ok($$ update public.profiles set country_code = 'KZ' where id = auth.uid() $$,
  'P0001', 'CONSENT_REQUIRED', 'profiles: country_code update needs consent');
select lives_ok($$ update public.profiles set locale = 'en' where id = auth.uid() $$,
  'profiles: locale-only update is allowed without consent');
select throws_ok($$ insert into public.applications (category_id, title)
  values ('20000000-0000-0000-0000-000000000001', 'Draft') $$,
  'P0001', 'CONSENT_REQUIRED', 'applications: insert needs consent');
select throws_ok($$ insert into public.organizations (name) values ('Org Two') $$,
  'P0001', 'CONSENT_REQUIRED', 'organizations: insert needs consent');
select throws_ok($$ insert into storage.objects (bucket_id, name, owner)
  values ('evidence', '30000000-0000-0000-0000-000000000002/50000000-0000-0000-0000-000000000002/a.mp4', auth.uid()) $$,
  '42501', null, 'storage: evidence upload into own draft needs consent');
reset role;

-- the trigger itself on every gated table (postgres with U's claims: no RLS, auth.role() = authenticated)
select throws_ok($$ update public.organizations set name = 'Org One renamed'
  where id = '40000000-0000-0000-0000-000000000001' $$,
  'P0001', 'CONSENT_REQUIRED', 'organizations: update needs consent');
select throws_ok($$ update public.applications set title = 'Renamed'
  where id = '30000000-0000-0000-0000-000000000001' $$,
  'P0001', 'CONSENT_REQUIRED', 'applications: update needs consent');
select throws_ok($$ insert into public.witnesses (application_id, full_name, email)
  values ('30000000-0000-0000-0000-000000000001', 'Witness Two', 'w2@test.local') $$,
  'P0001', 'CONSENT_REQUIRED', 'witnesses: insert needs consent');
select throws_ok($$ update public.witnesses set phone = '+77010000001'
  where id = '60000000-0000-0000-0000-000000000001' $$,
  'P0001', 'CONSENT_REQUIRED', 'witnesses: update needs consent');
select throws_ok($$ insert into public.evidence_files (application_id, evidence_type)
  values ('30000000-0000-0000-0000-000000000001', 'photo') $$,
  'P0001', 'CONSENT_REQUIRED', 'evidence_files: insert needs consent');
select throws_ok($$ insert into public.messages (application_id, body)
  values ('30000000-0000-0000-0000-000000000001', 'Hello') $$,
  'P0001', 'CONSENT_REQUIRED', 'messages: insert needs consent');
select throws_ok($$ insert into public.appeals (application_id, reason)
  values ('30000000-0000-0000-0000-000000000001', 'Please reconsider') $$,
  'P0001', 'CONSENT_REQUIRED', 'appeals: insert needs consent');
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
select throws_ok($$ insert into public.evidence_comments (evidence_file_id, body)
  values ('50000000-0000-0000-0000-000000000001', 'Blurry') $$,
  'P0001', 'CONSENT_REQUIRED', 'evidence_comments: insert needs consent');
select pg_temp.login('00000000-0000-0000-0000-00000000000c', 'aal2');
select throws_ok($$ insert into public.committee_reviews (application_id, vote)
  values ('30000000-0000-0000-0000-000000000001', 'approve') $$,
  'P0001', 'CONSENT_REQUIRED', 'committee_reviews: insert needs consent');

-- staff without consent lose their roles
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select is(public.has_role('expert'), false, 'expert role inactive without consent');
select is(public.is_staff(), false, 'is_staff false without consent');
select lives_ok($$ select public.consent_give('pd_processing', public.current_policy_version()) $$,
  'expert gives consent');
select is(public.has_role('expert'), true, 'expert role active with consent');
select is(public.is_staff(), true, 'is_staff true with consent');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000f', 'aal2');
set local role authenticated;
select is(public.has_country_access('KZ'), false, 'country access inactive without consent');
select lives_ok($$ select public.consent_give('pd_processing', public.current_policy_version()) $$,
  'country officer gives consent');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000f', 'aal2');
set local role authenticated;
select is(public.has_country_access('KZ'), true, 'country access active with consent');
reset role;

-- U gives consent: the same writes live
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ select public.consent_give('pd_processing', public.current_policy_version()) $$,
  'applicant gives consent');
select lives_ok($$ update public.profiles set full_name = 'Applicant U' where id = auth.uid() $$,
  'profiles: full_name update with consent');
select lives_ok($$ insert into public.applications (category_id, title)
  values ('20000000-0000-0000-0000-000000000001', 'Draft') $$,
  'applications: insert with consent');
select lives_ok($$ insert into public.organizations (name) values ('Org Two') $$,
  'organizations: insert with consent');
select lives_ok($$ insert into storage.objects (bucket_id, name, owner)
  values ('evidence', '30000000-0000-0000-0000-000000000002/50000000-0000-0000-0000-000000000002/a.mp4', auth.uid()) $$,
  'storage: evidence upload into own draft with consent');
reset role;
select lives_ok($$ update public.organizations set name = 'Org One renamed'
  where id = '40000000-0000-0000-0000-000000000001' $$, 'organizations: update with consent');
select lives_ok($$ update public.applications set title = 'Renamed'
  where id = '30000000-0000-0000-0000-000000000001' $$, 'applications: update with consent');
select lives_ok($$ insert into public.witnesses (application_id, full_name, email)
  values ('30000000-0000-0000-0000-000000000001', 'Witness Two', 'w2@test.local') $$,
  'witnesses: insert with consent');
select lives_ok($$ update public.witnesses set phone = '+77010000001'
  where id = '60000000-0000-0000-0000-000000000001' $$, 'witnesses: update with consent');
select lives_ok($$ insert into public.evidence_files (application_id, evidence_type)
  values ('30000000-0000-0000-0000-000000000001', 'photo') $$, 'evidence_files: insert with consent');
select lives_ok($$ insert into public.messages (application_id, body)
  values ('30000000-0000-0000-0000-000000000001', 'Hello') $$, 'messages: insert with consent');
select lives_ok($$ insert into public.appeals (application_id, reason)
  values ('30000000-0000-0000-0000-000000000001', 'Please reconsider') $$, 'appeals: insert with consent');
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
select lives_ok($$ insert into public.evidence_comments (evidence_file_id, body)
  values ('50000000-0000-0000-0000-000000000001', 'Blurry') $$, 'evidence_comments: insert with consent');
select pg_temp.logout();
select pg_temp.consent('00000000-0000-0000-0000-00000000000c');
select pg_temp.login('00000000-0000-0000-0000-00000000000c', 'aal2');
select lives_ok($$ insert into public.committee_reviews (application_id, vote)
  values ('30000000-0000-0000-0000-000000000001', 'approve') $$, 'committee_reviews: insert with consent');

-- a new policy version blocks again until the user accepts it
select pg_temp.logout();
insert into public.policy_versions (version, url, sha256) values ('2099-01-01-v2', 'https://example.org/privacy', 'abc');
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ insert into public.applications (category_id, title)
  values ('20000000-0000-0000-0000-000000000001', 'Draft 2') $$,
  'P0001', 'CONSENT_REQUIRED', 'new policy version: insert refused again');
select lives_ok($$ select public.consent_give('pd_processing', '2099-01-01-v2') $$, 'accepts the new version');
select lives_ok($$ insert into public.applications (category_id, title)
  values ('20000000-0000-0000-0000-000000000001', 'Draft 2') $$,
  'new policy version: insert lives after accepting');
reset role;

-- service role is not gated (S never gave consent)
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select lives_ok($$ insert into public.applications (applicant_id, category_id, title)
  values ('00000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000001', 'By service') $$,
  'service role inserts an application for an unconsented user');
reset role;

select * from finish();
rollback;
