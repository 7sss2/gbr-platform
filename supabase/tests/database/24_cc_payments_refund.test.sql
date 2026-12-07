begin;
create extension if not exists pgtap with schema extensions;
select plan(26);
alter table public.staff_roles drop constraint staff_roles_admin_only; -- old-flow test: needs the retired staff roles (rolled back with the test)

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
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
  ('00000000-0000-0000-0000-00000000000f', 'f@test.local'),
  ('00000000-0000-0000-0000-000000000005', 's@test.local');
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000f', 'finance'),
  ('00000000-0000-0000-0000-000000000005', 'super_admin');

-- one application per case: under review, approved, a webhook race, a draft
insert into public.applications (id, applicant_id, category_id, title, country_code, status, application_number) values
  ('34000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Under review', 'KZ', 'under_review', 'APP-2026-900001'),
  ('34000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Approved', 'KZ', 'approved', 'APP-2026-900002'),
  ('34000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Race', 'KZ', 'committee_review', 'APP-2026-900003'),
  ('34000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Draft', 'KZ', 'draft', null);
insert into public.payments (id, application_id, amount, currency, status, stripe_session_id, stripe_payment_intent) values
  ('44000000-0000-0000-0000-000000000001', '34000000-0000-0000-0000-000000000001', 15000, 'USD', 'paid', 'cs_r1', 'pi_r1'),
  ('44000000-0000-0000-0000-000000000002', '34000000-0000-0000-0000-000000000002', 15000, 'USD', 'paid', 'cs_r2', 'pi_r2'),
  ('44000000-0000-0000-0000-000000000003', '34000000-0000-0000-0000-000000000003', 15000, 'USD', 'paid', 'cs_r3', 'pi_r3'),
  ('44000000-0000-0000-0000-000000000004', '34000000-0000-0000-0000-000000000004', 15000, 'USD', 'pending', 'cs_r4', null);

select is((select count(*)::int from public.status_transitions where from_status = 'withdrawn'), 0,
  'withdrawn is final');
select is(public.staff_bucket('withdrawn', null, null, null, false, true, false, false), 'finished',
  'withdrawn cases are in the finished bucket');

-- clients cannot use the refund RPCs
select pg_temp.login('00000000-0000-0000-0000-00000000000f');
set local role authenticated;
select throws_ok($$ select public.payment_record_refund('44000000-0000-0000-0000-000000000001', 're_x', 'Duplicate payment', null) $$,
  '42501', null, 'finance cannot call payment_record_refund directly');
select throws_ok($$ select * from public.payment_refund_check('44000000-0000-0000-0000-000000000001') $$,
  '42501', null, 'finance cannot call payment_refund_check directly');
reset role;

select pg_temp.as_service();
set local role service_role;

-- check
select is((select payment_intent from public.payment_refund_check('44000000-0000-0000-0000-000000000001')), 'pi_r1',
  'a paid payment on an undecided application can be refunded');
select throws_ok($$ select * from public.payment_refund_check('44000000-0000-0000-0000-000000000002') $$,
  'P0001', 'REFUND_NOT_ALLOWED', 'not after a decision');
select throws_ok($$ select * from public.payment_refund_check('44000000-0000-0000-0000-000000000004') $$,
  'P0001', 'REFUND_NOT_ALLOWED', 'not a pending payment');
select throws_ok($$ select * from public.payment_refund_check('44000000-0000-0000-0000-0000000000ff') $$,
  'P0002', 'PAYMENT_NOT_FOUND', 'unknown payment');

-- portal refund
select is((public.payment_record_refund('44000000-0000-0000-0000-000000000001', 're_1', 'Duplicate payment',
  '00000000-0000-0000-0000-00000000000f')).status, 'refunded'::public.payment_status, 'the refund is recorded');
select is((select status from public.applications where id = '34000000-0000-0000-0000-000000000001'),
  'withdrawn'::public.application_status, 'the application is withdrawn');
