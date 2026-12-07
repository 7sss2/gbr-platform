begin;
create extension if not exists pgtap with schema extensions;
select plan(34);
alter table public.staff_roles drop constraint staff_roles_admin_only; -- old-flow test: needs the retired staff roles (rolled back with the test)

create or replace function pg_temp.consent(uid uuid) returns void
language sql as $$
  insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
  values ('user', uid, 'pd_processing', public.current_policy_version(), now());
$$;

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
  ('00000000-0000-0000-0000-00000000000a', 'applicant@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'finance@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'expert@test.local'),
  ('00000000-0000-0000-0000-000000000005', 'admin@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-00000000000a',
  '00000000-0000-0000-0000-00000000000f',
  '00000000-0000-0000-0000-00000000000e',
  '00000000-0000-0000-0000-000000000005'
]::uuid[]) u;
update public.profiles set full_name = 'Fatima Finance' where id = '00000000-0000-0000-0000-00000000000f';
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000f', 'finance'),
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-000000000005', 'super_admin');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, application_number) values
  ('36000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Webhook', 'KZ', 'under_review', 'APP-2026-810001'),
  ('36000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Approved', 'KZ', 'approved', 'APP-2026-810002'),
  ('36000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Portal', 'KZ', 'under_review', 'APP-2026-810003'),
  ('36000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Withdrawn', 'KZ', 'withdrawn', 'APP-2026-810004'),
  ('36000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Many', 'KZ', 'draft', 'APP-2026-810009');
insert into public.payments (id, application_id, amount, currency, status, stripe_session_id, stripe_payment_intent) values
  ('46000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001', 15000, 'USD', 'paid', 'cs_f1', 'pi_f1'),
  ('46000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000002', 15000, 'USD', 'paid', 'cs_f2', 'pi_f2'),
  ('46000000-0000-0000-0000-000000000003', '36000000-0000-0000-0000-000000000003', 15000, 'USD', 'paid', 'cs_f3', 'pi_f3');
insert into public.payments (application_id, amount, currency, status, stripe_session_id)
select '36000000-0000-0000-0000-000000000009', 15000, 'USD', 'failed', 'cs_many_' || g from generate_series(1, 10001) g;

-- a payment intent belongs to one payment
select throws_ok($$ insert into public.payments (application_id, amount, currency, status, stripe_session_id, stripe_payment_intent)
  values ('36000000-0000-0000-0000-000000000009', 15000, 'USD', 'failed', 'cs_dup', 'pi_f1') $$, '23505', null,
  'a payment intent is unique');

-- service role: refunds
select pg_temp.as_service();
set local role service_role;
select throws_ok($$ select public.payment_record_refund('46000000-0000-0000-0000-000000000003', 're_f3', ' abc ', '00000000-0000-0000-0000-00000000000f') $$,
  'P0001', 'BAD_REQUEST', 'a reason shorter than 5 characters is refused');
select throws_ok($$ select public.payment_record_refund('46000000-0000-0000-0000-000000000003', 're_f3', repeat('x', 501), '00000000-0000-0000-0000-00000000000f') $$,
  'P0001', 'BAD_REQUEST', 'a reason longer than 500 characters is refused');
select is((public.payment_record_refund('46000000-0000-0000-0000-000000000003', 're_f3', '  Duplicate payment  ', '00000000-0000-0000-0000-00000000000f')).refund_reason,
  'Duplicate payment', 'the reason is stored trimmed');

-- webhook-only refund, then the portal records its reason after the e-mail went out
select lives_ok($$ select public.mark_payment('cs_f1', 'refunded') $$, 'charge.refunded without the portal');
select is((select status from public.applications where id = '36000000-0000-0000-0000-000000000001'), 'withdrawn'::public.application_status,
  'a webhook-only refund withdraws the case');
select is((select count(*)::int from public.notifications where type = 'application_withdrawn'
  and payload ->> 'application_id' = '36000000-0000-0000-0000-000000000001' and payload ->> 'reason' is null), 1,
  'the applicant is told, without a reason yet');
update public.notifications set emailed_at = now() where type = 'application_withdrawn'
  and payload ->> 'application_id' = '36000000-0000-0000-0000-000000000001';
select is((public.payment_record_refund('46000000-0000-0000-0000-000000000001', 're_f1', 'Applicant asked', '00000000-0000-0000-0000-00000000000f')).refund_reason,
  'Applicant asked', 'the portal adds its reason to the payment');
select is((select count(*)::int from public.notifications where type = 'application_withdrawn'
  and payload ->> 'application_id' = '36000000-0000-0000-0000-000000000001' and payload ->> 'reason' is null), 1,
  'an e-mailed notification is not rewritten');
