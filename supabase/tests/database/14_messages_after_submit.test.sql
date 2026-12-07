begin;
create extension if not exists pgtap with schema extensions;
select plan(3);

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

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a'
]::uuid[]) u;
insert into public.applications (id, applicant_id, category_id, title, country_code, status)
values ('31000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Draft case', 'KZ', 'draft'),
       ('31000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Submitted case', 'KZ', 'under_review');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ insert into public.messages (application_id, body)
  values ('31000000-0000-0000-0000-000000000001', 'hello?') $$,
  '42501', null, 'no messages on a draft');
select lives_ok($$ insert into public.messages (application_id, body)
  values ('31000000-0000-0000-0000-000000000002', 'question') $$,
  'messages on a submitted case');
reset role;
select is(public.application_accepts_messages('31000000-0000-0000-0000-000000000001'), false, 'helper: draft closed');

select * from finish();
rollback;
