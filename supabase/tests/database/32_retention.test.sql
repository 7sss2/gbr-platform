begin;
create extension if not exists pgtap with schema extensions;
select plan(81);
alter table public.staff_roles drop constraint staff_roles_admin_only; -- old-flow test: needs the retired staff roles (rolled back with the test)

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

-- A applicant, E expert, S super admin
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-000000000005', 's@test.local');
insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
select 'user', u, 'pd_processing', public.current_policy_version(), now()
from unnest(array['00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000005']::uuid[]) u;
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-000000000005', 'super_admin');

-- Applications. Time travel: set_updated_at() fires on update only, so the past timestamp is inserted.
--   1 rejected 13 months, no appeal          -> due
--   2 rejected 11 months                     -> kept
--   3 in appeal (status appeal) 13 months    -> kept
--   4 rejected 13 months with an open appeal -> kept
--   5 certified 5 years, record verified     -> kept
--   6 certified 5 years, record cancelled    -> kept
--   7 withdrawn 13 months                    -> due
--   8 draft 7 months                         -> deleted
--   9 draft 5 months                         -> kept
--   a draft 7 months with a payment          -> kept, no error
--   b rejected 2 months                      -> due only with rejected_months = 1
--   c rejected 13 months, appeal filed after the listing -> listed, then skipped with its rows kept
--   d draft 7 months without evidence         -> listed with a null path, deleted
insert into public.applications (id, applicant_id, category_id, title, country_code, status, submitted_at, updated_at)
select ('32000000-0000-0000-0000-00000000000' || k)::uuid, '00000000-0000-0000-0000-00000000000a',
       '20000000-0000-0000-0000-000000000001', 'Case ' || k, 'KZ', s::public.application_status,
       case when s = 'draft' or (s = 'withdrawn') then null else now() - age end, now() - age
from (values
  ('1', 'rejected', interval '13 months'),
  ('2', 'rejected', interval '11 months'),
  ('3', 'appeal', interval '13 months'),
  ('4', 'rejected', interval '13 months'),
  ('5', 'certified', interval '5 years'),
  ('6', 'certified', interval '5 years'),
  ('7', 'withdrawn', interval '13 months'),
  ('8', 'draft', interval '7 months'),
  ('9', 'draft', interval '5 months'),
  ('a', 'draft', interval '7 months'),
  ('b', 'rejected', interval '2 months'),
  ('c', 'rejected', interval '13 months'),
  ('d', 'draft', interval '7 months')
) v(k, s, age);

insert into public.appeals (application_id, reason, status) values
  ('32000000-0000-0000-0000-000000000003', 'Please look again', 'open'),
  ('32000000-0000-0000-0000-000000000004', 'Please look again', 'open');
insert into public.records (record_id, application_id, public_title, holder_name, status) values
  ('GBR-WR-2021-KZ-000005', '32000000-0000-0000-0000-000000000005', '{"en":"Five"}', 'Holder', 'verified'),
  ('GBR-WR-2021-KZ-000006', '32000000-0000-0000-0000-000000000006', '{"en":"Six"}', 'Holder', 'cancelled');
insert into public.payments (application_id, amount, currency, stripe_session_id) values
  ('32000000-0000-0000-0000-000000000001', 15000, 'USD', 'cs_test_retention_1'),
  ('32000000-0000-0000-0000-00000000000a', 15000, 'USD', 'cs_test_retention_a');

-- every application gets one evidence file with one version, a comment, a message and a witness
insert into public.evidence_files (id, application_id, evidence_type, created_by, created_at, updated_at)
select ('52000000-0000-0000-0000-00000000000' || k)::uuid, a.id, 'photo', '00000000-0000-0000-0000-00000000000a',
       a.updated_at, a.updated_at
