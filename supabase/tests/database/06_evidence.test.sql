begin;
create extension if not exists pgtap with schema extensions;
select plan(35);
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
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

create or replace function pg_temp.rows_changed(q text) returns int
language plpgsql as $$
declare n int;
begin execute q; get diagnostics n = row_count; return n; end $$;
grant execute on function pg_temp.rows_changed(text) to public;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'f@test.local'),
  ('00000000-0000-0000-0000-000000000001', 'o@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000b',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-00000000000f',
  '00000000-0000-0000-0000-000000000001'
]::uuid[]) u;
insert into public.staff_roles (user_id, role, country_code) values
  ('00000000-0000-0000-0000-00000000000e', 'expert', null),
  ('00000000-0000-0000-0000-00000000000f', 'expert', null),
  ('00000000-0000-0000-0000-000000000001', 'country_officer', 'KZ');
insert into public.applications (id, applicant_id, category_id, title, country_code)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ');

-- applicant adds an evidence item to own draft
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$
  insert into public.evidence_files (id, application_id, evidence_type, title)
  values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'video', 'Full attempt')
$$, 'applicant adds evidence to own draft');
select matches((select evidence_number from public.evidence_files where id = '40000000-0000-0000-0000-000000000001'),
  '^EV-\d{8}$', 'evidence number assigned');
select throws_ok($$
  insert into public.evidence_versions (evidence_file_id, version, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
  values ('40000000-0000-0000-0000-000000000001', 1, 'x', 'x.mp4', 'video/mp4', 1, repeat('a', 64), auth.uid())
$$, '42501', null, 'applicant cannot write versions directly');
select lives_ok($$
  insert into storage.objects (bucket_id, name, owner)
  values ('evidence', '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-attempt.mp4', auth.uid())
$$, 'applicant uploads object under own application');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select throws_ok($$
  insert into public.evidence_files (application_id, evidence_type) values ('30000000-0000-0000-0000-000000000001', 'photo')
$$, '42501', null, 'other applicant cannot add evidence');
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner)
  values ('evidence', '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/evil.mp4', auth.uid())
$$, '42501', null, 'other applicant cannot upload into foreign case');
select is((select count(*)::int from storage.objects where bucket_id = 'evidence'), 0,
  'other applicant cannot see foreign objects');
reset role;

-- the finalised second object exists in storage (as the upload flow would leave it)
insert into storage.objects (bucket_id, name, owner)
values ('evidence', '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r2-attempt.mp4',
        '00000000-0000-0000-0000-00000000000a');

-- authenticated cannot call the registration function
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-attempt.mp4',
  'attempt.mp4', 'video/mp4', 1, repeat('a', 64), auth.uid()) $$,
  '42501', null, 'authenticated cannot register versions');
reset role;

-- system registers versions
select pg_temp.as_service();
set local role service_role;
select is((public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-attempt.mp4',
  'attempt.mp4', 'video/mp4', 1048576, repeat('a', 64), '00000000-0000-0000-0000-00000000000a')).version,
  1, 'first version is 1');
select is((public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r2-attempt.mp4',
  'attempt.mp4', 'video/mp4', 2097152, repeat('b', 64), '00000000-0000-0000-0000-00000000000a')).version,
  2, 'replacement becomes version 2');
reset role;
select is(
  (select v.version from public.evidence_files f join public.evidence_versions v on v.id = f.current_version_id
   where f.id = '40000000-0000-0000-0000-000000000001'),
  2, 'current version points at latest');
select throws_ok($$ update public.evidence_versions set sha256 = repeat('c', 64) $$,
  'P0001', 'IMMUTABLE_ROW', 'versions are immutable');

-- registration validates the path
select pg_temp.as_service();
set local role service_role;
select throws_ok($$ select public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000002/40000000-0000-0000-0000-000000000001/r9-x.mp4',
  'x.mp4', 'video/mp4', 1, repeat('e', 64), '00000000-0000-0000-0000-00000000000a') $$,
  'P0001', 'EVIDENCE_PATH_INVALID', 'path from another case rejected');
select throws_ok($$ select public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/missing.mp4',
  'x.mp4', 'video/mp4', 1, repeat('e', 64), '00000000-0000-0000-0000-00000000000a') $$,
  'P0001', 'EVIDENCE_PATH_INVALID', 'non-existent object rejected');
reset role;

-- case goes under review: evidence locked for the applicant
update public.applications set status = 'under_review', assigned_expert_id = '00000000-0000-0000-0000-00000000000e'
where id = '30000000-0000-0000-0000-000000000001';
select pg_temp.as_service();
set local role service_role;
select throws_ok($$ select public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  'p3', 'x.mp4', 'video/mp4', 1, repeat('d', 64), '00000000-0000-0000-0000-00000000000a') $$,
  'P0001', 'EVIDENCE_LOCKED', 'no new versions while under review');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner)
  values ('evidence', '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/late.mp4', auth.uid())
$$, '42501', null, 'applicant cannot upload while under review');
select is(pg_temp.rows_changed($$update storage.objects set name = name || 'x' where bucket_id = 'evidence'$$),
  0, 'applicant cannot update storage objects');
-- Supabase's storage.protect_delete trigger rejects any direct SQL delete (before RLS is even consulted);
-- the evidence bucket additionally has no delete policy.
select throws_ok($$delete from storage.objects where bucket_id = 'evidence'$$, null,
  'Direct deletion from storage tables is not allowed. Use the Storage API instead.',
  'applicant cannot delete storage objects');
