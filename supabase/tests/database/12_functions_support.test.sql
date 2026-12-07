begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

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
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local', '{"full_name":"Applicant B"}');
insert into public.applications (id, applicant_id, category_id, title, country_code)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ');
insert into public.evidence_files (id, application_id, evidence_type, created_by)
values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'video',
        '00000000-0000-0000-0000-00000000000a');
insert into storage.objects (bucket_id, name, owner, metadata) values
  ('evidence', '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-a.mp4',
   '00000000-0000-0000-0000-00000000000a', '{"size": 1048576, "mimetype": "video/mp4"}');

select pg_temp.as_service();
set local role service_role;
select is(public.hit_rate_limit('t:key', 2, 60), true, 'first hit allowed');
select is(public.hit_rate_limit('t:key', 2, 60), true, 'second hit allowed');
select is(public.hit_rate_limit('t:key', 2, 60), false, 'third hit blocked');
select lives_ok($$ select public.log_action_as(p_action => 'submit', p_entity => 'applications',
  p_entity_id => '30000000-0000-0000-0000-000000000001', p_actor => '00000000-0000-0000-0000-00000000000a',
  p_data => '{"k":1}', p_ip => '203.0.113.9', p_request_id => 'req-1') $$, 'log_action_as works');
select is((public.evidence_object_meta(
  '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-a.mp4') ->> 'mimetype'),
  'video/mp4', 'object metadata readable by service');
select is((public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-a.mp4',
  'a.mp4', 'video/mp4', 1048576, repeat('a', 64), '00000000-0000-0000-0000-00000000000a')).version, 1, 'version registered');
select lives_ok($$ insert into public.evidence_hash_checks (version_id, verified, server_sha256)
  select id, true, repeat('a', 64) from public.evidence_versions limit 1 $$, 'service records hash check');
reset role;

select is((select actor_id::text from public.audit_log where action = 'submit' and request_id = 'req-1'),
  '00000000-0000-0000-0000-00000000000a', 'actor recorded');
select throws_ok($$ update public.evidence_hash_checks set verified = false $$, 'P0001', 'IMMUTABLE_ROW',
  'hash checks are immutable');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select count(*)::int from public.evidence_hash_checks), 1, 'applicant reads own hash check');
select throws_ok($$ select public.hit_rate_limit('x', 1, 60) $$, '42501', null, 'clients cannot use rate limiter');
reset role;

select lives_ok($$ insert into public.notifications (user_id, type) values ('00000000-0000-0000-0000-00000000000a', 'test') $$,
  'notification insert works without vault secrets');

-- a failing dispatch (invalid url makes net.http_post raise) must not block the insert
select vault.create_secret('not a valid url', 'notify_url');
select vault.create_secret('placeholder', 'service_role_key');
select lives_ok($$ insert into public.notifications (user_id, type) values ('00000000-0000-0000-0000-00000000000a', 'test2') $$,
  'notification insert survives a failing dispatch');

select * from finish();
rollback;
