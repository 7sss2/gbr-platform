begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000005', 's@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local');
insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
select 'user', u, 'pd_processing', public.current_policy_version(), now()
from unnest(array['00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-00000000000e']::uuid[]) u;
alter table public.staff_roles drop constraint staff_roles_admin_only; -- needs a non-admin staff role (rolled back with the test)
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000005', 'super_admin'),
  ('00000000-0000-0000-0000-00000000000e', 'expert');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('record-photos', 'a.jpg') $$,
  'super admin with MFA uploads a record photo');
select lives_ok($$ update storage.objects set name = 'b.jpg' where bucket_id = 'record-photos' and name = 'a.jpg' $$,
  'super admin with MFA replaces a record photo');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005', 'aal1');
set local role authenticated;
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('record-photos', 'aal1.jpg') $$,
  '42501', null, 'a super admin without MFA cannot upload');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('record-photos', 'expert.jpg') $$,
  '42501', null, 'an expert cannot upload a record photo');
reset role;

set local role anon;
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('record-photos', 'anon.jpg') $$,
  '42501', null, 'anon cannot upload a record photo');
reset role;

select is((select file_size_limit from storage.buckets where id = 'record-photos'), 5242880::bigint, 'record-photos is limited to 5 MB');
select is((select public from storage.buckets where id = 'record-photos'), true, 'record-photos stays public for reading');

select * from finish();
rollback;