select is((select count(*)::int from public.audit_log where action = 'refund_reason_added'
  and entity_id = '46000000-0000-0000-0000-000000000001'), 1, 'the late reason is in the audit log');

-- refund after the decision
select lives_ok($$ select public.mark_payment('cs_f2', 'refunded') $$, 'a decided case is refunded in Stripe');
select is((select status from public.applications where id = '36000000-0000-0000-0000-000000000002'), 'approved'::public.application_status,
  'the decided case keeps its status');
select is((select count(*)::int from public.audit_log where action = 'refund_after_decision'
  and entity_id = '36000000-0000-0000-0000-000000000002'), 1, 'refund_after_decision is logged');
select is((select count(distinct user_id)::int from public.notifications where type = 'refund_after_decision'
  and payload ->> 'payment_id' = '46000000-0000-0000-0000-000000000002'), 2, 'finance and the super admin are told');

-- a second refunded payment on a withdrawn case
insert into public.payments (id, application_id, amount, currency, status, stripe_session_id, stripe_payment_intent) values
  ('46000000-0000-0000-0000-000000000004', '36000000-0000-0000-0000-000000000003', 15000, 'USD', 'paid', 'cs_f3b', 'pi_f3b');
select lives_ok($$ select public.mark_payment('cs_f3b', 'refunded') $$, 'a second payment on a withdrawn case is refunded');
select is((select count(*)::int from public.audit_log where action = 'refund_after_withdrawal'
  and entity_id = '36000000-0000-0000-0000-000000000003'), 1, 'it is logged as a refund after withdrawal');
select is((select count(*)::int from public.notifications where payload ->> 'payment_id' = '46000000-0000-0000-0000-000000000004'), 0,
  'and nobody is notified');

-- refund.failed, recorded once per event
select is(public.payment_refund_failed('pi_f2', 'evt_f1', 're_x', 'expired_or_canceled_card'), true, 'a new refund.failed event is recorded');
select is(public.payment_refund_failed('pi_f2', 'evt_f1', 're_x', 'expired_or_canceled_card'), false, 'a redelivered event is not');
select is((select count(*)::int from public.audit_log where action = 'refund_failed'
  and entity_id = '46000000-0000-0000-0000-000000000002'), 1, 'one audit row');
select is((select count(*)::int from public.notifications where type = 'refund_failed'
  and payload ->> 'payment_id' = '46000000-0000-0000-0000-000000000002'), 2, 'one notification per finance and admin user');
select is(public.payment_refund_failed('pi_unknown', 'evt_f2', 're_y', null), false, 'an unknown intent is ignored');
reset role;

-- finance: search and export
select pg_temp.login('00000000-0000-0000-0000-00000000000f');
set local role authenticated;
select is((select count(*)::int from public.payments_list('{"q":"%"}')), 0, 'a % in the search is literal');
select is((select count(*)::int from public.payments_list('{"q":"APP-2026-8100_"}')), 0, 'an _ in the search is literal');
select throws_ok($$ select * from public.payments_list('{"to":"2026-13-40"}') $$, 'P0001', 'BAD_REQUEST', 'an impossible date');
select throws_ok($$ select * from public.payments_export('{"q":"APP-2026-810009"}') $$, 'P0001', 'EXPORT_TOO_LARGE',
  'more than 10 000 rows are not exported');
select throws_ok($$ select * from public.payment_rows('{}') $$, '42501', null, 'clients cannot call payment_rows');
reset role;

-- audit log filters and access
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select ok((select bool_and(actor_id = '00000000-0000-0000-0000-00000000000f') and count(*) > 0
  from public.audit_log_list('{"actor":"fatima"}')), 'the actor filter matches the name');
select is((select count(*)::int from public.audit_log_list('{"actor":"%"}')), 0, 'a % in the actor filter is literal');
select is((select count(*)::int from public.audit_log_list('{"from":"2099-01-01"}')), 0, 'the date filter');
select throws_ok($$ select * from public.audit_log_list('{"from":"x"}') $$, 'P0001', 'BAD_REQUEST', 'a bad date');
select throws_ok($$ select public.assign_expert('36000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000e') $$,
  'P0002', 'APPLICATION_NOT_FOUND', 'a withdrawn case cannot be assigned');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005', 'aal1');
set local role authenticated;
select throws_ok($$ select * from public.audit_log_list() $$, 'P0001', 'FORBIDDEN', 'not without MFA');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select * from public.audit_log_list() $$, 'P0001', 'FORBIDDEN', 'an expert cannot read the audit log');
reset role;

select * from finish();
rollback;
