begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000005', 's@test.local'),
  ('00000000-0000-0000-0000-000000000007', 'x@test.local');

select is((select count(*) from public.staff_roles where role <> 'super_admin'), 0::bigint,
  'no non-admin staff role rows exist');

select lives_ok($$insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000000005', 'super_admin')$$,
  'super_admin can be granted');

select throws_ok($$insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000000007', 'expert')$$,
  '23514', null, 'expert role is rejected');
select throws_ok($$insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000000007', 'finance')$$,
  '23514', null, 'finance role is rejected');
select throws_ok($$insert into public.staff_roles (user_id, role, country_code) values ('00000000-0000-0000-0000-000000000007', 'country_officer', 'KZ')$$,
  '23514', null, 'country_officer role is rejected');

select * from finish();
rollback;
