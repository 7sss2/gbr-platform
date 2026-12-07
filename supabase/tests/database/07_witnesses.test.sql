begin;
create extension if not exists pgtap with schema extensions;
select plan(29);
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

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{"full_name":"Applicant A"}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local', '{}'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local', '{}');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000b',
  '00000000-0000-0000-0000-00000000000e'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000e', 'expert');
insert into public.applications (id, applicant_id, category_id, title, country_code, city, assigned_expert_id)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ', 'Astana',
        '00000000-0000-0000-0000-00000000000e');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$
  insert into public.witnesses (id, application_id, full_name, email)
  values ('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Witness One', 'w1@test.local'),
         ('50000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'Witness Two', 'w2@test.local')
$$, 'applicant adds witnesses');
select lives_ok($$ select * from public.witnesses $$, 'applicant can select * on witnesses');
select throws_ok($$ select * from public.witness_invites $$,
  '42501', null, 'applicant cannot read invite token hashes');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select count(*)::int from public.witnesses), 0, 'other applicant sees no witnesses');
reset role;

select pg_temp.as_service();
set local role service_role;
select lives_ok($$
  insert into public.witness_invites (witness_id, token_hash, expires_at, invited_at) values
    ('50000000-0000-0000-0000-000000000001', encode(extensions.digest('tok-1', 'sha256'), 'hex'),
     now() + interval '14 days', now()),
    ('50000000-0000-0000-0000-000000000002', encode(extensions.digest('tok-2', 'sha256'), 'hex'),
     now() - interval '1 day', now() - interval '15 days');
$$, 'system issues invites');
select throws_ok($$ select public.witness_invite_details(encode(extensions.digest('wrong', 'sha256'), 'hex')) $$,
  'P0001', 'INVITE_INVALID', 'unknown token rejected');
select is(public.witness_invite_details(encode(extensions.digest('tok-1', 'sha256'), 'hex')) ->> 'record_title',
  'Most push-ups', 'invite shows limited case details');
select lives_ok($$ select public.confirm_witness(encode(extensions.digest('tok-1', 'sha256'), 'hex'),
  true, 'I counted every push-up', '1234', '203.0.113.7', 'test-agent', public.current_policy_version()) $$, 'witness confirms');
select is((select count(*)::int from public.consents where witness_id = '50000000-0000-0000-0000-000000000001'
  and subject_kind = 'witness' and purpose = 'pd_processing' and policy_version = public.current_policy_version()
  and ip = '203.0.113.7' and user_agent = 'test-agent' and granted_at is not null), 1,
  'confirming records a witness consent row');
select throws_ok($$ select public.confirm_witness(encode(extensions.digest('tok-3', 'sha256'), 'hex'),
  true, 'x', null, null, null, 'v-old') $$, 'P0001', 'CONSENT_REQUIRED', 'a wrong policy version is rejected');
select throws_ok($$ select public.confirm_witness(encode(extensions.digest('tok-3', 'sha256'), 'hex'),
  true, 'x', null, null, null, null) $$, 'P0001', 'CONSENT_REQUIRED', 'a missing policy version is rejected');
select throws_ok($$ select public.confirm_witness(encode(extensions.digest('tok-1', 'sha256'), 'hex'),
  true, 'again', null, null, null, public.current_policy_version()) $$, 'P0001', 'INVITE_INVALID', 'invite cannot be reused');
select throws_ok($$ select public.confirm_witness(encode(extensions.digest('tok-2', 'sha256'), 'hex'),
  true, 'late', null, null, null, public.current_policy_version()) $$, 'P0001', 'INVITE_INVALID', 'expired invite rejected');
reset role;

select is((select status::text from public.witnesses where id = '50000000-0000-0000-0000-000000000001'),
  'verified', 'witness verified');
select throws_ok($$ update public.witness_statements set statement = 'edited' $$,
  'P0001', 'IMMUTABLE_ROW', 'statements are immutable');
select throws_ok($$ truncate public.witness_statements $$,
  'P0001', 'IMMUTABLE_ROW', 'statements cannot be truncated');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
delete from public.witnesses where id = '50000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.witnesses where id = '50000000-0000-0000-0000-000000000001'), 1,
  'verified witness cannot be removed');
select throws_ok($$ select public.confirm_witness('x', true, 'x', null, null, null, 'x') $$,
  '42501', null, 'clients cannot call confirm_witness');
reset role;

-- fix round 1
select is((select witness_name || '/' || witness_email from public.witness_statements
  where witness_id = '50000000-0000-0000-0000-000000000001'), 'Witness One/w1@test.local',
  'statement snapshots witness identity');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
update public.witnesses set full_name = 'Hacked' where id = '50000000-0000-0000-0000-000000000002';
delete from public.witnesses where id = '50000000-0000-0000-0000-000000000002';
reset role;
select is((select full_name from public.witnesses where id = '50000000-0000-0000-0000-000000000002'),
  'Witness Two', 'applicant cannot edit or remove an invited pending witness');
select is((select count(*)::int from public.witnesses where id = '50000000-0000-0000-0000-000000000002'), 1,
  'invited pending witness still exists');

insert into public.applications (id, applicant_id, category_id, title, country_code, city, status)
values ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Rejected one', 'KZ', 'Astana', 'rejected');
insert into public.witnesses (id, application_id, full_name, email)
values
 ('50000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001', 'Witness Three', 'w3@test.local'),
 ('50000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000002', 'Witness Four', 'w4@test.local');
insert into public.witness_invites (witness_id, token_hash, expires_at)
values
 ('50000000-0000-0000-0000-000000000003', encode(extensions.digest('tok-3', 'sha256'), 'hex'), now() + interval '14 days'),
 ('50000000-0000-0000-0000-000000000004', encode(extensions.digest('tok-4', 'sha256'), 'hex'), now() + interval '14 days');

select pg_temp.as_service();
set local role service_role;
select throws_ok($$ select public.confirm_witness(encode(extensions.digest('tok-4', 'sha256'), 'hex'),
  true, 'x', null, null, null, public.current_policy_version()) $$, 'P0001', 'INVITE_INVALID', 'closed case rejects statements');
select lives_ok($$ select public.confirm_witness(encode(extensions.digest('tok-3', 'sha256'), 'hex'),
  false, 'I was not there', null, null, null, public.current_policy_version()) $$, 'witness declines');
reset role;
select is((select status::text from public.witnesses where id = '50000000-0000-0000-0000-000000000003'),
  'declined', 'declined witness marked declined');
select is((select count(*)::int from public.audit_log where entity in ('witnesses', 'witness_invites')
  and (old_value ?| array['invite_token_hash', 'token_hash'] or new_value ?| array['invite_token_hash', 'token_hash'])), 0,
  'audit log holds no invite token hashes');

-- signing metadata (ip, user agent, id digits) is visible to case reviewers only
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ select statement, confirmed_presence from public.witness_statements $$,
  'applicant reads statement text');
select throws_ok($$ select ip from public.witness_statements $$, '42501', null,
  'applicant cannot read witness ip');
select throws_ok($$ select * from public.witness_statement_audit('50000000-0000-0000-0000-000000000001') $$,
  'P0001', 'FORBIDDEN', 'applicant cannot call the audit RPC');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select is((select ip from public.witness_statement_audit('50000000-0000-0000-0000-000000000001')),
  '203.0.113.7'::inet, 'assigned expert reads signing metadata');
reset role;

select * from finish();
rollback;
