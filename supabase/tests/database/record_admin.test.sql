begin;
create extension if not exists pgtap with schema extensions;
select plan(38);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000005', 'admin@test.local');
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000000005', 'super_admin');

-- clients cannot call the admin functions
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$ select public.record_create('{"title":{"en":"X"},"holder_name":"A B"}', '00000000-0000-0000-0000-000000000005') $$,
  '42501', null, 'a client cannot call record_create');
select throws_ok($$ select public.record_set_published(gen_random_uuid(), false, 'Hidden for now', '00000000-0000-0000-0000-000000000005') $$,
  '42501', null, 'a client cannot call record_set_published');
select throws_ok($$ select public.record_set_presentation(gen_random_uuid(), '{}', 'Better photo', '00000000-0000-0000-0000-000000000005') $$,
  '42501', null, 'a client cannot call record_set_presentation');
reset role;

select pg_temp.as_service();
set local role service_role;

-- validation
select throws_ok($$ select public.record_create('{"title":{"en":"X"},"holder_name":"A B","color":"red"}', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'an unknown field is refused');
select throws_ok($$ select public.record_create('{"holder_name":"A B"}', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'a title is required');
select throws_ok($$ select public.record_create('{"title":{"en":"X"}}', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'a holder name is required');
select throws_ok(format($$ select public.record_create('{"title":{"en":"X"},"holder_name":"A B","record_date":"%s"}', '00000000-0000-0000-0000-000000000005') $$,
  current_date + 1), 'P0001', 'BAD_REQUEST', 'a record date in the future is refused');
select throws_ok($$ select public.record_create('{"title":{"en":"X"},"holder_name":"A B","country_code":"ZZZ"}', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'a bad country code is refused');

-- no country: only the required fields, the id takes XX
create temp table bare on commit drop as
  select public.record_create('{"title":{"en":"No country"},"holder_name":"A B"}', '00000000-0000-0000-0000-000000000005') as pk;
select matches((select record_id from public.records where id = (select pk from bare)),
  '^GBR-WR-\d{4}-XX-\d{6}$', 'without a country the record id has XX');

-- create
create temp table made on commit drop as
  select public.record_create(jsonb_build_object(
    'title', jsonb_build_object('en', 'Most push-ups in one hour', 'ru', 'Больше всего отжиманий за час'),
    'summary', jsonb_build_object('en', 'A long summary'),
    'holder_name', 'Aigerim Nurlanova', 'country_code', 'KZ',
    'category_id', '20000000-0000-0000-0000-000000000001',
    'location', 'Almaty', 'result', '1200 push-ups', 'record_date', '2026-09-01',
    'date_text', 'September 2026', 'photo_path', 'photos/push-ups.jpg'),
    '00000000-0000-0000-0000-000000000005') as pk;
reset role;
grant select on made to authenticated, service_role;

select matches((select record_id from public.records where id = (select pk from made)), '^GBR-WR-\d{4}-KZ-\d{6}$',
  'the record id follows the format');
select is((select count(*)::int from public.certificates where record_pk = (select pk from made) and revoked_at is null), 1,
  'a certificate is issued');
select matches((select certificate_number from public.certificates where record_pk = (select pk from made)), '^GBR-C-\d{4}-\d{7}$',
  'the certificate number follows the format');
select is((select a.applicant_id from public.records r join public.applications a on a.id = r.application_id where r.id = (select pk from made)),
  '10000000-0000-4000-8000-0000000000ff'::uuid, 'the system application is owned by the legacy user');
select is((select a.status::text from public.records r join public.applications a on a.id = r.application_id where r.id = (select pk from made)),
  'certified', 'the system application is certified');
select is((select holder_name from public.public_records where id = (select pk from made)), 'Aigerim Nurlanova',
  'the record is public with its holder name');
select is((select photo_path || '|' || date_text || '|' || (public_title ->> 'ru') from public.public_records where id = (select pk from made)),
  'photos/push-ups.jpg|September 2026|Больше всего отжиманий за час', 'presentation fields are stored');
select is((select count(*)::int from public.audit_log where action = 'record_create' and entity_id = (select pk::text from made)), 1,
  'the creation is audited');
select is((select count(*)::int from public.notifications where user_id = '10000000-0000-4000-8000-0000000000ff'), 0,
  'the system user collects no notifications');

-- unpublish
select pg_temp.as_service();
set local role service_role;
create temp table cert0 on commit drop as
  select certificate_number, id from public.certificates where record_pk = (select pk from made) and revoked_at is null;
select throws_ok($$ select public.record_set_published((select pk from made), false, 'abc', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'a short reason is refused');
select lives_ok($$ select public.record_set_published((select pk from made), false, 'Hidden until checked', '00000000-0000-0000-0000-000000000005') $$,
  'a record is hidden');
reset role;
select is((select count(*)::int from public.public_records where id = (select pk from made)), 0, 'a hidden record leaves public_records');
select is((select certificate_number from public.certificates where record_pk = (select pk from made) and revoked_at is null),
  (select certificate_number from cert0), 'hiding keeps the certificate');
select is((select count(*)::int from public.record_history where record_pk = (select pk from made)), 1, 'hiding writes the history');
select is((select count(*)::int from public.audit_log where action = 'record_set_published' and entity_id = (select pk::text from made)), 1,
  'hiding is audited');
set local role service_role;
select throws_ok($$ select public.record_set_published((select pk from made), false, 'Hidden again', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'NO_CHANGES', 'hiding a hidden record is NO_CHANGES');
select lives_ok($$ select public.record_set_published((select pk from made), true, 'Checked, show it', '00000000-0000-0000-0000-000000000005') $$,
  'a record is published again');
reset role;
select is((select count(*)::int from public.public_records where id = (select pk from made)), 1, 'it is back in public_records');

-- presentation
create temp table h0 on commit drop as
  select count(*)::int as n from public.record_history where record_pk = (select pk from made);
set local role service_role;
select throws_ok($$ select public.record_set_presentation((select pk from made), '{"holder_name":"X Y"}', 'Better photo', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'a field outside the presentation set is refused');
select throws_ok($$ select public.record_set_presentation((select pk from made), '{"photo_path":"a.jpg"}', 'abc', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'BAD_REQUEST', 'a short reason is refused for presentation');
select throws_ok($$ select public.record_set_presentation((select pk from made), '{"photo_path":"photos/push-ups.jpg"}', 'Better photo', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'NO_CHANGES', 'an equal value is NO_CHANGES');
select lives_ok($$ select public.record_set_presentation((select pk from made),
  '{"photo_path":"photos/new.jpg","date_text":null,"public_summary":{"en":"Shorter","ru":"Короче"}}', 'Better photo and summary', '00000000-0000-0000-0000-000000000005') $$,
  'the presentation is changed');
reset role;
select is((select photo_path from public.records where id = (select pk from made)), 'photos/new.jpg', 'the photo is changed');
select is((select date_text from public.records where id = (select pk from made)), null, 'the date text is cleared');
select is((select public_summary ->> 'ru' from public.records where id = (select pk from made)), 'Короче', 'the summary is changed');
select is((select count(*)::int from public.record_history where record_pk = (select pk from made)), (select n + 1 from h0),
  'the presentation change writes exactly one history row');
select is((select count(*)::int from public.certificates where record_pk = (select pk from made)), 1, 'no new certificate is issued');
select is((select status::text from public.records where id = (select pk from made)), 'verified', 'the status is untouched');

-- cancelled records are refused
set local role service_role;
select public.record_cancel((select pk from made), 'Fraud found', '00000000-0000-0000-0000-000000000005');
select throws_ok($$ select public.record_set_presentation((select pk from made), '{"photo_path":"x.jpg"}', 'Better photo', '00000000-0000-0000-0000-000000000005') $$,
  'P0001', 'RECORD_CANCELLED', 'a cancelled record cannot change its presentation');
reset role;

select * from finish();
rollback;