from unnest(array['1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c']) k
join public.applications a on a.id = ('32000000-0000-0000-0000-00000000000' || k)::uuid;
insert into public.evidence_versions (evidence_file_id, version, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
select ('52000000-0000-0000-0000-00000000000' || k)::uuid, 1, 'path-' || k || '/p.jpg', 'p.jpg', 'image/jpeg', 3,
       repeat('a', 64), '00000000-0000-0000-0000-00000000000a'
from unnest(array['1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c']) k;
insert into public.evidence_comments (evidence_file_id, author_id, body)
select ('52000000-0000-0000-0000-00000000000' || k)::uuid, '00000000-0000-0000-0000-00000000000e', 'Blurry'
from unnest(array['1', '2', '5', '7']) k;
insert into public.messages (application_id, sender_id, body)
select ('32000000-0000-0000-0000-00000000000' || k)::uuid, '00000000-0000-0000-0000-00000000000a', 'Hello'
from unnest(array['1', '2', '5', '7']) k;
insert into public.witnesses (id, application_id, full_name, email, phone, status)
select ('62000000-0000-0000-0000-00000000000' || k)::uuid, ('32000000-0000-0000-0000-00000000000' || k)::uuid,
       'Witness ' || k, 'witness' || k || '@test.local', '+7701000000' || k, 'verified'
from unnest(array['1', '2', '3', '5', '7']) k;
insert into public.witness_statements (witness_id, witness_name, witness_email, statement, confirmed_presence, id_last4, ip, user_agent, signed_at)
select ('62000000-0000-0000-0000-00000000000' || k)::uuid, 'Witness ' || k, 'witness' || k || '@test.local',
       'I saw it', true, '1234', ('10.0.0.' || k)::inet, 'UA', now() - age
from (values ('1', interval '13 months'), ('2', interval '11 months'), ('5', interval '13 months')) v(k, age);

-- ip retention fixtures
insert into public.audit_log (action, entity, ip, created_at) values
  ('test_ip_old', 'test', '10.1.0.1', now() - interval '13 months'),
  ('test_ip_new', 'test', '10.1.0.2', now() - interval '11 months');
insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at, ip) values
  ('user', '00000000-0000-0000-0000-00000000000e', 'public_registry', public.current_policy_version(),
   now() - interval '13 months', '10.2.0.1'),
  ('user', '00000000-0000-0000-0000-00000000000e', 'pd_processing', public.current_policy_version(),
   now() - interval '11 months', '10.2.0.2');
insert into public.notifications (user_id, type, created_at) values
  ('00000000-0000-0000-0000-00000000000a', 'test_old', now() - interval '91 days'),
  ('00000000-0000-0000-0000-00000000000a', 'test_new', now() - interval '89 days');
insert into public.expert_reviews (application_id, expert_id, assessment, recommendation) values
  ('32000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-00000000000e', 'Fine', 'approve');

-- settings
select is(public.retention_settings(),
  '{"rejected_months":12,"draft_months":6,"ip_months":12,"notifications_days":90}'::jsonb,
  'seeded defaults');

-- due files
select is((select array_agg(path order by path) from public.retention_due_files() where path is not null),
  array['path-1/p.jpg', 'path-7/p.jpg', 'path-8/p.jpg', 'path-c/p.jpg'],
  'due: rejected 13 months, withdrawn 13 months, draft 7 months');
select is((select array_agg(application_id::text order by application_id) from public.retention_due_files()),
  array['32000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000007',
        '32000000-0000-0000-0000-000000000008', '32000000-0000-0000-0000-00000000000c',
        '32000000-0000-0000-0000-00000000000d'],
  'one row per path, with its application id');
select is((select path from public.retention_due_files() where application_id = '32000000-0000-0000-0000-00000000000d'),
  null, 'an application without evidence versions is listed with a null path');

-- guards hold without the flag
select throws_ok($$ update public.audit_log set ip = null where action = 'test_ip_old' $$,
  'P0001', 'IMMUTABLE_ROW', 'audit_log update without the flag is refused');
select throws_ok($$ delete from public.evidence_versions where storage_path = 'path-1/p.jpg' $$,
  'P0001', 'IMMUTABLE_ROW', 'evidence version delete without the flag is refused');
