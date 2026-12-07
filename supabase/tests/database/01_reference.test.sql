begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

select has_table('public', 'languages', 'languages table exists');
select has_table('public', 'countries', 'countries table exists');
select has_table('public', 'record_categories', 'record_categories table exists');
select has_table('public', 'category_requirements', 'category_requirements table exists');
select has_table('public', 'rule_versions', 'rule_versions table exists');
select has_table('public', 'settings', 'settings table exists');

-- seed fixtures local to this test
insert into public.record_categories (id, slug, name, fee_individual, fee_organization, active)
values ('10000000-0000-0000-0000-000000000001', 't-active', '{"en":"Active"}', 1000, 2000, true),
       ('10000000-0000-0000-0000-000000000002', 't-hidden', '{"en":"Hidden"}', 1000, 2000, false);
insert into public.settings (key, value) values ('t-secret', '"x"');

set local role anon;
select is(
  (select count(*)::int from public.record_categories where slug in ('t-active', 't-hidden')),
  1, 'anon sees only active categories');
select throws_ok(
  $$ select count(*) from public.settings where key = 't-secret' $$,
  '42501', null, 'anon cannot read settings (no grant)');
select throws_ok(
  $$ insert into public.countries (code, name) values ('ZZ', '{"en":"Nowhere"}') $$,
  '42501', null, 'anon cannot write reference data');
reset role;

select * from finish();
rollback;
