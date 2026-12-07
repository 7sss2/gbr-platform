begin;
create extension if not exists pgtap with schema extensions;
select plan(5);
alter table public.staff_roles drop constraint staff_roles_admin_only; -- old-flow test: needs the retired staff roles (rolled back with the test)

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

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000e'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000e', 'expert');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, assigned_expert_id)
values ('32000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Message answer', 'KZ', 'under_review',
        '00000000-0000-0000-0000-00000000000e'),
       ('32000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'File answer', 'KZ', 'under_review',
        '00000000-0000-0000-0000-00000000000e');

select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select public.request_additional_evidence('32000000-0000-0000-0000-000000000001', 'Explain the timing', null);
select public.request_additional_evidence('32000000-0000-0000-0000-000000000002', 'Upload the uncut video', null);
reset role;

-- no response yet
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.transition_application('32000000-0000-0000-0000-000000000001', 'under_review') $$,
  'P0001', 'RESPONSE_REQUIRED', 'empty resubmission is refused');

-- answering with a message is enough
insert into public.messages (application_id, body)
  values ('32000000-0000-0000-0000-000000000001', 'The clock was started by the referee.');
select lives_ok($$ select public.transition_application('32000000-0000-0000-0000-000000000001', 'under_review') $$,
  'resubmission after a message');
reset role;

-- answering with a new evidence version is enough
insert into public.evidence_files (id, application_id, evidence_type, created_by)
  values ('42000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000002', 'video',
          '00000000-0000-0000-0000-00000000000a');
insert into public.evidence_versions (evidence_file_id, version, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
  values ('42000000-0000-0000-0000-000000000001', 1, 'a/32000000/uncut.mp4', 'uncut.mp4', 'video/mp4', 1024,
          repeat('a', 64), '00000000-0000-0000-0000-00000000000a');
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ select public.transition_application('32000000-0000-0000-0000-000000000002', 'under_review') $$,
  'resubmission after a new file');
reset role;

select is((select count(*)::int from public.applications
           where id in ('32000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000002')
             and status = 'under_review'), 2, 'both cases back in review');
select is((select count(*)::int from public.evidence_requests where resolved_at is null), 0, 'requests resolved');

select * from finish();
rollback;