select throws_ok($$ delete from public.evidence_files where id = '52000000-0000-0000-0000-000000000001' $$,
  'P0001', 'IMMUTABLE_ROW', 'evidence file delete without the flag is refused');
select throws_ok($$ update public.witness_statements set statement = null
                    where witness_id = '62000000-0000-0000-0000-000000000001' $$,
  'P0001', 'IMMUTABLE_ROW', 'witness statement update without the flag is refused');

-- the flag only opens the row-level triggers of the tables retention touches
select set_config('gbr.retention', 'on', true);
select throws_ok($$ truncate public.audit_log $$, 'P0001', 'IMMUTABLE_ROW', 'truncate stays strict with the flag');
select throws_ok($$ update public.expert_reviews set assessment = 'x' $$,
  'P0001', 'IMMUTABLE_ROW', 'other insert-only tables stay strict with the flag');
select throws_ok($$ update public.evidence_versions set file_name = 'x' where storage_path = 'path-1/p.jpg' $$,
  'P0001', 'IMMUTABLE_ROW', 'evidence versions are still never updated');
select set_config('gbr.retention', '', true);

-- service role only
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.retention_apply('{}') $$, '42501', null, 'authenticated cannot run retention_apply');
select throws_ok($$ select * from public.retention_due_files() $$, '42501', null, 'authenticated cannot list due files');
select throws_ok($$ select public.retention_settings() $$, '42501', null, 'authenticated cannot read retention settings');
select throws_ok($$ select public.retention_dispatch() $$, '42501', null, 'authenticated cannot dispatch');
select throws_ok($$ update public.audit_log set ip = null $$, '42501', null, 'authenticated cannot update audit_log');
reset role;
select set_config('request.jwt.claims', '', true);

-- the listing the Edge Function works from
select set_config('test.ids', (select array_agg(distinct application_id)::text from public.retention_due_files()), true);

-- state changes after the listing: an appeal is filed on c; 2 and b become due (shorter period)
insert into public.appeals (application_id, reason, status)
values ('32000000-0000-0000-0000-00000000000c', 'Late appeal', 'open');
update public.applications set status = 'appeal' where id = '32000000-0000-0000-0000-00000000000c';
insert into public.settings (key, value) values ('retention', '{"rejected_months":1}')
on conflict (key) do update set value = excluded.value;
select is((select count(distinct application_id)::int from public.retention_due_files()
           where application_id in ('32000000-0000-0000-0000-000000000002', '32000000-0000-0000-0000-00000000000b')),
  2, '2 and b are due now, but were not listed');

-- run
set local role service_role;
select is(public.retention_apply(current_setting('test.ids')::uuid[]),
  '{"drafts":2,"rejected":2,"ips":3,"notifications":1,"requests":0,"skipped":1}'::jsonb, 'counts returned');
reset role;
update public.settings set value = '{"rejected_months":12,"draft_months":6,"ip_months":12,"notifications_days":90}'
where key = 'retention';

-- appeal filed after the listing: rows kept, reported as skipped
select is((select count(*)::int from public.evidence_versions where storage_path = 'path-c/p.jpg'), 1,
  'appealed after listing: evidence rows kept');
select is((select new_value -> 'skipped_ids' from public.audit_log where action = 'retention_run'),
  '["32000000-0000-0000-0000-00000000000c"]'::jsonb, 'appealed after listing: named in the audit row');
-- due after listing: not processed
select is((select count(*)::int from public.evidence_versions where storage_path in ('path-2/p.jpg', 'path-b/p.jpg')), 2,
  'due after the listing: not processed');

-- (a) rejected 13 months
select is((select count(*)::int from public.evidence_files where application_id = '32000000-0000-0000-0000-000000000001'),
  0, 'rejected: evidence files deleted');
