begin;
create extension if not exists pgtap with schema extensions;
select plan(17);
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

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local'),
  ('00000000-0000-0000-0000-000000000002', 'n@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000b',
  '00000000-0000-0000-0000-000000000002'
]::uuid[]) u;
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000000002', 'finance');
insert into public.organizations (id, owner_id, name)
values ('60000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Org A');
insert into public.applications (id, applicant_id, category_id, title, organization_id) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Individual attempt', null),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Org attempt', '60000000-0000-0000-0000-000000000001');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select amount from public.application_fee('30000000-0000-0000-0000-000000000001')), 15000,
  'individual fee');
select is((select amount from public.application_fee('30000000-0000-0000-0000-000000000002')), 50000,
  'organization fee');
select throws_ok($$ insert into public.payments (application_id, amount, currency)
  values ('30000000-0000-0000-0000-000000000001', 1, 'USD') $$, '42501', null, 'clients cannot create payments');
reset role;

select pg_temp.as_service();
set local role service_role;
select lives_ok($$ insert into public.payments (application_id, amount, currency, stripe_session_id)
  values ('30000000-0000-0000-0000-000000000001', 15000, 'USD', 'cs_1') $$, 'system creates pending payment');
select throws_ok($$ insert into public.payments (application_id, amount, currency, stripe_session_id)
  values ('30000000-0000-0000-0000-000000000001', 15000, 'USD', 'cs_2') $$, '23505', null,
  'second pending payment blocked');
select is((public.mark_payment('cs_1', 'paid', 'pi_1', 'https://receipt')).status::text, 'paid', 'payment marked paid');
select is((public.mark_payment('cs_1', 'paid')).status::text, 'paid', 'repeat webhook is a no-op');
select throws_ok($$ insert into public.payments (application_id, amount, currency, stripe_session_id)
  values ('30000000-0000-0000-0000-000000000001', 15000, 'USD', 'cs_3') $$, '23505', null,
  'paid application cannot be charged again');
select throws_ok($$ select public.mark_payment('cs_1', 'failed') $$, 'P0001', 'INVALID_PAYMENT_TRANSITION',
  'paid cannot become failed');
select is(public.record_stripe_event('evt_1', 'checkout.session.completed'), true, 'first event recorded');
select is(public.record_stripe_event('evt_1', 'checkout.session.completed'), false, 'replayed event detected');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select count(*)::int from public.payments), 1, 'applicant sees own payment');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select count(*)::int from public.payments), 0, 'other applicant sees none');
reset role;
select pg_temp.login('00000000-0000-0000-0000-000000000002', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.payments), 1, 'finance sees all payments');
reset role;

-- application_fee: a caller without a JWT role is not treated as the service role
select set_config('request.jwt.claims', '{}', true);
set local role authenticated;
select throws_ok($$ select * from public.application_fee('30000000-0000-0000-0000-000000000001') $$,
  'P0002', 'APPLICATION_NOT_FOUND', 'fee hidden when auth.role() is null');
reset role;

-- organization is editable while only drafts use it, frozen afterwards
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ update public.organizations set name = 'Org A LLC' where id = '60000000-0000-0000-0000-000000000001' $$,
  'owner renames organization used only by drafts');
reset role;
update public.applications set status = 'submitted' where id = '30000000-0000-0000-0000-000000000002';
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
update public.organizations set name = 'Renamed later' where id = '60000000-0000-0000-0000-000000000001';
reset role;
select is((select name from public.organizations where id = '60000000-0000-0000-0000-000000000001'),
  'Org A LLC', 'organization frozen once used by a submitted application');

select * from finish();
rollback;