select ok((select refunded_at is not null and refund_reason = 'Duplicate payment'
           and refunded_by = '00000000-0000-0000-0000-00000000000f'
           from public.payments where id = '44000000-0000-0000-0000-000000000001'), 'reason, actor and time are stored');
select is((public.payment_record_refund('44000000-0000-0000-0000-000000000001', 're_1', 'Duplicate payment',
  '00000000-0000-0000-0000-00000000000f')).stripe_refund_id, 're_1', 'recording the same refund again is a no-op');
select is((select count(*)::int from public.audit_log
           where action = 'refund' and entity = 'payments' and entity_id = '44000000-0000-0000-0000-000000000001'
             and actor_id = '00000000-0000-0000-0000-00000000000f' and reason = 'Duplicate payment'), 1,
  'the portal refund is audited once, as the finance user');
select throws_ok($$ select public.payment_record_refund('44000000-0000-0000-0000-000000000001', 're_other', 'x again', null) $$,
  'P0001', 'ALREADY_REFUNDED', 'a second, different refund is refused');
select throws_ok($$ select * from public.payment_refund_check('44000000-0000-0000-0000-000000000001') $$,
  'P0001', 'ALREADY_REFUNDED', 'the check refuses a refunded payment');
select is((select count(*)::int from public.notifications
           where type = 'application_withdrawn' and payload ->> 'application_id' = '34000000-0000-0000-0000-000000000001'
             and payload ->> 'reason' = 'Duplicate payment' and (payload ->> 'amount')::int = 15000), 1,
  'the applicant is told once, with amount and reason');
select is((select count(*)::int from public.notifications
           where type = 'status_changed' and payload ->> 'application_id' = '34000000-0000-0000-0000-000000000001'), 0,
  'no generic status notification for withdrawn');
select is((select count(*)::int from public.audit_log where entity = 'applications'
           and entity_id = '34000000-0000-0000-0000-000000000001' and action = 'status_change'
           and new_value ->> 'to' = 'withdrawn' and reason = 'Duplicate payment'), 1, 'the withdrawal is audited with the reason');

-- refund in the Stripe dashboard after a decision
select is((public.mark_payment('cs_r2', 'refunded')).status, 'refunded'::public.payment_status, 'the webhook refunds a decided case');
select is((select status from public.applications where id = '34000000-0000-0000-0000-000000000002'),
  'approved'::public.application_status, 'a decided application keeps its status');
select is((select count(*)::int from public.notifications where type = 'refund_after_decision'
           and payload ->> 'payment_id' = '44000000-0000-0000-0000-000000000002'),
  (select count(distinct user_id)::int from public.staff_roles where role in ('finance', 'super_admin')),
  'every finance user and super admin is told');

-- webhook first, then the portal record
select lives_ok($$ select public.mark_payment('cs_r3', 'refunded') $$, 'charge.refunded arrives first');
select lives_ok($$ select public.payment_record_refund('44000000-0000-0000-0000-000000000003', 're_3',
  'Applicant asked', '00000000-0000-0000-0000-00000000000f') $$, 'the portal records its refund after the webhook');
select ok((select p.refund_reason = 'Applicant asked' and p.stripe_refund_id = 're_3' and a.status = 'withdrawn'
           from public.payments p join public.applications a on a.id = p.application_id
           where p.id = '44000000-0000-0000-0000-000000000003'),
  'the reason and refund id are added; the application stays withdrawn');
select is((select payload ->> 'reason' from public.notifications
           where type = 'application_withdrawn' and payload ->> 'application_id' = '34000000-0000-0000-0000-000000000003'),
  'Applicant asked', 'the withdrawal notification gets the reason added afterwards');
select is((select count(*)::int from public.audit_log where action = 'refund_reason_added' and entity = 'payments'
           and entity_id = '44000000-0000-0000-0000-000000000003' and reason = 'Applicant asked'
           and actor_id = '00000000-0000-0000-0000-00000000000f'), 1, 'the late reason is audited with the actor');
reset role;

select * from finish();
rollback;