select is((select count(*)::int from public.evidence_versions where storage_path = 'path-1/p.jpg'), 0, 'rejected: versions deleted');
select is((select count(*)::int from public.evidence_comments where evidence_file_id = '52000000-0000-0000-0000-000000000001'),
  0, 'rejected: comments deleted');
select is((select count(*)::int from public.messages where application_id = '32000000-0000-0000-0000-000000000001'),
  0, 'rejected: messages deleted');
select is((select row(full_name, email, phone)::text from public.witnesses where id = '62000000-0000-0000-0000-000000000001'),
  row('Removed', 'removed-62000000-0000-0000-0000-000000000001@deleted.invalid', null::text)::text, 'rejected: witness anonymised');
select is((select row(statement, witness_name, witness_email, id_last4, ip, user_agent)::text
           from public.witness_statements where witness_id = '62000000-0000-0000-0000-000000000001'),
  row(null::text, 'Removed', 'removed-62000000-0000-0000-0000-000000000001@deleted.invalid', null::text, null::inet, null::text)::text,
  'rejected: statement anonymised');
select ok(exists (select 1 from public.applications where id = '32000000-0000-0000-0000-000000000001'),
  'rejected: application row stays');
select ok(exists (select 1 from public.payments where application_id = '32000000-0000-0000-0000-000000000001'),
  'rejected: payment row stays');
select is((select count(*)::int from public.evidence_files where application_id = '32000000-0000-0000-0000-000000000007'),
  0, 'withdrawn 13 months: evidence deleted');
select is((select full_name from public.witnesses where id = '62000000-0000-0000-0000-000000000007'), 'Removed',
  'withdrawn 13 months: witness anonymised');
select is((select count(*)::int from public.audit_log
            where entity = 'witnesses' and action = 'update' and old_value is null and new_value is null), 2,
  'the anonymisation is audited without copying personal data into the snapshots');

-- kept
select is((select count(*)::int from public.evidence_versions v join public.evidence_files f on f.id = v.evidence_file_id
           where f.application_id in ('32000000-0000-0000-0000-000000000002', '32000000-0000-0000-0000-000000000003',
                                      '32000000-0000-0000-0000-000000000004', '32000000-0000-0000-0000-000000000005',
                                      '32000000-0000-0000-0000-000000000006', '32000000-0000-0000-0000-00000000000b')),
  6, 'rejected 11 months, appeal, open appeal, certified, cancelled record, rejected 2 months: evidence kept');
select is((select count(*)::int from public.messages where application_id in
           ('32000000-0000-0000-0000-000000000002', '32000000-0000-0000-0000-000000000005')), 2, 'their messages kept');
select is((select count(*)::int from public.witnesses where full_name like 'Witness %'), 3, 'their witnesses kept');
select is((select statement from public.witness_statements where witness_id = '62000000-0000-0000-0000-000000000002'),
  'I saw it', 'rejected 11 months: statement kept');
select is((select ip::text from public.witness_statements where witness_id = '62000000-0000-0000-0000-000000000002'),
  '10.0.0.2/32', 'statement ip 11 months: kept');
select is((select row(statement, witness_name, ip)::text from public.witness_statements
           where witness_id = '62000000-0000-0000-0000-000000000005'),
  row('I saw it', 'Witness 5', null::inet)::text, 'certified: statement kept, its 13-month ip nulled');

-- (b) drafts
select ok(not exists (select 1 from public.applications where id = '32000000-0000-0000-0000-000000000008'), 'draft 7 months deleted');
select ok(not exists (select 1 from public.evidence_files where id = '52000000-0000-0000-0000-000000000008'), 'with its evidence');
select ok(exists (select 1 from public.applications where id = '32000000-0000-0000-0000-000000000009'), 'draft 5 months kept');
select ok(exists (select 1 from public.applications where id = '32000000-0000-0000-0000-00000000000a'),
  'draft 7 months with a payment kept');
select ok(exists (select 1 from public.evidence_versions where storage_path = 'path-a/p.jpg'), 'with its evidence');
select ok(not exists (select 1 from public.applications where id = '32000000-0000-0000-0000-00000000000d'),
  'draft 7 months without evidence deleted');

