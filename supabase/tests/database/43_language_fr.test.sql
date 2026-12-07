begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

select is((select enabled from public.languages where code = 'fr'), true, 'French is an enabled language');

insert into auth.users (id, email)
values ('43000000-0000-0000-0000-000000000001', 'fr@test.local');

update public.profiles set locale = 'fr' where id = '43000000-0000-0000-0000-000000000001';
select is(
  (select locale from public.profiles where id = '43000000-0000-0000-0000-000000000001'),
  'fr', 'a profile can keep French as its language');

select * from finish();
rollback;