select throws_ok($$ insert into public.evidence_comments (evidence_file_id, body)
  values ('40000000-0000-0000-0000-000000000001', 'sneaky') $$, '42501', null, 'applicant cannot comment');
update public.evidence_files set status = 'accepted' where id = '40000000-0000-0000-0000-000000000001';
reset role;
select is((select status::text from public.evidence_files where id = '40000000-0000-0000-0000-000000000001'),
  'uploaded', 'applicant cannot accept own evidence');

select is((select count(*)::int from storage.objects where bucket_id = 'evidence'
  and name like '%/r1-attempt.mp4'), 1, 'object still present after attempted update/delete');

-- unassigned expert cannot change status
select pg_temp.login('00000000-0000-0000-0000-00000000000f', 'aal2');
set local role authenticated;
update public.evidence_files set status = 'rejected' where id = '40000000-0000-0000-0000-000000000001';
reset role;
select is((select status::text from public.evidence_files where id = '40000000-0000-0000-0000-000000000001'),
  'uploaded', 'unassigned expert cannot change evidence status');

-- country officer reads the KZ case but cannot assess it
select pg_temp.login('00000000-0000-0000-0000-000000000001', 'aal2');
set local role authenticated;
update public.evidence_files set status = 'rejected' where id = '40000000-0000-0000-0000-000000000001';
select throws_ok($$ insert into public.evidence_comments (evidence_file_id, body)
  values ('40000000-0000-0000-0000-000000000001', 'officer note') $$, '42501', null,
  'country officer cannot comment on evidence');
reset role;
select is((select status::text from public.evidence_files where id = '40000000-0000-0000-0000-000000000001'),
  'uploaded', 'country officer cannot change evidence status');

-- assigned expert reviews
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select lives_ok($$ update public.evidence_files set status = 'accepted' where id = '40000000-0000-0000-0000-000000000001' $$,
  'expert accepts evidence');
select lives_ok($$ insert into public.evidence_comments (evidence_file_id, body)
  values ('40000000-0000-0000-0000-000000000001', 'Timer visible throughout') $$, 'expert comments');
reset role;
select is((select status::text from public.evidence_files where id = '40000000-0000-0000-0000-000000000001'),
  'accepted', 'status updated by expert');

-- once decided, the assigned expert can no longer change evidence status
update public.applications set status = 'approved' where id = '30000000-0000-0000-0000-000000000001';
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
update public.evidence_files set status = 'rejected' where id = '40000000-0000-0000-0000-000000000001';
reset role;
select is((select status::text from public.evidence_files where id = '40000000-0000-0000-0000-000000000001'),
  'accepted', 'assigned expert cannot change evidence status after approval');

-- deletion / truncate guards (superuser)
select throws_ok($$ delete from public.applications where id = '30000000-0000-0000-0000-000000000001' $$,
  'P0001', 'IMMUTABLE_ROW', 'non-draft application cannot be deleted');
select throws_ok($$ delete from public.evidence_files where id = '40000000-0000-0000-0000-000000000001' $$,
  'P0001', 'IMMUTABLE_ROW', 'evidence of non-draft application cannot be deleted');
set constraints all immediate;
select throws_ok($$ truncate public.evidence_versions cascade $$, 'P0001', 'IMMUTABLE_ROW',
  'versions cannot be truncated (plain truncate is also blocked by the FK from evidence_files)');

insert into public.applications (id, applicant_id, category_id, title, country_code)
values ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Draft to delete', 'KZ');
insert into public.evidence_files (id, application_id, evidence_type, title, created_by)
values ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'video', 'tmp',
        '00000000-0000-0000-0000-00000000000a');
insert into public.evidence_versions (evidence_file_id, version, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
values ('40000000-0000-0000-0000-000000000002', 1, 'draft-path', 'd.mp4', 'video/mp4', 1, repeat('a', 64),
        '00000000-0000-0000-0000-00000000000a');
select lives_ok($$ delete from public.applications where id = '30000000-0000-0000-0000-000000000002' $$,
  'draft application deletion cascades to evidence and versions');
select is((select count(*)::int from public.evidence_versions where evidence_file_id = '40000000-0000-0000-0000-000000000002'),
  0, 'cascade removed draft versions');

-- evidence numbers widen instead of truncating
select setval('public.evidence_number_seq', 99999999) is not null as seq_set \gset
insert into public.applications (id, applicant_id, category_id, title, country_code)
values ('30000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Numbering', 'KZ');
insert into public.evidence_files (id, application_id, evidence_type, created_by)
values ('40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000003', 'photo',
        '00000000-0000-0000-0000-00000000000a');
select is((select evidence_number from public.evidence_files where id = '40000000-0000-0000-0000-000000000003'),
  'EV-100000000', 'evidence number widens past 8 digits');

-- an evidence item without any uploaded version cannot be accepted
update public.applications set status = 'under_review', assigned_expert_id = '00000000-0000-0000-0000-00000000000e'
where id = '30000000-0000-0000-0000-000000000003';
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select throws_ok($$ update public.evidence_files set status = 'accepted'
  where id = '40000000-0000-0000-0000-000000000003' $$, '42501', null,
  'evidence without a version cannot be accepted');
reset role;

select * from finish();
rollback;