-- ips and notifications
select is((select ip from public.audit_log where action = 'test_ip_old'), null, 'audit ip 13 months nulled');
select is((select ip::text from public.audit_log where action = 'test_ip_new'), '10.1.0.2/32', 'audit ip 11 months kept');
select is((select ip from public.consents where user_id = '00000000-0000-0000-0000-00000000000e' and purpose = 'public_registry'),
  null, 'consent ip 13 months nulled');
select is((select ip::text from public.consents where user_id = '00000000-0000-0000-0000-00000000000e' and purpose = 'pd_processing'),
  '10.2.0.2/32', 'consent ip 11 months kept');
select is((select array_agg(type) from public.notifications where type like 'test_%'), array['test_new'],
  'notifications older than 90 days deleted');

-- trail
select is((select count(*)::int from public.audit_log where action = 'retention_run'), 1, 'one retention_run audit row');
select is((select new_value - 'skipped_ids' from public.audit_log where action = 'retention_run'),
  '{"drafts":2,"rejected":2,"ips":3,"notifications":1,"requests":0,"skipped":1}'::jsonb, 'with the counts');

-- the flag does not outlive the run
select throws_ok($$ update public.audit_log set ip = null where action = 'test_ip_new' $$,
  'P0001', 'IMMUTABLE_ROW', 'audit_log update after the run is refused again');

-- second run
set local role service_role;
select is(public.retention_apply(array(select distinct application_id from public.retention_due_files())),
  '{"drafts":0,"rejected":0,"ips":0,"notifications":0,"requests":0,"skipped":0}'::jsonb, 'second run is a no-op');
select is((select count(*)::int from public.retention_due_files()), 0, 'nothing is due after the run');
reset role;

-- override
insert into public.settings (key, value) values ('retention', '{"rejected_months":1}')
on conflict (key) do update set value = excluded.value;
select is(public.retention_settings(),
  '{"rejected_months":1,"draft_months":6,"ip_months":12,"notifications_days":90}'::jsonb, 'override merged with defaults');
select is((select array_agg(path order by path) from public.retention_due_files()), array['path-2/p.jpg', 'path-b/p.jpg'],
  'rejected 11 and 2 months are due with rejected_months = 1');

-- super admin edits retention
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ select public.settings_update('retention', '{"rejected_months":24,"notifications_days":30}') $$,
  'super admin sets retention');
select is(public.admin_settings() -> 'retention',
  '{"rejected_months":24,"draft_months":6,"ip_months":12,"notifications_days":30}'::jsonb, 'admin_settings shows retention');
select throws_ok($$ select public.settings_update('retention', '{"keep_months":3}') $$,
  'P0001', 'BAD_FORMAT', 'unknown retention keys are refused');
select throws_ok($$ select public.settings_update('retention', '{"ip_months":0}') $$,
  'P0001', 'BAD_FORMAT', 'a period below 1 is refused');
select throws_ok($$ select public.settings_update('retention', '{"ip_months":1.5}') $$,
  'P0001', 'BAD_FORMAT', 'a fractional period is refused');
select throws_ok($$ select public.settings_update('retention', '"12"') $$,
  'P0001', 'BAD_FORMAT', 'a non-object is refused');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select public.settings_update('retention', '{"ip_months":1}') $$,
  'P0001', 'FORBIDDEN', 'an expert cannot change retention');
reset role;
select set_config('request.jwt.claims', '', true);

-- record requests (spec 10), with the default periods (12 months)
reset role;
delete from public.settings where key = 'retention';
insert into public.record_requests (id, applicant_id, first_name, last_name, age, phone, email, description, status, updated_at)
select ('33000000-0000-0000-0000-00000000000' || k)::uuid, '00000000-0000-0000-0000-00000000000a',
       'Ann', 'Lee', 30, '+7 701 000 0000', 'ann@example.com', 'A description long enough to pass', s::public.request_status,
       now() - age
from (values
  ('1', 'rejected', interval '13 months'),
  ('2', 'rejected', interval '11 months'),
  ('3', 'accepted', interval '5 years'),
  ('4', 'in_review', interval '2 years'),
  ('5', 'unseen', interval '2 years')
) v(k, s, age);

set local role service_role;
select is(public.retention_apply('{}')->'requests', '1'::jsonb, 'retention_apply reports one deleted request');
reset role;
select ok(not exists (select 1 from public.record_requests where id = '33000000-0000-0000-0000-000000000001'),
  'rejected request 13 months deleted');
select ok(exists (select 1 from public.record_requests where id = '33000000-0000-0000-0000-000000000002'),
  'rejected request 11 months kept');
select is((select count(*)::int from public.record_requests
           where id in ('33000000-0000-0000-0000-000000000003', '33000000-0000-0000-0000-000000000004',
                        '33000000-0000-0000-0000-000000000005')), 3, 'accepted, in review and unseen kept however old');

-- anonymisation
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.anonymise_record_requests('00000000-0000-0000-0000-00000000000a') $$, '42501', null,
  'authenticated cannot anonymise requests');
reset role;
create temp table notes_before on commit drop as select count(*)::int as n from public.notifications;
create temp table audit_before on commit drop as
  select count(*)::int as n from public.audit_log where entity = 'record_requests';
set local role service_role;
select is(public.anonymise_record_requests('00000000-0000-0000-0000-00000000000a'), 4, 'four requests anonymised');
select is(public.anonymise_record_requests('00000000-0000-0000-0000-00000000000a'), 0, 'a second call changes nothing');
reset role;
select is((select row(first_name, last_name, age, phone, email)::text from public.record_requests
           where id = '33000000-0000-0000-0000-000000000003'),
  row(''::text, ''::text, null::integer, ''::text, ''::text)::text, 'contacts cleared');
select ok((select anonymised_at is not null and description = 'A description long enough to pass' and status = 'accepted'
           from public.record_requests where id = '33000000-0000-0000-0000-000000000003'),
  'description and status kept, anonymised_at set');
select is((select count(*)::int from public.notifications), (select n from notes_before),
  'anonymising sends no notification');
select is((select count(*)::int from public.audit_log where entity = 'record_requests') - (select n from audit_before), 4,
  'the anonymisation is audited');
select is((select count(*)::int from public.audit_log where entity = 'record_requests' and action = 'update'
           and old_value is null and new_value is null), 4, 'without copying the contacts into the snapshots');
insert into public.record_requests (id, applicant_id, first_name, last_name, age, phone, email, description)
values ('33000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-00000000000e', 'Bo', 'Kim', 40,
        '+7 701 111 1111', 'bo@example.com', 'Another description that is long enough');
select throws_ok($$ update public.record_requests set first_name = '' where id = '33000000-0000-0000-0000-000000000006' $$,
  '23514', null, 'checks stay strict for a request that is not anonymised');
select lives_ok($$ update public.record_requests set description = 'Edited by staff, long enough text'
                   where id = '33000000-0000-0000-0000-000000000003' $$, 'an anonymised row can still be updated');

-- dispatch
delete from vault.secrets where name in ('retention_url', 'service_role_key');
create temp table queued_before on commit drop as select count(*)::int as n from net.http_request_queue;
select lives_ok($$ select public.retention_dispatch() $$, 'dispatch is a no-op without vault secrets');
select is((select count(*)::int from net.http_request_queue), (select n from queued_before),
  'no request is queued without the secrets');
select ok((select prosrc ilike '%raise warning%retention_url%' from pg_proc
           where oid = 'public.retention_dispatch()'::regprocedure),
  'a missing secret is reported with a warning, not silently');
select is((select count(*)::int from cron.job where jobname = 'retention' and schedule = '30 2 * * *'
           and command = 'select public.retention_dispatch()'), 1, 'daily cron job scheduled');

select * from finish();
rollback;
