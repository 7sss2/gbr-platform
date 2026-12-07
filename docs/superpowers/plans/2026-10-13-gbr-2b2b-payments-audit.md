# GBR 2b-2b — Payments, refunds and the Audit Log — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before the pilot, GBR finance and the super admin can refund a payment from the web portal with a recorded reason (the application becomes `withdrawn`), export payments to CSV, and the super admin can read the Audit Log.

**Architecture:** A new final application status `withdrawn` and refund columns on `payments`. One trigger turns any refund (portal or Stripe dashboard) into the right application effect. The portal refunds through a new `payment-refund` Edge Function (Stripe Refunds API with an idempotency key, then a service-role RPC records it). Reads go through `security definer` RPCs (`payments_list`, `payments_export`, `audit_log_list`). The web Control Center shell gains Payments (finance + super admin) and Audit Log (super admin); `finance` becomes a portal role that sees only Payments. The mobile app shows the withdrawn status and the refund.

**Tech Stack:** Postgres/Supabase (RLS, plpgsql, pgTAP), Deno Edge Functions (`@std/assert` integration tests against local Supabase, `stripe` SDK behind `StripeGateway`), Vite + React 19 + Mantine 8 + React Router 7 + i18next, Vitest + Testing Library; Expo app with Jest.

**Spec:** `docs/superpowers/specs/2026-10-13-gbr-payments-audit-design.md`

## Global Constraints

- Refundable application statuses, everywhere (SQL, web, tests): `draft`, `submitted`, `pre_check`, `under_review`, `additional_evidence`, `committee_review`. Not `approved`, `rejected`, `appeal`, `certified`, `withdrawn`.
- `withdrawn` is final: no `status_transitions` row starts from it.
- Refunds are full only. Refund reason: trimmed, 5–500 characters.
- Stripe idempotency key for a refund: `refund-<payment_id>`.
- RPCs: `language plpgsql security definer set search_path = ''`, fully qualified names, `revoke execute ... from public, anon` (and `authenticated` for service-role-only functions), then explicit grants.
- Error codes are raised as the exception message (`raise exception 'CODE' using errcode = 'P0001'`, not-found codes `P0002`). New codes: `ALREADY_REFUNDED`, `REFUND_NOT_ALLOWED`, `STRIPE_ERROR`, `EXPORT_TOO_LARGE`. Reused: `PAYMENT_NOT_FOUND`, `FORBIDDEN`, `BAD_REQUEST`, `INVALID_PAYMENT_TRANSITION`, `RATE_LIMITED`.
- `public.has_role(...)` already requires an `aal2` JWT; finance read RPCs accept `finance` or `super_admin`; the Audit Log only `super_admin`.
- `payments_export` returns at most 10 000 rows, otherwise `EXPORT_TOO_LARGE`.
- CSV: UTF-8 with BOM, comma-separated, every field quoted, CRLF line ends, amounts in major units with a dot and two decimals, dates ISO 8601 UTC, header row in the UI language; a value starting with `=`, `+`, `-`, `@`, tab or CR is prefixed with `'`.
- Every new UI string exists in both `en.json` and `ru.json` of the app it belongs to, with the same placeholders (`locales.test.ts` enforces it in web and mobile).
- Commits use Conventional Commits (`feat(db): …`, `feat(functions): …`, `feat(web): …`, `feat(mobile): …`, `docs: …`) and carry no `Co-Authored-By` trailer (repository convention).
- Run `npm run db:reset` before `npm run db:test`: `fn:test` leaves rows in the local database.
- The project lives in an iCloud-synced folder: before each commit run `git status --short` and delete any `* 2.*` / `* 2` copies that are not yours.

Deviations from the spec, decided while planning (spec intent kept):

- Routes: Payments is `/admin/payments` (with `?open=<payment id>` for the drawer) inside the Control Center shell, not `/payments` and `/payments/:id`. The shell's side menu is filtered by role, so a finance-only user sees just "Payments"; one layout serves both roles.
- Withdrawn cases stay in `staff_queue`, in the `finished` bucket (like approved/rejected), so staff can still find them; they leave the active buckets.
- The read RPCs live in their own migration (`20261013000700_cc_payments_audit_read.sql`), the refund schema in `…0600_cc_payments_refund.sql`.
- The refund trigger updates `applications.status` directly (and logs `status_change`) instead of calling `transition_application`: only the service role and `postgres` can update `payments`, and a Studio fix by `postgres` must not fail on the actor check.
- `payment_refund_check` does not lock (it runs in its own request); `payment_record_refund` locks the row and, when the webhook got there first, fills in the reason, actor and refund id.
- `payment_rows` also accepts an `id` filter so the drawer can open a payment from a notification link.
- `refund_after_decision` and `refund_failed` notifications link to `/admin/payments?open=<payment id>`.

## Review Focus

- Double click or a network retry on "Refund": exactly one Stripe refund, the second request gets `ALREADY_REFUNDED` without calling Stripe → test in Task 3 ("a retry after success…").
- The webhook `charge.refunded` arrives before the portal records its refund: the application is withdrawn once and the reason and actor still end up on the payment → pgTAP in Task 1 ("webhook first, then the portal record").
- A refund made in the Stripe dashboard after a decision: the application keeps its status and finance is told → pgTAP in Task 1.
- An applicant name like `=HYPERLINK(...)`, `Smith, "Jr"` or Cyrillic text in the CSV: opens in Excel as plain text in the right column → `buildPaymentsCsv` test in Task 5.
- A finance-only user opens a bookmarked `/queue` or `/case/…` link: lands on Payments, never in a redirect loop or an error → routing test in Task 6.

---

## File map

```
supabase/migrations/20261013000500_cc_withdrawn_status.sql        Task 1  enum value only
supabase/migrations/20261013000600_cc_payments_refund.sql         Task 1  transitions, refund columns, trigger, refund RPCs, queue/assign updates
supabase/tests/database/24_cc_payments_refund.test.sql            Task 1
supabase/migrations/20261013000700_cc_payments_audit_read.sql     Task 2  payments_list/export, audit_log_list/entities, indexes
supabase/tests/database/25_cc_payments_audit_read.test.sql        Task 2
shared/database.types.ts, supabase/functions/_shared/database.types.ts   regenerated in Task 2
supabase/functions/_shared/stripe.ts                              Task 3  createRefund, refund.failed
supabase/functions/_shared/http.ts                                Task 3  DB_ERRORS += ALREADY_REFUNDED, REFUND_NOT_ALLOWED
supabase/functions/payment-refund/{handler,index}.ts              Task 3
supabase/functions/stripe-webhook/handler.ts                      Task 3  refund.failed
supabase/functions/tests/fakes.ts, payment-refund.test.ts, stripe-unit.test.ts   Task 3
supabase/config.toml                                              Task 3  [functions.payment-refund]
supabase/functions/_shared/email-templates.ts, notify/handler.ts  Task 4  application_withdrawn, refund_failed, refund_after_decision
supabase/functions/tests/email.test.ts, notify.test.ts            Task 4
web/src/lib/admin/payments.ts (+ __tests__)                       Task 5  types, query ↔ URL, refund rule, CSV, data calls
web/src/components/StatusBadge.tsx, lib/timeline.ts, lib/notifications.ts, locales   Task 5
shared/staff/roles.ts (+ test)                                    Task 6  isFinance
web/src/lib/staff.ts, components/RequireCaseWork.tsx, components/admin/RequireFinance.tsx, AdminLayout.tsx, HeaderControls.tsx, router.tsx   Task 6
web/src/pages/admin/PaymentsPage.tsx (+ test)                     Task 6
web/src/components/admin/PaymentDrawer.tsx, RefundModal.tsx (+ tests)   Task 7
web/src/lib/admin/audit.ts, pages/admin/AuditPage.tsx, components/case/CaseHeader.tsx (+ tests)   Task 8
mobile/src/lib/applications.ts, cases.ts, notifications.ts, staff/queue.ts, app/application/[id]/status.tsx, locales   Task 9
scripts/demo-staff.ts, web/README.md, docs/superpowers/notes/2026-10-13-payments-audit-handoff.md   Task 10
```

---

### Task 1: Withdrawn status and refunds in the database

**Files:**
- Create: `supabase/migrations/20261013000500_cc_withdrawn_status.sql`
- Create: `supabase/migrations/20261013000600_cc_payments_refund.sql`
- Test: `supabase/tests/database/24_cc_payments_refund.test.sql`

**Interfaces:**
- Consumes: `public.mark_payment(text, payment_status, text, text, text)`, `public.log_action(text, text, text, text, jsonb)`, `public.applications_status_effects()` (latest in `20261008000600_staff_notifications.sql`), `public.staff_bucket(...)` and `public.assign_expert(uuid, uuid)` (latest in `20261008000500_staff_queue.sql` / `20261004000500_transitions.sql`).
- Produces (SQL):
  - enum value `application_status.withdrawn`; `status_transitions (s, 'withdrawn', 'system')` for each refundable `s`.
  - `payments` + `refund_reason text`, `refunded_by uuid` (→ `auth.users`, `on delete set null`), `refunded_at timestamptz`, `stripe_refund_id text unique`; check `status <> 'refunded' or refunded_at is not null`.
  - `public.refundable_status(s application_status) returns boolean`.
  - `public.payment_refund_check(p_payment uuid) returns table (payment_intent text, amount integer, currency char(3), application_id uuid)` — service role only. Errors: `PAYMENT_NOT_FOUND`, `ALREADY_REFUNDED`, `REFUND_NOT_ALLOWED`.
  - `public.payment_record_refund(p_payment uuid, p_refund_id text, p_reason text, p_actor uuid) returns public.payments` — service role only. Errors: `PAYMENT_NOT_FOUND`, `ALREADY_REFUNDED`, `INVALID_PAYMENT_TRANSITION`.
  - Trigger `payments_refund_effects`: refundable application → `withdrawn` + `status_change` audit row; otherwise `refund_after_decision` audit row and notification (payload `payment_id`, `application_id`, `application_number`) to every finance and super admin user.
  - `mark_payment` sets `refunded_at` when it refunds.
  - `applications_status_effects`: `to = 'withdrawn'` inserts `application_withdrawn` (payload `application_id`, `application_number`, `amount`, `currency`, `reason`) instead of `status_changed`.
  - `staff_bucket`: `withdrawn` → `finished`. `assign_expert` refuses `withdrawn` cases.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/database/24_cc_payments_refund.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(23);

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
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run db:reset && npm run db:test`
Expected: `24_cc_payments_refund.test.sql` fails (`invalid input value for enum application_status: "withdrawn"` or `function public.payment_refund_check(...) does not exist`).

- [ ] **Step 3: Add the enum value in its own migration**

Create `supabase/migrations/20261013000500_cc_withdrawn_status.sql`:

```sql
-- 2b-2b: final status of an application whose payment was refunded before a decision.
-- Alone in this file: Postgres cannot use a new enum value in the transaction that adds it.
alter type public.application_status add value if not exists 'withdrawn';
```

- [ ] **Step 4: Write the refund migration**

Create `supabase/migrations/20261013000600_cc_payments_refund.sql`:

```sql
-- 2b-2b: refunds. A refunded payment withdraws an undecided application, whichever path refunded it
-- (the portal through payment-refund, or the Stripe dashboard through the charge.refunded webhook).

create or replace function public.refundable_status(s public.application_status) returns boolean
language sql immutable set search_path = '' as $$
  select s in ('draft', 'submitted', 'pre_check', 'under_review', 'additional_evidence', 'committee_review');
$$;

insert into public.status_transitions (from_status, to_status, actor)
select s, 'withdrawn', 'system'
from unnest(enum_range(null::public.application_status)) s
where public.refundable_status(s);

alter table public.payments
  add column refund_reason text,
  add column refunded_by uuid references auth.users (id) on delete set null,
  add column refunded_at timestamptz,
  add column stripe_refund_id text unique;
update public.payments set refunded_at = updated_at where status = 'refunded' and refunded_at is null;
alter table public.payments add constraint payments_refunded_at_required
  check (status <> 'refunded' or refunded_at is not null);

-- Replaces the version from 20261004000800_payments.sql: stamps refunded_at.
create or replace function public.mark_payment(
  p_session_id text, p_status public.payment_status,
  p_payment_intent text default null, p_receipt_url text default null, p_failure_reason text default null
) returns public.payments
language plpgsql security definer set search_path = '' as $$
declare
  v public.payments;
begin
  select * into v from public.payments where stripe_session_id = p_session_id for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = p_status then
    return v;
  end if;
  if not ((v.status = 'pending' and p_status in ('paid', 'failed'))
          or (v.status = 'paid' and p_status = 'refunded')) then
    raise exception 'INVALID_PAYMENT_TRANSITION' using errcode = 'P0001',
      detail = format('%s -> %s', v.status, p_status);
  end if;
  update public.payments set
    status = p_status,
    stripe_payment_intent = coalesce(p_payment_intent, stripe_payment_intent),
    receipt_url = coalesce(p_receipt_url, receipt_url),
    failure_reason = coalesce(p_failure_reason, failure_reason),
    refunded_at = case when p_status = 'refunded' then now() else refunded_at end
  where id = v.id
  returning * into v;
  return v;
end $$;

create or replace function public.payments_refund_effects() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications;
begin
  select * into v_app from public.applications where id = new.application_id for update;
  if public.refundable_status(v_app.status) then
    update public.applications set status = 'withdrawn' where id = v_app.id;
    perform public.log_action('status_change', 'applications', v_app.id::text,
      coalesce(new.refund_reason, 'payment refunded'),
      jsonb_build_object('from', v_app.status, 'to', 'withdrawn', 'payment_id', new.id));
  else
    perform public.log_action('refund_after_decision', 'applications', v_app.id::text, null,
      jsonb_build_object('payment_id', new.id, 'status', v_app.status));
    insert into public.notifications (user_id, type, payload)
    select distinct s.user_id, 'refund_after_decision',
      jsonb_build_object('payment_id', new.id, 'application_id', v_app.id, 'application_number', v_app.application_number)
    from public.staff_roles s where s.role in ('finance', 'super_admin');
  end if;
  return null;
end $$;

create trigger payments_refund_effects after update of status on public.payments
  for each row when (new.status = 'refunded' and old.status is distinct from 'refunded')
  execute function public.payments_refund_effects();

create or replace function public.payment_refund_check(p_payment uuid)
returns table (payment_intent text, amount integer, currency char(3), application_id uuid)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v public.payments;
  v_status public.application_status;
begin
  select * into v from public.payments p where p.id = p_payment;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = 'refunded' then
    raise exception 'ALREADY_REFUNDED' using errcode = 'P0001';
  end if;
  select a.status into v_status from public.applications a where a.id = v.application_id;
  if v.status <> 'paid' or v.stripe_payment_intent is null or not public.refundable_status(v_status) then
    raise exception 'REFUND_NOT_ALLOWED' using errcode = 'P0001',
      detail = format('payment %s, application %s', v.status, v_status);
  end if;
  return query select v.stripe_payment_intent, v.amount, v.currency, v.application_id;
end $$;

create or replace function public.payment_record_refund(p_payment uuid, p_refund_id text, p_reason text, p_actor uuid)
returns public.payments
language plpgsql security definer set search_path = '' as $$
declare
  v public.payments;
begin
  select * into v from public.payments where id = p_payment for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = 'refunded' then
    if v.stripe_refund_id = p_refund_id then
      return v;
    end if;
    if v.stripe_refund_id is not null then
      raise exception 'ALREADY_REFUNDED' using errcode = 'P0001';
    end if;
    -- charge.refunded got here first: keep its status, add who, why and the refund id
    update public.payments set stripe_refund_id = p_refund_id, refund_reason = p_reason, refunded_by = p_actor
    where id = p_payment returning * into v;
    return v;
  end if;
  if v.status <> 'paid' then
    raise exception 'INVALID_PAYMENT_TRANSITION' using errcode = 'P0001',
      detail = format('%s -> refunded', v.status);
  end if;
  update public.payments set status = 'refunded', refund_reason = p_reason, refunded_by = p_actor,
    refunded_at = now(), stripe_refund_id = p_refund_id
  where id = p_payment returning * into v;
  return v;
end $$;

-- Replaces the version from 20261008000600_staff_notifications.sql: withdrawn gets its own notification.
create or replace function public.applications_status_effects() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.payments;
begin
  if new.status = 'withdrawn' then
    select * into v_pay from public.payments
    where application_id = new.id and status = 'refunded' order by refunded_at desc nulls last limit 1;
    insert into public.notifications (user_id, type, payload)
    values (new.applicant_id, 'application_withdrawn',
            jsonb_build_object('application_id', new.id, 'application_number', new.application_number,
                               'amount', v_pay.amount, 'currency', v_pay.currency, 'reason', v_pay.refund_reason));
  else
    insert into public.notifications (user_id, type, payload)
    values (new.applicant_id, 'status_changed',
            jsonb_build_object('application_id', new.id, 'from', old.status, 'to', new.status));
  end if;
  if old.status = 'additional_evidence' then
    update public.evidence_requests set resolved_at = now()
    where application_id = new.id and resolved_at is null;
  end if;
  if new.status = 'committee_review' then
    insert into public.notifications (user_id, type, payload)
    select distinct s.user_id, 'committee_review',
           jsonb_build_object('application_id', new.id, 'application_number', new.application_number)
    from public.staff_roles s
    where s.role = 'committee' and s.user_id <> new.applicant_id;
  end if;
  return null;
end $$;

-- Replaces the version from 20261008000500_staff_queue.sql: withdrawn is finished.
create or replace function public.staff_bucket(
  p_status public.application_status, p_assigned uuid, p_uid uuid, p_latest public.review_recommendation,
  p_voted boolean, p_is_admin boolean, p_is_expert boolean, p_is_committee boolean
) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_status in ('draft', 'submitted', 'pre_check') then null
    when p_is_expert and p_assigned = p_uid and p_status = 'under_review' then 'todo'
    when p_status in ('approved', 'rejected', 'certified', 'withdrawn') then 'finished'
    when p_is_admin then case
      when p_status in ('under_review', 'additional_evidence') and p_assigned is null then 'unassigned'
      when p_status = 'committee_review' then 'decision'
      when p_status = 'under_review' and p_latest in ('approve', 'reject') then 'decision'
      when p_status = 'additional_evidence' then 'waiting'
      else 'review' end
    when p_is_expert and p_assigned = p_uid then
      case when p_status = 'additional_evidence' then 'waiting' else 'finished' end
    when p_is_committee and p_status = 'committee_review' then
      case when p_voted then 'voted' else 'vote' end
    else null end;
$$;

-- Replaces the version from 20261004000500_transitions.sql: a withdrawn case cannot be assigned.
create or replace function public.assign_expert(p_app uuid, p_expert uuid) returns public.applications
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications;
begin
  if not public.has_role('super_admin') then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.staff_roles s where s.user_id = p_expert and s.role = 'expert') then
    raise exception 'NOT_AN_EXPERT' using errcode = 'P0001';
  end if;
  -- nobody reviews their own case
  if exists (select 1 from public.applications a where a.id = p_app and a.applicant_id = p_expert) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  update public.applications set assigned_expert_id = p_expert
  where id = p_app and status not in ('draft', 'approved', 'rejected', 'certified', 'withdrawn')
  returning * into v_app;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform public.log_action('assign_expert', 'applications', p_app::text, null,
    jsonb_build_object('expert_id', p_expert));
  return v_app;
end $$;

revoke execute on function public.payments_refund_effects() from public, anon, authenticated;
revoke execute on function public.payment_refund_check(uuid), public.payment_record_refund(uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.payment_refund_check(uuid), public.payment_record_refund(uuid, text, text, uuid)
  to service_role;
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm run db:reset && npm run db:test`
Expected: all files pass. If `18_staff_queue.test.sql` or `05_transitions.test.sql` counts transitions or buckets exactly, update the expected numbers for the six new `→ withdrawn` rows; never drop the new rows.

- [ ] **Step 6: Lint and commit**

Run: `npm run db:lint` — expected: no warnings for the new functions.

```bash
git add supabase/migrations/20261013000500_cc_withdrawn_status.sql supabase/migrations/20261013000600_cc_payments_refund.sql supabase/tests/database/24_cc_payments_refund.test.sql
git commit -m "feat(db): withdrawn status, refund columns and one refund effect for portal and Stripe refunds"
```

---

### Task 2: Read models for payments and the Audit Log

**Files:**
- Create: `supabase/migrations/20261013000700_cc_payments_audit_read.sql`
- Test: `supabase/tests/database/25_cc_payments_audit_read.test.sql`
- Modify (generated): `shared/database.types.ts`, `supabase/functions/_shared/database.types.ts`

**Interfaces:**
- Consumes: `public.require_super_admin()` (2b-1), Task 1 columns.
- Produces (SQL):
  - `public.require_finance() returns void` — `FORBIDDEN` unless finance or super admin.
  - `public.payments_list(p_filter jsonb default '{}', p_limit int default 50, p_offset int default 0)` and `public.payments_export(p_filter jsonb default '{}')` returning rows `id uuid, application_id uuid, application_number text, application_status application_status, applicant_name text, applicant_email text, organization_name text, category_name jsonb, country_code char(2), amount integer, currency char(3), status payment_status, receipt_url text, failure_reason text, refund_reason text, refunded_at timestamptz, refunded_by_name text, stripe_refund_id text, created_at timestamptz, updated_at timestamptz` (+ `total_count bigint` in `payments_list`). Filter keys: `id`, `status` (array), `from`, `to` (ISO dates, inclusive), `currency`, `country`, `q` (application number prefix). Errors: `FORBIDDEN`, `BAD_REQUEST`, `EXPORT_TOO_LARGE`.
  - `public.audit_log_list(p_filter jsonb default '{}', p_limit int default 50, p_offset int default 0)` returning `id bigint, created_at timestamptz, actor_id uuid, actor_name text, actor_email text, action text, entity text, entity_id text, old_value jsonb, new_value jsonb, reason text, ip text, total_count bigint`. Filter keys: `entity`, `entity_id`, `action`, `actor` (substring of name or e-mail), `from`, `to`. Errors: `FORBIDDEN`, `BAD_REQUEST`.
  - `public.audit_log_entities() returns setof text`.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/database/25_cc_payments_audit_read.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'applicant@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'finance@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'expert@test.local'),
  ('00000000-0000-0000-0000-000000000005', 'admin@test.local');
update public.profiles set full_name = 'Aigerim Applicant' where id = '00000000-0000-0000-0000-00000000000a';
update public.profiles set full_name = 'Fatima Finance' where id = '00000000-0000-0000-0000-00000000000f';
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000f', 'finance'),
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-000000000005', 'super_admin');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, application_number) values
  ('35000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'One', 'KZ', 'under_review', 'APP-2026-800001'),
  ('35000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Two', 'TR', 'draft', 'APP-2026-800002');
insert into public.payments (id, application_id, amount, currency, status, stripe_session_id, created_at) values
  ('45000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001', 15000, 'USD', 'paid', 'cs_l1', '2026-10-01 10:00+00'),
  ('45000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000002', 15000, 'USD', 'failed', 'cs_l2', '2026-10-05 10:00+00');

-- payments
select pg_temp.login('00000000-0000-0000-0000-00000000000f');
set local role authenticated;
select is((select count(*)::int from public.payments_list('{"q":"APP-2026-8"}')), 2, 'finance lists payments');
select is((select applicant_name || ' / ' || applicant_email from public.payments_list('{"q":"APP-2026-800001"}')),
  'Aigerim Applicant / applicant@test.local', 'rows carry the applicant name and e-mail');
select is((select total_count::int from public.payments_list('{"q":"app-2026-8"}', 1, 0)), 2,
  'total_count counts all matches; q is case-insensitive');
select is((select count(*)::int from public.payments_list('{"q":"APP-2026-8","status":["failed"]}')), 1, 'status filter');
select is((select count(*)::int from public.payments_list('{"q":"APP-2026-8","from":"2026-10-02","to":"2026-10-05"}')), 1,
  'date filter is inclusive of the end day');
select is((select count(*)::int from public.payments_list('{"country":"tr","q":"APP-2026-8"}')), 1, 'country filter');
select is((select application_number from public.payments_list('{"id":"45000000-0000-0000-0000-000000000001"}')),
  'APP-2026-800001', 'one payment by id');
select throws_ok($$ select * from public.payments_list('{"status":["lost"]}') $$, 'P0001', 'BAD_REQUEST', 'unknown status');
select throws_ok($$ select * from public.payments_list('{"from":"yesterday"}') $$, 'P0001', 'BAD_REQUEST', 'bad date');
select is((select count(*)::int from public.payments_export('{"q":"APP-2026-8"}')), 2, 'finance exports');
select throws_ok($$ select * from public.audit_log_list() $$, 'P0001', 'FORBIDDEN', 'finance cannot read the audit log');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000f', 'aal1');
set local role authenticated;
select throws_ok($$ select * from public.payments_list() $$, 'P0001', 'FORBIDDEN', 'not without MFA');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select * from public.payments_export() $$, 'P0001', 'FORBIDDEN', 'an expert cannot export payments');
reset role;

-- audit log
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select ok((select count(*) > 0 from public.audit_log_list('{"entity":"payments","entity_id":"45000000-0000-0000-0000-000000000001"}')),
  'the super admin reads the history of a payment');
select ok((select bool_and(entity = 'payments') from public.audit_log_list('{"entity":"payments"}')), 'entity filter');
select ok('payments' in (select public.audit_log_entities()), 'entities for the filter');
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run db:reset && npm run db:test`
Expected: `25_cc_payments_audit_read.test.sql` fails with `function public.payments_list(unknown) does not exist`.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20261013000700_cc_payments_audit_read.sql`:

```sql
-- 2b-2b: read models for the Payments page, its CSV export and the Audit Log viewer.

create index if not exists payments_created_at_idx on public.payments (created_at desc);
create index if not exists audit_log_created_at_idx on public.audit_log (created_at desc);

create or replace function public.require_finance() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.has_role('finance') or public.has_role('super_admin')) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
end $$;

-- Shared by payments_list and payments_export; not callable by clients.
create or replace function public.payment_rows(p_filter jsonb)
returns table (
  id uuid, application_id uuid, application_number text, application_status public.application_status,
  applicant_name text, applicant_email text, organization_name text, category_name jsonb, country_code char(2),
  amount integer, currency char(3), status public.payment_status, receipt_url text, failure_reason text,
  refund_reason text, refunded_at timestamptz, refunded_by_name text, stripe_refund_id text,
  created_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_id uuid;
  v_status public.payment_status[];
  v_from date;
  v_to date;
begin
  begin
    v_id := nullif(f ->> 'id', '')::uuid;
    if f ? 'status' then
      v_status := array(select jsonb_array_elements_text(f -> 'status'))::public.payment_status[];
    end if;
    v_from := nullif(f ->> 'from', '')::date;
    v_to := nullif(f ->> 'to', '')::date;
  exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow
                 or invalid_parameter_value then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end;
  return query
    select p.id, p.application_id, a.application_number, a.status,
           pr.full_name, u.email::text, o.name, c.name, a.country_code,
           p.amount, p.currency, p.status, p.receipt_url, p.failure_reason,
           p.refund_reason, p.refunded_at, rb.full_name, p.stripe_refund_id, p.created_at, p.updated_at
    from public.payments p
    join public.applications a on a.id = p.application_id
    left join public.profiles pr on pr.id = a.applicant_id
    left join auth.users u on u.id = a.applicant_id
    left join public.organizations o on o.id = a.organization_id
    left join public.record_categories c on c.id = a.category_id
    left join public.profiles rb on rb.id = p.refunded_by
    where (v_id is null or p.id = v_id)
      and (v_status is null or p.status = any (v_status))
      and (v_from is null or p.created_at >= v_from)
      and (v_to is null or p.created_at < v_to + 1)
      and (nullif(f ->> 'currency', '') is null or p.currency = upper(f ->> 'currency'))
      and (nullif(f ->> 'country', '') is null or a.country_code = upper(f ->> 'country'))
      and (nullif(btrim(f ->> 'q'), '') is null or a.application_number ilike upper(btrim(f ->> 'q')) || '%')
    order by p.created_at desc, p.id;
end $$;

create or replace function public.payments_list(p_filter jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0)
returns table (
  id uuid, application_id uuid, application_number text, application_status public.application_status,
  applicant_name text, applicant_email text, organization_name text, category_name jsonb, country_code char(2),
  amount integer, currency char(3), status public.payment_status, receipt_url text, failure_reason text,
  refund_reason text, refunded_at timestamptz, refunded_by_name text, stripe_refund_id text,
  created_at timestamptz, updated_at timestamptz, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_finance();
  return query
    select r.*, count(*) over () from public.payment_rows(p_filter) r
    limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.payments_export(p_filter jsonb default '{}'::jsonb)
returns table (
  id uuid, application_id uuid, application_number text, application_status public.application_status,
  applicant_name text, applicant_email text, organization_name text, category_name jsonb, country_code char(2),
  amount integer, currency char(3), status public.payment_status, receipt_url text, failure_reason text,
  refund_reason text, refunded_at timestamptz, refunded_by_name text, stripe_refund_id text,
  created_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_finance();
  if (select count(*) from public.payment_rows(p_filter)) > 10000 then
    raise exception 'EXPORT_TOO_LARGE' using errcode = 'P0001';
  end if;
  return query select * from public.payment_rows(p_filter);
end $$;

create or replace function public.audit_log_list(p_filter jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0)
returns table (
  id bigint, created_at timestamptz, actor_id uuid, actor_name text, actor_email text, action text,
  entity text, entity_id text, old_value jsonb, new_value jsonb, reason text, ip text, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_from date;
  v_to date;
  v_actor text := nullif(btrim(f ->> 'actor'), '');
begin
  perform public.require_super_admin();
  begin
    v_from := nullif(f ->> 'from', '')::date;
    v_to := nullif(f ->> 'to', '')::date;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end;
  return query
    select l.id, l.created_at, l.actor_id, pr.full_name, u.email::text, l.action, l.entity, l.entity_id,
           l.old_value, l.new_value, l.reason, host(l.ip), count(*) over ()
    from public.audit_log l
    left join public.profiles pr on pr.id = l.actor_id
    left join auth.users u on u.id = l.actor_id
    where (nullif(f ->> 'entity', '') is null or l.entity = f ->> 'entity')
      and (nullif(f ->> 'entity_id', '') is null or l.entity_id = f ->> 'entity_id')
      and (nullif(f ->> 'action', '') is null or l.action = f ->> 'action')
      and (v_actor is null or pr.full_name ilike '%' || v_actor || '%' or u.email ilike '%' || v_actor || '%')
      and (v_from is null or l.created_at >= v_from)
      and (v_to is null or l.created_at < v_to + 1)
    order by l.created_at desc, l.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.audit_log_entities() returns setof text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return query select distinct l.entity from public.audit_log l order by 1;
end $$;

revoke execute on function public.payment_rows(jsonb) from public, anon, authenticated;
revoke execute on function public.require_finance(), public.payments_list(jsonb, int, int), public.payments_export(jsonb),
  public.audit_log_list(jsonb, int, int), public.audit_log_entities() from public, anon;
grant execute on function public.require_finance(), public.payments_list(jsonb, int, int), public.payments_export(jsonb),
  public.audit_log_list(jsonb, int, int), public.audit_log_entities() to authenticated;
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm run db:reset && npm run db:test`
Expected: all files pass.

- [ ] **Step 5: Regenerate types and check the functions still compile**

Run: `npm run db:types && npm run fn:check && npm --prefix web run typecheck`
Expected: `shared/database.types.ts` gains `withdrawn`, the refund columns and the new functions. `web` typecheck now fails only in `web/src/components/StatusBadge.tsx` (`Record<AppStatus, string>` misses `withdrawn`) — Task 5 fixes it; nothing else may fail. `cd mobile && npx tsc --noEmit` fails only in `mobile/src/lib/applications.ts` (Task 9).

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261013000700_cc_payments_audit_read.sql supabase/tests/database/25_cc_payments_audit_read.test.sql shared/database.types.ts supabase/functions/_shared/database.types.ts
git commit -m "feat(db): payments list and export for finance, audit log list for the super admin"
```

---

### Task 3: `payment-refund` Edge Function and the `refund.failed` webhook

**Files:**
- Modify: `supabase/functions/_shared/stripe.ts`
- Modify: `supabase/functions/_shared/http.ts` (`DB_ERRORS`)
- Create: `supabase/functions/payment-refund/handler.ts`, `supabase/functions/payment-refund/index.ts`
- Modify: `supabase/functions/stripe-webhook/handler.ts`
- Modify: `supabase/functions/tests/fakes.ts`
- Modify: `supabase/config.toml`
- Test: `supabase/functions/tests/payment-refund.test.ts`, `supabase/functions/tests/stripe-unit.test.ts`

**Interfaces:**
- Consumes: Task 1 `payment_refund_check`, `payment_record_refund`; existing `requireUser` (`_shared/auth.ts`), `enforceRateLimit`, `log_action_as(p_action, p_entity, p_entity_id, p_actor, p_reason, p_data, p_ip, p_request_id)`.
- Produces:
  - `StripeGateway.createRefund(p: RefundParams): Promise<{ id: string; status: string }>`; `RefundParams = { paymentIntent: string; idempotencyKey: string; metadata: Record<string, string> }`.
  - `StripeEventLite.refund?: { id: string; payment_intent: string | null; status: string; failure_reason: string | null }`.
  - `PaymentAction` += `{ kind: "refund_failed"; paymentIntent: string; refundId: string; reason: string | null }`.
  - `fakeStripe()` += `refunds: RefundParams[]`, `refundStatus: string` (default `"succeeded"`), `refundError: Error | null`, `onRefund: (() => Promise<void>) | null`.
  - HTTP `POST /functions/v1/payment-refund` body `{ payment_id, reason }` → `200 { payment, application_status }`; errors `400 BAD_REQUEST`, `403 FORBIDDEN`, `404 PAYMENT_NOT_FOUND`, `409 ALREADY_REFUNDED | REFUND_NOT_ALLOWED`, `429 RATE_LIMITED`, `502 STRIPE_ERROR`.
  - Notification type `refund_failed` (payload `payment_id`, `application_id`, `application_number`, `reason`) to finance and super admin users.

- [ ] **Step 1: Write the failing unit test for the event mapping**

Append to `supabase/functions/tests/stripe-unit.test.ts`:

```ts
Deno.test("refund.failed maps to a refund_failed action", () => {
  const a = mapStripeEvent({
    id: "evt_1", type: "refund.failed",
    refund: { id: "re_1", payment_intent: "pi_1", status: "failed", failure_reason: "expired_or_canceled_card" },
  });
  assertEquals(a, { kind: "refund_failed", paymentIntent: "pi_1", refundId: "re_1", reason: "expired_or_canceled_card" });
});

Deno.test("refund.failed without a payment intent is ignored", () => {
  const a = mapStripeEvent({ id: "evt_2", type: "refund.failed", refund: { id: "re_2", payment_intent: null, status: "failed", failure_reason: null } });
  assertEquals(a, { kind: "ignore" });
});
```

(If the file does not import `assertEquals` and `mapStripeEvent` yet, add `import { assertEquals } from "@std/assert";` and `import { mapStripeEvent } from "../_shared/stripe.ts";`.)

- [ ] **Step 2: Write the failing integration test**

Create `supabase/functions/tests/payment-refund.test.ts`:

```ts
import { assert, assertEquals } from "@std/assert";
import { makeHandler } from "../payment-refund/handler.ts";
import { makeHandler as makeWebhook } from "../stripe-webhook/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, createTestUser, localDeps, makeStaff, signInAal2, underReviewApplication } from "./helpers.ts";
import { fakeStripe } from "./fakes.ts";

async function setup() {
  const d = await localDeps();
  const svc = serviceClient(d);
  const applicant = await createTestUser(d);
  const appId = await underReviewApplication(d, applicant);
  const intent = `pi_${crypto.randomUUID()}`;
  const { data: pay, error } = await svc.from("payments").update({ stripe_payment_intent: intent })
    .eq("application_id", appId).select("id").single();
  if (error) throw error;
  const finance = await createTestUser(d, { fullName: "Fatima Finance" });
  await makeStaff(d, finance.id, "finance");
  const financeJwt = await signInAal2(d, finance.email, finance.password);
  const stripe = fakeStripe();
  return { d, svc, applicant, appId, paymentId: pay.id as string, intent, finance, financeJwt, stripe, handler: makeHandler({ ...d, stripe }) };
}

const refund = (s: Awaited<ReturnType<typeof setup>>, jwt = s.financeJwt, reason = "Duplicate payment") =>
  call(s.handler, "payment-refund", { jwt, body: { payment_id: s.paymentId, reason } });

Deno.test("finance refunds a paid payment: Stripe is called once with the idempotency key, the case is withdrawn", async () => {
  const s = await setup();
  const r = await refund(s);
  assertEquals(r.status, 200);
  assertEquals(r.body.application_status, "withdrawn");
  assertEquals(s.stripe.refunds.length, 1);
  assertEquals(s.stripe.refunds[0].paymentIntent, s.intent);
  assertEquals(s.stripe.refunds[0].idempotencyKey, `refund-${s.paymentId}`);
  const { data: pay } = await s.svc.from("payments").select("status, refund_reason, refunded_by, stripe_refund_id").eq("id", s.paymentId).single();
  assertEquals(pay?.status, "refunded");
  assertEquals(pay?.refund_reason, "Duplicate payment");
  assertEquals(pay?.refunded_by, s.finance.id);
  assert(pay?.stripe_refund_id?.startsWith("re_"));
  const { count } = await s.svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", s.applicant.id).eq("type", "application_withdrawn");
  assertEquals(count, 1);
});

Deno.test("a retry after success gets ALREADY_REFUNDED without calling Stripe again", async () => {
  const s = await setup();
  await refund(s);
  const again = await refund(s);
  assertEquals(again.status, 409);
  assertEquals(again.body.error, "ALREADY_REFUNDED");
  assertEquals(s.stripe.refunds.length, 1);
});

Deno.test("a Stripe error writes nothing", async () => {
  const s = await setup();
  s.stripe.refundError = new Error("card_declined");
  const r = await refund(s);
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "STRIPE_ERROR");
  const { data } = await s.svc.from("payments").select("status").eq("id", s.paymentId).single();
  assertEquals(data?.status, "paid");
});

Deno.test("a refund Stripe reports as failed writes nothing", async () => {
  const s = await setup();
  s.stripe.refundStatus = "failed";
  const r = await refund(s);
  assertEquals(r.status, 502);
  const { data } = await s.svc.from("payments").select("status").eq("id", s.paymentId).single();
  assertEquals(data?.status, "paid");
});

Deno.test("a decided application cannot be refunded", async () => {
  const s = await setup();
  await s.svc.from("applications").update({ status: "approved" }).eq("id", s.appId);
  const r = await refund(s);
  assertEquals(r.status, 409);
  assertEquals(r.body.error, "REFUND_NOT_ALLOWED");
  assertEquals(s.stripe.refunds.length, 0);
});

Deno.test("only finance or super admin with MFA may refund", async () => {
  const s = await setup();
  const expert = await createTestUser(s.d);
  await makeStaff(s.d, expert.id, "expert");
  const expertJwt = await signInAal2(s.d, expert.email, expert.password);
  assertEquals((await refund(s, expertJwt)).status, 403);
  assertEquals((await refund(s, s.finance.jwt)).status, 403); // aal1 token from sign-in without MFA
  assertEquals(s.stripe.refunds.length, 0);
});

Deno.test("a reason shorter than 5 characters is refused", async () => {
  const s = await setup();
  const r = await refund(s, s.financeJwt, " ab ");
  assertEquals(r.status, 400);
  assertEquals(r.body.error, "BAD_REQUEST");
});

Deno.test("if recording fails after Stripe accepted, the attempt is logged with the reason", async () => {
  const s = await setup();
  s.stripe.onRefund = async () => {
    // someone else recorded a different refund in between
    await s.svc.rpc("payment_record_refund", { p_payment: s.paymentId, p_refund_id: "re_other", p_reason: "other", p_actor: s.finance.id });
  };
  const r = await refund(s);
  assertEquals(r.status, 409);
  const { count } = await s.svc.from("audit_log").select("id", { count: "exact", head: true })
    .eq("action", "refund_record_failed").eq("entity_id", s.paymentId).eq("reason", "Duplicate payment");
  assertEquals(count, 1);
});

Deno.test("webhook refund.failed is logged and finance is notified", async () => {
  const s = await setup();
  const webhook = makeWebhook({ ...s.d, stripe: s.stripe });
  const body = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`, type: "refund.failed",
    refund: { id: "re_failed", payment_intent: s.intent, status: "failed", failure_reason: "expired_or_canceled_card" },
  });
  const r = await call(webhook, "stripe-webhook", { body, headers: { "stripe-signature": "valid" } });
  assertEquals(r.status, 200);
  const { count: logged } = await s.svc.from("audit_log").select("id", { count: "exact", head: true })
    .eq("action", "refund_failed").eq("entity_id", s.paymentId);
  assertEquals(logged, 1);
  const { count: told } = await s.svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", s.finance.id).eq("type", "refund_failed");
  assertEquals(told, 1);
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npm run db:reset && deno test --allow-all --config supabase/functions/deno.json supabase/functions/tests/payment-refund.test.ts supabase/functions/tests/stripe-unit.test.ts`
Expected: FAIL — `Module not found "…/payment-refund/handler.ts"`; the unit tests fail on `refund` / `refund_failed`.

- [ ] **Step 4: Extend the Stripe gateway**

In `supabase/functions/_shared/stripe.ts`:

Add after `CheckoutParams`:

```ts
export interface RefundParams {
  paymentIntent: string;
  idempotencyKey: string;
  metadata: Record<string, string>;
}
```

Add to `StripeEventLite`:

```ts
  refund?: { id: string; payment_intent: string | null; status: string; failure_reason: string | null };
```

Add to `StripeGateway`:

```ts
  createRefund(p: RefundParams): Promise<{ id: string; status: string }>;
```

Add to the `PaymentAction` union:

```ts
  | { kind: "refund_failed"; paymentIntent: string; refundId: string; reason: string | null }
```

In `toLite`, before the final `return`:

```ts
  if (ev.type.startsWith("refund.")) {
    return {
      id: ev.id,
      type: ev.type,
      refund: {
        id: String(obj.id),
        payment_intent: idOf(obj.payment_intent),
        status: String(obj.status),
        failure_reason: typeof obj.failure_reason === "string" ? obj.failure_reason : null,
      },
    };
  }
```

In `realStripe`, add:

```ts
    async createRefund(p) {
      const r = await stripe.refunds.create(
        { payment_intent: p.paymentIntent, metadata: p.metadata },
        { idempotencyKey: p.idempotencyKey },
      );
      return { id: r.id, status: r.status ?? "pending" };
    },
```

In `mapStripeEvent`, before `default`:

```ts
    case "refund.failed": {
      const r = ev.refund;
      return r && r.payment_intent
        ? { kind: "refund_failed", paymentIntent: r.payment_intent, refundId: r.id, reason: r.failure_reason }
        : { kind: "ignore" };
    }
```

- [ ] **Step 5: Extend the fake**

In `supabase/functions/tests/fakes.ts`, change `fakeStripe` to:

```ts
import type { CheckoutParams, RefundParams, StripeEventLite, StripeGateway } from "../_shared/stripe.ts";

type FakeStripe = StripeGateway & {
  sessions: CheckoutParams[];
  expired: string[];
  statuses: Map<string, "open" | "expired" | "complete">;
  refunds: RefundParams[];
  refundStatus: string;
  refundError: Error | null;
  onRefund: (() => Promise<void>) | null;
};

export function fakeStripe(): FakeStripe {
  const refundIds = new Map<string, string>(); // idempotency key -> refund id, as Stripe does
  const fake: FakeStripe = {
    sessions: [],
    expired: [],
    statuses: new Map(),
    refunds: [],
    refundStatus: "succeeded",
    refundError: null,
    onRefund: null,
    createCheckoutSession(p) {
      fake.sessions.push(p);
      const id = `cs_test_${crypto.randomUUID()}`;
      return Promise.resolve({ id, url: `https://checkout.stripe.test/${id}` });
    },
    expireSession(id) {
      fake.expired.push(id);
      return Promise.resolve();
    },
    retrieveSessionStatus(id) {
      return Promise.resolve(fake.statuses.get(id) ?? "open");
    },
    async createRefund(p) {
      if (fake.refundError) throw fake.refundError;
      fake.refunds.push(p);
      if (fake.onRefund) await fake.onRefund();
      const id = refundIds.get(p.idempotencyKey) ?? `re_test_${crypto.randomUUID()}`;
      refundIds.set(p.idempotencyKey, id);
      return { id, status: fake.refundStatus };
    },
    parseWebhook(payload, signature) {
      if (signature !== "valid") return Promise.reject(new Error("bad signature"));
      return Promise.resolve(JSON.parse(payload) as StripeEventLite);
    },
  };
  return fake;
}
```

(Keep `memoryMailer` unchanged; the existing tests use `stripe.sessions`, `stripe.expired`, `stripe.statuses`, which still exist.)

- [ ] **Step 6: Map the new database errors**

In `supabase/functions/_shared/http.ts`, add to `DB_ERRORS`:

```ts
  ALREADY_REFUNDED: 409,
  REFUND_NOT_ALLOWED: 409,
```

- [ ] **Step 7: Write the handler**

Create `supabase/functions/payment-refund/handler.ts`:

```ts
import { requireUser } from "../_shared/auth.ts";
import { type Db, serviceClient, userClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, isUuid, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";
import type { StripeGateway } from "../_shared/stripe.ts";

export interface PaymentRefundDeps extends BaseDeps {
  stripe: StripeGateway;
}

const REASON_MIN = 5;
const REASON_MAX = 500;

// has_role requires aal2, so a finance user without MFA is refused here too.
async function isFinanceStaff(db: Db): Promise<boolean> {
  for (const r of ["finance", "super_admin"] as const) {
    const { data, error } = await db.rpc("has_role", { r });
    if (error) throw fromDbError(error);
    if (data === true) return true;
  }
  return false;
}

export function makeHandler(deps: PaymentRefundDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const caller = await requireUser(deps, req);
    if (!(await isFinanceStaff(userClient(deps, req)))) throw new HttpError(403, "FORBIDDEN");

    const body = await readJson<{ payment_id?: unknown; reason?: unknown }>(req);
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!isUuid(body.payment_id) || reason.length < REASON_MIN || reason.length > REASON_MAX) {
      throw new HttpError(400, "BAD_REQUEST");
    }
    const paymentId = body.payment_id;

    const svc = serviceClient(deps);
    await enforceRateLimit(svc, `payment-refund:${caller.id}`, 30, 3600);

    const { data: rows, error: checkError } = await svc.rpc("payment_refund_check", { p_payment: paymentId });
    if (checkError) throw fromDbError(checkError);
    const check = rows?.[0];
    if (!check) throw new HttpError(404, "PAYMENT_NOT_FOUND");

    let refund: { id: string; status: string };
    try {
      refund = await deps.stripe.createRefund({
        paymentIntent: check.payment_intent,
        idempotencyKey: `refund-${paymentId}`,
        metadata: { payment_id: paymentId, application_id: check.application_id },
      });
    } catch (e) {
      console.error("stripe refund failed", e);
      throw new HttpError(502, "STRIPE_ERROR", e instanceof Error ? e.message : String(e));
    }
    if (refund.status !== "succeeded" && refund.status !== "pending") {
      throw new HttpError(502, "STRIPE_ERROR", `refund ${refund.status}`);
    }

    const { data: payment, error: recordError } = await svc.rpc("payment_record_refund", {
      p_payment: paymentId, p_refund_id: refund.id, p_reason: reason, p_actor: caller.id,
    });
    if (recordError) {
      // Stripe has the money back; keep the reason so staff can match it with the webhook's record
      const { error: logError } = await svc.rpc("log_action_as", {
        p_actor: caller.id,
        p_action: "refund_record_failed",
        p_entity: "payments",
        p_entity_id: paymentId,
        p_reason: reason,
        p_data: { stripe_refund_id: refund.id, error: recordError.message },
        p_ip: clientIp(req),
        p_request_id: requestId(req),
      });
      if (logError) console.error("refund_record_failed not logged", logError);
      throw fromDbError(recordError);
    }

    const { data: app, error: appError } = await svc.from("applications").select("status").eq("id", check.application_id).single();
    if (appError) throw fromDbError(appError);
    return json({ payment, application_status: app.status });
  });
}
```

Create `supabase/functions/payment-refund/index.ts`:

```ts
import { baseDepsFromEnv, requireEnv } from "../_shared/env.ts";
import { realStripe } from "../_shared/stripe.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  stripe: realStripe(requireEnv("STRIPE_SECRET_KEY"), requireEnv("STRIPE_WEBHOOK_SECRET")),
}));
```

- [ ] **Step 8: Handle `refund.failed` in the webhook**

In `supabase/functions/stripe-webhook/handler.ts`, add after `notifyPaid`:

```ts
async function refundFailed(svc: Db, action: { paymentIntent: string; refundId: string; reason: string | null }, eventId: string) {
  const { data: pay, error } = await svc.from("payments")
    .select("id, application_id, applications(application_number)").eq("stripe_payment_intent", action.paymentIntent).maybeSingle();
  if (error) throw fromDbError(error);
  if (!pay) return;
  const { error: logError } = await svc.rpc("log_action_as", {
    p_action: "refund_failed",
    p_entity: "payments",
    p_entity_id: pay.id,
    p_reason: action.reason ?? undefined,
    p_data: { event_id: eventId, refund_id: action.refundId },
  });
  if (logError) throw fromDbError(logError);
  const { data: staff, error: staffError } = await svc.from("staff_roles").select("user_id").in("role", ["finance", "super_admin"]);
  if (staffError) throw fromDbError(staffError);
  const number = (pay.applications as { application_number: string | null } | null)?.application_number ?? null;
  const rows = [...new Set((staff ?? []).map((s) => s.user_id))].map((user_id) => ({
    user_id,
    type: "refund_failed",
    payload: { payment_id: pay.id, application_id: pay.application_id, application_number: number, reason: action.reason },
  }));
  if (rows.length) {
    const { error: insertError } = await svc.from("notifications").insert(rows);
    if (insertError) throw fromDbError(insertError);
  }
}
```

and in `makeHandler`, after the `if (action.kind === "mark") { … }` block:

```ts
    if (action.kind === "refund_failed") await refundFailed(svc, action, ev.id);
```

- [ ] **Step 9: Register the function**

In `supabase/config.toml`, after `[functions.staff-invite]`:

```toml
[functions.payment-refund]
verify_jwt = true
import_map = "./functions/deno.json"
```

- [ ] **Step 10: Run the function tests**

Run: `npm run db:reset && npm run fn:check && npm run fn:test`
Expected: all tests pass, including the existing `payments.test.ts` (the webhook's `charge.refunded` path now also withdraws the draft application in its last test; it asserts only the payment status, so it still passes).

- [ ] **Step 11: Commit**

```bash
git add supabase/functions/_shared/stripe.ts supabase/functions/_shared/http.ts supabase/functions/payment-refund supabase/functions/stripe-webhook/handler.ts supabase/functions/tests/fakes.ts supabase/functions/tests/payment-refund.test.ts supabase/functions/tests/stripe-unit.test.ts supabase/config.toml
git commit -m "feat(functions): payment-refund refunds through Stripe once and records who and why; webhook handles refund.failed"
```

---

### Task 4: E-mails for withdrawal and refund problems

**Files:**
- Modify: `supabase/functions/_shared/email-templates.ts`
- Modify: `supabase/functions/notify/handler.ts`
- Test: `supabase/functions/tests/email.test.ts`, `supabase/functions/tests/notify.test.ts`

**Interfaces:**
- Consumes: notification types from Tasks 1 and 3: `application_withdrawn` (`amount`, `currency`, `reason`), `refund_failed` and `refund_after_decision` (`payment_id`, `application_number`).
- Produces: `EmailType` += `"application_withdrawn" | "refund_failed" | "refund_after_decision"`; template data keys `amount`, `reason`, `application_number`, `record_title`, `payment_url`; `STATUS` labels for `withdrawn`; `notify` e-mails the three types; staff payment types get `payment_url = {portalUrl}/admin/payments?open={payment_id}`.

- [ ] **Step 1: Write the failing template tests**

Append to `supabase/functions/tests/email.test.ts`:

```ts
Deno.test("withdrawal e-mail in Russian names the amount and the reason", () => {
  const m = renderEmail("application_withdrawn", "ru", {
    record_title: "Most push-ups", application_number: "APP-2026-000010", amount: "150.00 USD", reason: "Двойная оплата",
  });
  assertEquals(m.subject, "GBR: заявка отозвана, оплата возвращена");
  assertStringIncludes(m.text, "150.00 USD");
  assertStringIncludes(m.text, "Двойная оплата");
});

Deno.test("refund problems reach staff with a link to the payment", () => {
  const failed = renderEmail("refund_failed", "en", {
    application_number: "APP-2026-000011", reason: "expired_or_canceled_card", payment_url: "https://portal.example/admin/payments?open=p1", record_title: "",
  });
  assertEquals(failed.subject, "GBR: a refund failed");
  assertStringIncludes(failed.html, 'href="https://portal.example/admin/payments?open=p1"');
  const late = renderEmail("refund_after_decision", "en", {
    application_number: "APP-2026-000012", payment_url: "https://portal.example/admin/payments?open=p2", record_title: "",
  });
  assertEquals(late.subject, "GBR: a payment was refunded after the decision");
  assertStringIncludes(late.text, "APP-2026-000012");
});
```

- [ ] **Step 2: Write the failing notify tests**

Append to `supabase/functions/tests/notify.test.ts`:

```ts
Deno.test("a withdrawal is e-mailed with the amount in major units and the reason", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "application_withdrawn", { amount: 15000, currency: "USD", reason: "Duplicate payment" });
  const mailer = memoryMailer();
  const r = await call(makeHandler({ ...s.d, mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body.sent, true);
  assertStringIncludes(mailer.sent[0].text, "150.00 USD");
  assertStringIncludes(mailer.sent[0].text, "Duplicate payment");
});

Deno.test("refund_failed is e-mailed to staff with a portal link to the payment", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "refund_failed", { payment_id: "pay-1", application_number: "APP-1", reason: "card" });
  const mailer = memoryMailer();
  await call(makeHandler({ ...s.d, mailer, portalUrl: "https://portal.example/" }), "notify",
    { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertStringIncludes(mailer.sent[0].text, "https://portal.example/admin/payments?open=pay-1");
  assert(!mailer.sent[0].text.includes("/a/"), "no applicant app link");
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `npm run db:reset && deno test --allow-all --config supabase/functions/deno.json supabase/functions/tests/email.test.ts supabase/functions/tests/notify.test.ts`
Expected: FAIL — type errors for the unknown e-mail types, then `sent: false, reason: NOT_EMAILED_TYPE`.

- [ ] **Step 4: Add the templates**

In `supabase/functions/_shared/email-templates.ts`:

Extend `EmailType`:

```ts
  | "staff_roles_granted"
  | "application_withdrawn"
  | "refund_failed"
  | "refund_after_decision";
```

Add to `STATUS.en`: `withdrawn: "Withdrawn — payment refunded",` and to `STATUS.ru`: `withdrawn: "Отозвана, оплата возвращена",`.

Add to `TEMPLATES.en`:

```ts
    application_withdrawn: {
      subject: "GBR: application withdrawn, payment refunded",
      lines: [
        "We refunded {amount} for the application {application_number} “{record_title}”. The application is withdrawn.",
        "Reason: {reason}",
        "The money usually reaches your card in 5–10 business days. To apply again, start a new application in the app.",
      ],
    },
    refund_failed: {
      subject: "GBR: a refund failed",
      lines: ["Stripe could not complete the refund for application {application_number} ({reason}).", "Open the payment: {payment_url}"],
    },
    refund_after_decision: {
      subject: "GBR: a payment was refunded after the decision",
      lines: [
        "The payment for application {application_number} was refunded in Stripe after GBR decided on it. The application kept its status.",
        "Open the payment: {payment_url}",
      ],
    },
```

Add to `TEMPLATES.ru`:

```ts
    application_withdrawn: {
      subject: "GBR: заявка отозвана, оплата возвращена",
      lines: [
        "Мы вернули {amount} за заявку {application_number} «{record_title}». Заявка отозвана.",
        "Причина: {reason}",
        "Обычно деньги приходят на карту за 5–10 рабочих дней. Чтобы подать снова, создайте новую заявку в приложении.",
      ],
    },
    refund_failed: {
      subject: "GBR: возврат не прошёл",
      lines: ["Stripe не смог провести возврат по заявке {application_number} ({reason}).", "Открыть платёж: {payment_url}"],
    },
    refund_after_decision: {
      subject: "GBR: оплату вернули после решения",
      lines: [
        "Оплату по заявке {application_number} вернули в Stripe уже после решения GBR. Статус заявки не изменился.",
        "Открыть платёж: {payment_url}",
      ],
    },
```

Change `URL_KEYS` to `["link", "case_url", "payment_url"]`.

- [ ] **Step 5: E-mail the new types**

In `supabase/functions/notify/handler.ts`:

Below `STAFF_TYPES` add:

```ts
// Sent to finance and super admins about a payment: the link opens it in the portal.
const PAYMENT_STAFF_TYPES = ["refund_failed", "refund_after_decision"];
```

Change the `emailed` check to:

```ts
    const emailed = ["payment_received", "message_received", "evidence_due", "application_withdrawn", ...STAFF_TYPES, ...PAYMENT_STAFF_TYPES]
      .includes(n.type) || (n.type === "status_changed" && EMAILED_STATUSES.includes(String(payload.to)));
```

Inside `if (typeof payload.application_id === "string") { … }`, change the link branch to:

```ts
      if (PAYMENT_STAFF_TYPES.includes(n.type)) {
        if (portal && typeof payload.payment_id === "string") {
          data.payment_url = `${portal}/admin/payments?open=${encodeURIComponent(payload.payment_id)}`;
        }
      } else if (STAFF_TYPES.includes(n.type)) {
        if (portal) data.case_url = `${portal}/case/${id}`;
      } else if (base) {
        data.case_url = `${base}/a/${id}`;
      }
```

and after the existing `data.amount` line for `payment_received`:

```ts
    else if (n.type === "application_withdrawn") {
      data.amount = formatAmount(Number(payload.amount), String(payload.currency));
      data.reason = typeof payload.reason === "string" && payload.reason ? payload.reason : "—";
    }
    if (PAYMENT_STAFF_TYPES.includes(n.type)) {
      data.application_number = String(payload.application_number ?? data.application_number);
      data.reason = typeof payload.reason === "string" && payload.reason ? payload.reason : "—";
    }
```

- [ ] **Step 6: Run the tests**

Run: `npm run db:reset && npm run fn:check && npm run fn:test`
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add supabase/functions/_shared/email-templates.ts supabase/functions/notify/handler.ts supabase/functions/tests/email.test.ts supabase/functions/tests/notify.test.ts
git commit -m "feat(functions): e-mails for a withdrawn application and for refund problems"
```

---

### Task 5: Web payments helpers, withdrawn status and notification texts

**Files:**
- Create: `web/src/lib/admin/payments.ts`
- Test: `web/src/lib/admin/__tests__/payments.test.ts`
- Modify: `web/src/components/StatusBadge.tsx`, `web/src/lib/timeline.ts`, `web/src/lib/notifications.ts`
- Modify: `web/src/locales/en.json`, `web/src/locales/ru.json`
- Test: `web/src/lib/__tests__/timeline.test.ts`, `web/src/lib/__tests__/notifications.test.ts` (extend; create if missing)

**Interfaces:**
- Consumes: Task 2 RPC types (`Database['public']['Functions']['payments_list']`), `callFunction` (`web/src/lib/functions.ts`), `loc`, `fromCents`.
- Produces (`web/src/lib/admin/payments.ts`):
  - `type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded'`; `PAYMENT_STATUSES: PaymentStatus[]`.
  - `interface PaymentRow { id; applicationId; applicationNumber: string | null; applicationStatus: AppStatus; applicantName: string | null; applicantEmail: string | null; organizationName: string | null; categoryName: unknown; countryCode: string | null; amount: number; currency: string; status: PaymentStatus; receiptUrl: string | null; failureReason: string | null; refundReason: string | null; refundedAt: string | null; refundedByName: string | null; stripeRefundId: string | null; createdAt: string }`.
  - `interface PaymentQuery { status: PaymentStatus | null; from: string; to: string; currency: string; country: string; q: string; page: number; open: string | null }`; `parsePaymentQuery(sp: URLSearchParams): PaymentQuery`; `toPaymentSearch(q: PaymentQuery): URLSearchParams`; `toRpcFilter(q: PaymentQuery): Record<string, unknown>`; `PAGE_SIZE = 50`.
  - `REFUNDABLE: AppStatus[]`; `refundBlock(row: PaymentRow): 'not_paid' | 'decided' | null`.
  - `formatAmount(cents: number, currency: string): string` → `"150.50 USD"`.
  - `buildPaymentsCsv(rows: PaymentRow[], t: (key: string) => string): string`; `csvFileName(now?: Date): string`; `downloadCsv(name: string, text: string): void`.
  - `loadPayments(q: PaymentQuery): Promise<{ rows: PaymentRow[]; total: number }>`; `loadPayment(id: string): Promise<PaymentRow | null>`; `exportPayments(q: PaymentQuery): Promise<PaymentRow[]>`; `refundPayment(paymentId: string, reason: string): Promise<{ application_status: AppStatus }>`.
  - Staff notification texts/links for `refund_failed` and `refund_after_decision` → `/admin/payments?open=<payment_id>`.

- [ ] **Step 1: Write the failing helper tests**

Create `web/src/lib/admin/__tests__/payments.test.ts`:

```ts
import {
  buildPaymentsCsv, csvFileName, formatAmount, parsePaymentQuery, refundBlock, toPaymentSearch, toRpcFilter, type PaymentRow,
} from '../payments';

const row = (over: Partial<PaymentRow> = {}): PaymentRow => ({
  id: 'p1', applicationId: 'a1', applicationNumber: 'APP-2026-000001', applicationStatus: 'under_review',
  applicantName: 'Aigerim', applicantEmail: 'a@test.local', organizationName: null, categoryName: { en: 'Sport', ru: 'Спорт' },
  countryCode: 'KZ', amount: 15050, currency: 'USD', status: 'paid', receiptUrl: null, failureReason: null,
  refundReason: null, refundedAt: null, refundedByName: null, stripeRefundId: null, createdAt: '2026-10-01T10:00:00Z', ...over,
});

test('query survives a round trip through the URL and drops empty values', () => {
  const q = parsePaymentQuery(new URLSearchParams('status=refunded&from=2026-10-01&q=%20APP-2026%20&page=3&open=p9&bogus=1'));
  expect(q).toEqual({ status: 'refunded', from: '2026-10-01', to: '', currency: '', country: '', q: 'APP-2026', page: 3, open: 'p9' });
  expect(toPaymentSearch(q).toString()).toBe('status=refunded&from=2026-10-01&q=APP-2026&page=3&open=p9');
  expect(parsePaymentQuery(new URLSearchParams('status=lost&page=-2')).status).toBeNull();
  expect(parsePaymentQuery(new URLSearchParams('page=-2')).page).toBe(1);
});

test('RPC filter uses an array for the status and leaves out empty keys', () => {
  const q = parsePaymentQuery(new URLSearchParams('status=paid&country=kz'));
  expect(toRpcFilter(q)).toEqual({ status: ['paid'], country: 'kz' });
});

test('refund is offered only for a paid payment before a decision', () => {
  expect(refundBlock(row())).toBeNull();
  expect(refundBlock(row({ status: 'refunded' }))).toBe('not_paid');
  expect(refundBlock(row({ applicationStatus: 'approved' }))).toBe('decided');
  expect(refundBlock(row({ applicationStatus: 'appeal' }))).toBe('decided');
  expect(refundBlock(row({ applicationStatus: 'draft' }))).toBeNull();
});

test('amounts in major units with two decimals', () => {
  expect(formatAmount(15050, 'USD')).toBe('150.50 USD');
  expect(formatAmount(15000, 'KZT')).toBe('150.00 KZT');
});

test('CSV: BOM, quoted fields, CRLF, escaped quotes, and no formula injection', () => {
  const t = (k: string) => k.split('.').pop() ?? k;
  const csv = buildPaymentsCsv([
    row({ applicantName: '=HYPERLINK("http://evil")', organizationName: 'Smith, "Jr"', refundReason: 'line\nbreak' }),
    row({ id: 'p2', applicantName: 'Айгерим', amount: 5, status: 'refunded', refundedAt: '2026-10-02T11:00:00Z' }),
  ], t);
  expect(csv.startsWith('﻿"createdAt","applicationNumber"')).toBe(true);
  const lines = csv.slice(1).split('\r\n');
  expect(lines).toHaveLength(3);
  expect(lines[1]).toContain(`"'=HYPERLINK(""http://evil"")"`);
  expect(lines[1]).toContain('"Smith, ""Jr"""');
  expect(lines[1]).toContain('"150.50"');
  expect(lines[2]).toContain('"Айгерим"');
  expect(lines[2]).toContain('"0.05"');
  expect(lines[2]).toContain('"2026-10-02T11:00:00.000Z"');
});

test('CSV file name carries the date', () => {
  expect(csvFileName(new Date('2026-10-13T08:00:00Z'))).toBe('gbr-payments-2026-10-13.csv');
});
```

Note: the `refundReason: 'line\nbreak'` row keeps its newline inside the quoted field, so split lines on `\r\n` only — the assertion `toHaveLength(3)` holds because the embedded newline is `\n`.

- [ ] **Step 2: Run them to verify they fail**

Run: `npm --prefix web test -- src/lib/admin/__tests__/payments.test.ts`
Expected: FAIL — `Failed to resolve import "../payments"`.

- [ ] **Step 3: Write the helpers and data calls**

Create `web/src/lib/admin/payments.ts`:

```ts
import type { Database, Json } from '@shared/database.types';
import type { AppStatus } from '@shared/staff/permissions';
import { callFunction } from '../functions';
import { loc } from '../i18n';
import { supabase } from '../supabase';

export type PaymentStatus = Database['public']['Enums']['payment_status'];
export const PAYMENT_STATUSES: PaymentStatus[] = ['pending', 'paid', 'failed', 'refunded'];
export const PAGE_SIZE = 50;
/** Same list as public.refundable_status. */
export const REFUNDABLE: AppStatus[] = ['draft', 'submitted', 'pre_check', 'under_review', 'additional_evidence', 'committee_review'];

export interface PaymentRow {
  id: string; applicationId: string; applicationNumber: string | null; applicationStatus: AppStatus;
  applicantName: string | null; applicantEmail: string | null; organizationName: string | null; categoryName: unknown;
  countryCode: string | null; amount: number; currency: string; status: PaymentStatus; receiptUrl: string | null;
  failureReason: string | null; refundReason: string | null; refundedAt: string | null; refundedByName: string | null;
  stripeRefundId: string | null; createdAt: string;
}

export interface PaymentQuery {
  status: PaymentStatus | null; from: string; to: string; currency: string; country: string; q: string; page: number; open: string | null;
}

const TEXT_KEYS = ['from', 'to', 'currency', 'country', 'q'] as const;
const isStatus = (v: string | null): v is PaymentStatus => (PAYMENT_STATUSES as string[]).includes(v ?? '');

export function parsePaymentQuery(sp: URLSearchParams): PaymentQuery {
  const page = Number.parseInt(sp.get('page') ?? '', 10);
  const status = sp.get('status');
  const text = Object.fromEntries(TEXT_KEYS.map((k) => [k, sp.get(k)?.trim() ?? ''])) as Record<(typeof TEXT_KEYS)[number], string>;
  return { status: isStatus(status) ? status : null, ...text, page: Number.isFinite(page) && page > 1 ? page : 1, open: sp.get('open') || null };
}

export function toPaymentSearch(q: PaymentQuery): URLSearchParams {
  const sp = new URLSearchParams();
  if (q.status) sp.set('status', q.status);
  for (const k of TEXT_KEYS) if (q[k]) sp.set(k, q[k]);
  if (q.page > 1) sp.set('page', String(q.page));
  if (q.open) sp.set('open', q.open);
  return sp;
}

export function toRpcFilter(q: PaymentQuery): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  if (q.status) f.status = [q.status];
  for (const k of TEXT_KEYS) if (q[k]) f[k] = q[k];
  return f;
}

export function refundBlock(row: PaymentRow): 'not_paid' | 'decided' | null {
  if (row.status !== 'paid') return 'not_paid';
  return REFUNDABLE.includes(row.applicationStatus) ? null : 'decided';
}

export function formatAmount(cents: number, currency: string): string {
  return `${(cents / 100).toFixed(2)} ${currency}`;
}

const CSV_COLUMNS: { key: string; value: (r: PaymentRow) => string | null }[] = [
  { key: 'createdAt', value: (r) => new Date(r.createdAt).toISOString() },
  { key: 'applicationNumber', value: (r) => r.applicationNumber },
  { key: 'applicant', value: (r) => r.applicantName },
  { key: 'email', value: (r) => r.applicantEmail },
  { key: 'organization', value: (r) => r.organizationName },
  { key: 'category', value: (r) => loc(r.categoryName) },
  { key: 'country', value: (r) => r.countryCode },
  { key: 'amount', value: (r) => (r.amount / 100).toFixed(2) },
  { key: 'currency', value: (r) => r.currency },
  { key: 'status', value: (r) => r.status },
  { key: 'refundedAt', value: (r) => (r.refundedAt ? new Date(r.refundedAt).toISOString() : null) },
  { key: 'refundReason', value: (r) => r.refundReason },
  { key: 'stripeRefundId', value: (r) => r.stripeRefundId },
];

function csvField(v: string | null): string {
  const s = v ?? '';
  // spreadsheet apps run cells that start with these as formulas; applicant names are user input
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildPaymentsCsv(rows: PaymentRow[], t: (key: string) => string): string {
  const header = CSV_COLUMNS.map((c) => csvField(t(`admin.payments.csv.${c.key}`))).join(',');
  const body = rows.map((r) => CSV_COLUMNS.map((c) => csvField(c.value(r))).join(','));
  return `﻿${[header, ...body].join('\r\n')}`;
}

export function csvFileName(now = new Date()): string {
  return `gbr-payments-${now.toISOString().slice(0, 10)}.csv`;
}

export function downloadCsv(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

type RpcRow = Database['public']['Functions']['payments_export']['Returns'][number];

function toRow(r: RpcRow): PaymentRow {
  return {
    id: r.id, applicationId: r.application_id, applicationNumber: r.application_number, applicationStatus: r.application_status,
    applicantName: r.applicant_name?.trim() || null, applicantEmail: r.applicant_email, organizationName: r.organization_name,
    categoryName: r.category_name, countryCode: r.country_code, amount: r.amount, currency: r.currency, status: r.status,
    receiptUrl: r.receipt_url, failureReason: r.failure_reason, refundReason: r.refund_reason, refundedAt: r.refunded_at,
    refundedByName: r.refunded_by_name, stripeRefundId: r.stripe_refund_id, createdAt: r.created_at,
  };
}

export async function loadPayments(q: PaymentQuery): Promise<{ rows: PaymentRow[]; total: number }> {
  const { data, error } = await supabase.rpc('payments_list', {
    p_filter: toRpcFilter(q) as Json, p_limit: PAGE_SIZE, p_offset: (q.page - 1) * PAGE_SIZE,
  });
  if (error) throw error;
  const list = data ?? [];
  return { rows: list.map(toRow), total: Number(list[0]?.total_count ?? 0) };
}

export async function loadPayment(id: string): Promise<PaymentRow | null> {
  const { data, error } = await supabase.rpc('payments_list', { p_filter: { id }, p_limit: 1, p_offset: 0 });
  if (error) throw error;
  return data?.[0] ? toRow(data[0]) : null;
}

export async function exportPayments(q: PaymentQuery): Promise<PaymentRow[]> {
  const { data, error } = await supabase.rpc('payments_export', { p_filter: toRpcFilter(q) as Json });
  if (error) throw error;
  return (data ?? []).map(toRow);
}

export function refundPayment(paymentId: string, reason: string): Promise<{ application_status: AppStatus }> {
  return callFunction('payment-refund', { body: { payment_id: paymentId, reason: reason.trim() } });
}
```

- [ ] **Step 4: Run the helper tests to verify they pass**

Run: `npm --prefix web test -- src/lib/admin/__tests__/payments.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing status, timeline and notification tests**

In `web/src/lib/__tests__/timeline.test.ts` add (create the file with these imports if it does not exist):

```ts
import { buildTimeline } from '../timeline';

const t = (k: string, o?: Record<string, unknown>) => (o?.date ? `${k} ${String(o.date)}` : k);
const d = (iso: string | null) => (iso ?? '').slice(0, 10);

test('withdrawn ends with a refunded payment and a failed decision', () => {
  const steps = buildTimeline({ status: 'withdrawn', createdAt: '2026-10-01T00:00:00Z', submittedAt: '2026-10-02T00:00:00Z',
    updatedAt: '2026-10-05T00:00:00Z', paidAt: '2026-10-02T00:00:00Z', paidAmount: '150 USD' }, t, d);
  expect(steps.map((s) => `${s.key}:${s.state}`)).toEqual(['draft:done', 'payment:failed', 'decision:failed']);
  expect(steps[2].note).toBe('timeline.note.withdrawn 2026-10-05');
});
```

In `web/src/lib/__tests__/notifications.test.ts` add (create with `import { notificationLink, notificationText } from '../notifications';` and `import i18n from '../i18n';` if missing):

```ts
test('refund notifications open the payment in the Control Center', () => {
  const n = { id: 'n1', type: 'refund_failed', payload: { payment_id: 'p1', application_id: 'a1', application_number: 'APP-1' }, created_at: '', read_at: null };
  expect(notificationLink(n)).toBe('/admin/payments?open=p1');
  expect(notificationText(n)).toBe(i18n.t('notifications.refund_failed', { number: 'APP-1' }));
  expect(notificationLink({ ...n, type: 'refund_after_decision' })).toBe('/admin/payments?open=p1');
});
```

- [ ] **Step 6: Run them to verify they fail**

Run: `npm --prefix web test -- src/lib/__tests__/timeline.test.ts src/lib/__tests__/notifications.test.ts`
Expected: FAIL — the withdrawn timeline has six steps; the link is `/case/a1`.

- [ ] **Step 7: Implement status, timeline, notifications and texts**

`web/src/components/StatusBadge.tsx` — add to `COLORS`: `withdrawn: 'gray',`.

`web/src/lib/timeline.ts` — at the top of `buildTimeline`, before `const draft = …`:

```ts
  if (i.status === 'withdrawn') {
    return [
      { key: 'draft', state: 'done', note: d(i.createdAt) },
      { key: 'payment', state: 'failed', note: t('timeline.note.refunded', { date: d(i.updatedAt) }) },
      { key: 'decision', state: 'failed', note: t('timeline.note.withdrawn', { date: d(i.updatedAt) }) },
    ];
  }
```

`web/src/lib/notifications.ts`:

```ts
const PAYMENT_TYPES = ['refund_failed', 'refund_after_decision'];

export function notificationLink(n: StaffNotification): string | null {
  if (PAYMENT_TYPES.includes(n.type) && typeof n.payload.payment_id === 'string') {
    return `/admin/payments?open=${encodeURIComponent(n.payload.payment_id)}`;
  }
  const id = n.payload.application_id;
  return typeof id === 'string' ? `/case/${id}` : null;
}
```

and in `notificationText`, before the `status_changed` line:

```ts
  if (n.type === 'refund_failed') return t('notifications.refund_failed', { number });
  if (n.type === 'refund_after_decision') return t('notifications.refund_after_decision', { number });
```

Locales — add to `web/src/locales/en.json` (merge into the existing objects):

```json
"status": { "withdrawn": "Withdrawn" },
"timeline": { "note": { "refunded": "refunded {{date}}", "withdrawn": "withdrawn {{date}}" } },
"notifications": {
  "refund_failed": "Refund failed for {{number}}",
  "refund_after_decision": "Payment for {{number}} was refunded after the decision"
},
"errors": {
  "ALREADY_REFUNDED": "This payment has already been refunded.",
  "REFUND_NOT_ALLOWED": "This payment cannot be refunded: it is not paid, or GBR has already decided on the application.",
  "STRIPE_ERROR": "Stripe did not accept the refund. Nothing was changed. Try again or check the payment in Stripe.",
  "EXPORT_TOO_LARGE": "Too many payments for one file. Narrow the period or the filters.",
  "PAYMENT_NOT_FOUND": "Payment not found."
}
```

and to `web/src/locales/ru.json`:

```json
"status": { "withdrawn": "Отозвана" },
"timeline": { "note": { "refunded": "возвращено {{date}}", "withdrawn": "отозвана {{date}}" } },
"notifications": {
  "refund_failed": "Возврат не прошёл: {{number}}",
  "refund_after_decision": "Оплату по {{number}} вернули после решения"
},
"errors": {
  "ALREADY_REFUNDED": "Этот платёж уже возвращён.",
  "REFUND_NOT_ALLOWED": "Этот платёж нельзя вернуть: он не оплачен или по заявке уже есть решение GBR.",
  "STRIPE_ERROR": "Stripe не принял возврат. Ничего не изменилось. Попробуйте ещё раз или проверьте платёж в Stripe.",
  "EXPORT_TOO_LARGE": "Слишком много платежей для одного файла. Сузьте период или фильтры.",
  "PAYMENT_NOT_FOUND": "Платёж не найден."
}
```

Also add the CSV header keys (used by `buildPaymentsCsv`) under `admin.payments.csv` — EN: `createdAt` "Date", `applicationNumber` "Application", `applicant` "Applicant", `email` "E-mail", `organization` "Organization", `category` "Category", `country` "Country", `amount` "Amount", `currency` "Currency", `status` "Status", `refundedAt` "Refunded at", `refundReason` "Refund reason", `stripeRefundId` "Stripe refund ID"; RU: "Дата", "Заявка", "Заявитель", "E-mail", "Организация", "Категория", "Страна", "Сумма", "Валюта", "Статус", "Дата возврата", "Причина возврата", "ID возврата в Stripe".

- [ ] **Step 8: Run the web checks**

Run: `npm --prefix web run typecheck && npm --prefix web test`
Expected: typecheck clean; all tests pass (`locales.test.ts` confirms EN/RU parity).

- [ ] **Step 9: Commit**

```bash
git add web/src/lib/admin/payments.ts web/src/lib/admin/__tests__/payments.test.ts web/src/components/StatusBadge.tsx web/src/lib/timeline.ts web/src/lib/notifications.ts web/src/lib/__tests__ web/src/locales
git commit -m "feat(web): payments helpers with safe CSV, withdrawn status and refund notifications"
```

---

### Task 6: Finance access and the Payments list

**Files:**
- Modify: `shared/staff/roles.ts`, `shared/staff/__tests__/roles.test.ts`
- Modify: `web/src/lib/staff.ts`
- Create: `web/src/components/RequireCaseWork.tsx`, `web/src/components/admin/RequireFinance.tsx`, `web/src/components/HomeRedirect.tsx`
- Modify: `web/src/components/admin/AdminLayout.tsx`, `web/src/components/HeaderControls.tsx`, `web/src/components/AppLayout.tsx`, `web/src/router.tsx`
- Create: `web/src/pages/admin/PaymentsPage.tsx`, `web/src/components/admin/PaymentStatusBadge.tsx`
- Test: `web/src/pages/admin/__tests__/PaymentsPage.test.tsx`, `web/src/components/__tests__/FinanceRouting.test.tsx`
- Modify: every test/literal that builds a `StaffKind` (`grep -rn "isCommittee:" web/src mobile/src shared`)

**Interfaces:**
- Consumes: Task 5 `loadPayments`, `parsePaymentQuery`, `toPaymentSearch`, `PAYMENT_STATUSES`, `PAGE_SIZE`, `formatAmount`; `loadCountries` (`web/src/lib/queue.ts`); `StatusBadge`.
- Produces:
  - `StaffKind` gains `isFinance: boolean`; `staffKind(roles)` returns a kind when any of super_admin, expert, committee, finance is present.
  - `worksCases(kind: StaffKind): boolean` and `homePath(kind: StaffKind): '/queue' | '/admin/payments'` in `web/src/lib/staff.ts`.
  - Route `/admin/payments` (finance or super admin) rendering `PaymentsPage`; `PaymentsPage` keeps the whole query (including `open`) in the URL; Task 7 adds the drawer and export.
  - `<PaymentStatusBadge status />` in `web/src/components/admin/PaymentStatusBadge.tsx`.
  - Admin side menu items carry `{ to, key, roles: 'admin' | 'finance' }`; finance-only sees only Payments.

- [ ] **Step 1: Write the failing role test**

Replace `shared/staff/__tests__/roles.test.ts` with:

```ts
import { staffKind } from '../roles';

test('portal staff kinds', () => {
  expect(staffKind([])).toBeNull();
  expect(staffKind(['country_officer'])).toBeNull();
  expect(staffKind(['finance'])).toEqual({ isAdmin: false, isExpert: false, isCommittee: false, isFinance: true });
  expect(staffKind(['committee'])).toEqual({ isAdmin: false, isExpert: false, isCommittee: true, isFinance: false });
  expect(staffKind(['expert', 'super_admin'])).toEqual({ isAdmin: true, isExpert: true, isCommittee: false, isFinance: false });
});
```

- [ ] **Step 2: Write the failing routing test**

Create `web/src/components/__tests__/FinanceRouting.test.tsx`:

```tsx
import { screen } from '@testing-library/react';
import { Outlet } from 'react-router';
import i18n from '../../lib/i18n';
import { loadPayments } from '../../lib/admin/payments';
import { loadCountries } from '../../lib/queue';
import { StaffContext } from '../../lib/staffContext';
import { renderRoutes } from '../../test/render';
import { AdminLayout } from '../admin/AdminLayout';
import { RequireFinance } from '../admin/RequireFinance';
import { HomeRedirect } from '../HomeRedirect';
import { RequireCaseWork } from '../RequireCaseWork';
import { PaymentsPage } from '../../pages/admin/PaymentsPage';

vi.mock('../../lib/admin/payments', async (orig) => ({ ...(await orig<typeof import('../../lib/admin/payments')>()), loadPayments: vi.fn() }));
vi.mock('../../lib/queue', () => ({ loadCountries: vi.fn() }));

const finance = { userId: 'f', email: 'f@gbr.test', kind: { isAdmin: false, isExpert: false, isCommittee: false, isFinance: true } };
const expert = { userId: 'e', email: 'e@gbr.test', kind: { isAdmin: false, isExpert: true, isCommittee: false, isFinance: false } };

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadPayments).mockResolvedValue({ rows: [], total: 0 });
  vi.mocked(loadCountries).mockResolvedValue([]);
});

const routes = (user: typeof finance) => [{
  element: <StaffContext.Provider value={user}><Outlet /></StaffContext.Provider>,
  children: [
    { index: true, element: <HomeRedirect /> },
    { element: <RequireCaseWork />, children: [{ path: 'queue', element: <p>queue page</p> }, { path: 'case/:id', element: <p>case page</p> }] },
    { path: 'admin', element: <AdminLayout />, children: [{ element: <RequireFinance />, children: [{ path: 'payments', element: <PaymentsPage /> }] }] },
  ],
}];

test.each(['/', '/queue', '/case/abc'])('a finance-only user opening %s lands on Payments', async (path) => {
  renderRoutes(routes(finance), path);
  expect(await screen.findByRole('heading', { name: i18n.t('admin.payments.title') })).toBeInTheDocument();
  expect(screen.queryByText('queue page')).toBeNull();
  expect(screen.getByRole('link', { name: i18n.t('admin.nav.payments') })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: i18n.t('admin.nav.categories') })).toBeNull();
});

test('an expert keeps the queue and is refused Payments', async () => {
  const { router } = renderRoutes(routes(expert), '/');
  expect(await screen.findByText('queue page')).toBeInTheDocument();
  await router.navigate('/admin/payments');
  expect(await screen.findByText(i18n.t('admin.payments.onlyFinance'))).toBeInTheDocument();
});
```

- [ ] **Step 3: Write the failing page test**

Create `web/src/pages/admin/__tests__/PaymentsPage.test.tsx`:

```tsx
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadPayments, type PaymentRow } from '../../../lib/admin/payments';
import i18n from '../../../lib/i18n';
import { loadCountries } from '../../../lib/queue';
import { StaffContext } from '../../../lib/staffContext';
import { renderRoutes } from '../../../test/render';
import { PaymentsPage } from '../PaymentsPage';

vi.mock('../../../lib/admin/payments', async (orig) => ({ ...(await orig<typeof import('../../../lib/admin/payments')>()), loadPayments: vi.fn() }));
vi.mock('../../../lib/queue', () => ({ loadCountries: vi.fn() }));

const me = { userId: 'f', email: 'f@gbr.test', kind: { isAdmin: false, isExpert: false, isCommittee: false, isFinance: true } };
const row = (id: string, over: Partial<PaymentRow> = {}): PaymentRow => ({
  id, applicationId: `a-${id}`, applicationNumber: `APP-2026-00000${id}`, applicationStatus: 'under_review', applicantName: `Applicant ${id}`,
  applicantEmail: `${id}@test.local`, organizationName: null, categoryName: { en: 'Sport' }, countryCode: 'KZ', amount: 15000, currency: 'USD',
  status: 'paid', receiptUrl: null, failureReason: null, refundReason: null, refundedAt: null, refundedByName: null, stripeRefundId: null,
  createdAt: '2026-10-01T10:00:00Z', ...over,
});

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadPayments).mockResolvedValue({ rows: [row('1'), row('2', { status: 'refunded' })], total: 2 });
  vi.mocked(loadCountries).mockResolvedValue([{ value: 'KZ', label: 'Kazakhstan' }]);
});

const render = (url = '/admin/payments') => renderRoutes([{
  path: '/admin/payments', element: <StaffContext.Provider value={me}><PaymentsPage /></StaffContext.Provider>,
}], url);

test('lists payments with amount, applicant and status', async () => {
  render();
  expect(await screen.findByText('Applicant 1')).toBeInTheDocument();
  expect(screen.getAllByText('150.00 USD')).toHaveLength(2);
  expect(screen.getByText(i18n.t('admin.payments.status.refunded'))).toBeInTheDocument();
});

test('filters live in the URL and reload the list', async () => {
  const user = userEvent.setup();
  const { router } = render('/admin/payments?status=paid');
  await screen.findByText('Applicant 1');
  expect(loadPayments).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'paid', page: 1 }));
  await user.type(screen.getByLabelText(i18n.t('admin.payments.search')), 'APP-2026{Enter}');
  await waitFor(() => expect(router.state.location.search).toContain('q=APP-2026'));
  expect(loadPayments).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'APP-2026', status: 'paid' }));
});

test('an empty result says so', async () => {
  vi.mocked(loadPayments).mockResolvedValue({ rows: [], total: 0 });
  render();
  expect(await screen.findByText(i18n.t('admin.payments.empty'))).toBeInTheDocument();
});
```

- [ ] **Step 4: Run them to verify they fail**

Run: `npm --prefix web test -- shared src/components/__tests__/FinanceRouting.test.tsx src/pages/admin/__tests__/PaymentsPage.test.tsx`
Expected: FAIL — `isFinance` missing; modules `HomeRedirect`, `RequireCaseWork`, `RequireFinance`, `PaymentsPage` not found.

- [ ] **Step 5: Add the finance kind**

`shared/staff/roles.ts`:

```ts
import type { Database } from '../database.types';

export type StaffRole = Database['public']['Enums']['staff_role'];
export interface StaffKind { isAdmin: boolean; isExpert: boolean; isCommittee: boolean; isFinance: boolean }

/** Roles served by the Expert Portal. Country officers are not served yet. */
export function staffKind(roles: readonly StaffRole[]): StaffKind | null {
  const kind = {
    isAdmin: roles.includes('super_admin'),
    isExpert: roles.includes('expert'),
    isCommittee: roles.includes('committee'),
    isFinance: roles.includes('finance'),
  };
  return kind.isAdmin || kind.isExpert || kind.isCommittee || kind.isFinance ? kind : null;
}
```

Then run `grep -rn "isCommittee:" web/src mobile/src shared` and add `isFinance: false` (or `true` where the test is about finance) to every `StaffKind` literal it lists, in web and mobile tests. Mobile's own `staffKind` (`mobile/src/lib/staff/roles.ts`) keeps returning null for finance-only users: it already requires `isAdmin || isExpert`.

`web/src/lib/staff.ts` — add:

```ts
/** Queue and case pages are for case work; finance-only users have none. */
export function worksCases(kind: StaffKind): boolean {
  return kind.isAdmin || kind.isExpert || kind.isCommittee;
}

export function homePath(kind: StaffKind): '/queue' | '/admin/payments' {
  return worksCases(kind) ? '/queue' : '/admin/payments';
}
```

- [ ] **Step 6: Add the guards**

Create `web/src/components/HomeRedirect.tsx`:

```tsx
import { Navigate } from 'react-router';
import { homePath } from '../lib/staff';
import { useStaffUser } from '../lib/staffContext';

export function HomeRedirect() {
  return <Navigate to={homePath(useStaffUser().kind)} replace />;
}
```

Create `web/src/components/RequireCaseWork.tsx`:

```tsx
import { Navigate, Outlet } from 'react-router';
import { worksCases } from '../lib/staff';
import { useStaffUser } from '../lib/staffContext';

/** Finance-only users have no queue: a bookmarked queue or case link takes them to Payments. */
export function RequireCaseWork() {
  return worksCases(useStaffUser().kind) ? <Outlet /> : <Navigate to="/admin/payments" replace />;
}
```

Create `web/src/components/admin/RequireFinance.tsx`:

```tsx
import { Alert, Anchor, Stack } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link, Outlet } from 'react-router';
import { useStaffUser } from '../../lib/staffContext';

/** UI guard only: payments_list, payments_export and payment-refund refuse everyone else too. */
export function RequireFinance() {
  const { t } = useTranslation();
  const { kind } = useStaffUser();
  if (kind.isFinance || kind.isAdmin) return <Outlet />;
  return (
    <Alert color="gbrRed" variant="light">
      <Stack gap="xs" align="flex-start">
        {t('admin.payments.onlyFinance')}
        <Anchor component={Link} to="/queue">{t('admin.backToQueue')}</Anchor>
      </Stack>
    </Alert>
  );
}
```

- [ ] **Step 7: Filter the side menu, adjust the header and the routes**

`web/src/components/admin/AdminLayout.tsx` — replace `ITEMS` and the map:

```tsx
import { useStaffUser } from '../../lib/staffContext';

const ITEMS = [
  { to: '/admin/categories', key: 'categories', roles: 'admin' },
  { to: '/admin/rules', key: 'rules', roles: 'admin' },
  { to: '/admin/staff', key: 'staff', roles: 'admin' },
  { to: '/admin/settings', key: 'settings', roles: 'admin' },
  { to: '/admin/payments', key: 'payments', roles: 'finance' },
] as const;
```

and inside the component:

```tsx
  const { kind } = useStaffUser();
  const items = ITEMS.filter((i) => kind.isAdmin || (i.roles === 'finance' && kind.isFinance));
```

then map `items` instead of `ITEMS`. (Task 8 adds the Audit Log item.)

`web/src/components/HeaderControls.tsx`:
- `UserMenu`: add `user.kind.isFinance && 'finance'` to the `roles` array.
- `SectionSwitch`: return `null` unless `user.kind.isAdmin` (unchanged) — finance-only users have one section and no switch.

`web/src/components/AppLayout.tsx` — the brand link goes home for every role:

```tsx
import { homePath } from '../lib/staff';
…
<Anchor component={Link} to={homePath(user.kind)} underline="never" c="inherit"><Brand /></Anchor>
```

`web/src/router.tsx` — replace the `AppLayout` children with:

```tsx
          { index: true, element: <HomeRedirect /> },
          {
            element: <RequireCaseWork />,
            children: [
              { path: 'queue', element: <QueuePage /> },
              { path: 'case/:id', element: <CasePage /> },
              { path: 'case/:id/evidence/:fileId', element: <EvidencePage /> },
            ],
          },
          {
            path: 'admin',
            element: <AdminLayout />,
            children: [
              { index: true, element: <AdminHome /> },
              { element: <RequireFinance />, children: [{ path: 'payments', element: <PaymentsPage /> }] },
              {
                element: <RequireSuperAdmin />,
                children: [
                  { path: 'categories', element: <CategoriesPage /> },
                  { path: 'categories/new', element: <CategoryPage key="new" /> },
                  { path: 'categories/:id', element: <CategoryPage /> },
                  { path: 'rules', element: <RulesPage /> },
                  { path: 'rules/new', element: <RuleVersionPage key="new" /> },
                  { path: 'rules/:id', element: <RuleVersionPage /> },
                  { path: 'staff', element: <StaffPage /> },
                  { path: 'settings', element: <SettingsPage /> },
                ],
              },
            ],
          },
```

with a small `AdminHome` in the same file:

```tsx
function AdminHome() {
  const { kind } = useStaffUser();
  return <Navigate to={kind.isAdmin ? 'categories' : 'payments'} replace />;
}
```

and the imports `HomeRedirect`, `RequireCaseWork`, `RequireFinance`, `PaymentsPage`, `useStaffUser`. The catch-all `{ path: '*', element: <Navigate to="/" replace /> }` now points at `/` so `HomeRedirect` picks the right home.

- [ ] **Step 8: Write the Payments page (list, filters, paging)**

Create `web/src/components/admin/PaymentStatusBadge.tsx`:

```tsx
import { Badge } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { PaymentStatus } from '../../lib/admin/payments';

const COLORS: Record<PaymentStatus, string> = { pending: 'gray', paid: 'teal', failed: 'gbrRed', refunded: 'orange' };

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const { t } = useTranslation();
  return <Badge variant="light" color={COLORS[status]}>{t(`admin.payments.status.${status}`)}</Badge>;
}
```

Create `web/src/pages/admin/PaymentsPage.tsx`:

```tsx
import { Group, Pagination, Select, Stack, Table, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { PaymentStatusBadge } from '../../components/admin/PaymentStatusBadge';
import { ErrorState, Loading } from '../../components/LoadState';
import { StatusBadge } from '../../components/StatusBadge';
import {
  formatAmount, loadPayments, PAGE_SIZE, PAYMENT_STATUSES, parsePaymentQuery, toPaymentSearch, type PaymentQuery, type PaymentStatus,
} from '../../lib/admin/payments';
import { formatDate, loc } from '../../lib/i18n';
import { loadCountries } from '../../lib/queue';
import { useLoad } from '../../lib/useLoad';

export function PaymentsPage() {
  const { t, i18n } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const query = parsePaymentQuery(sp);
  const list = useLoad(() => loadPayments(query), [sp.toString()]);
  const countries = useLoad(loadCountries, [i18n.language]);
  const [q, setQ] = useState(query.q);

  const update = (patch: Partial<PaymentQuery>) => setSp(toPaymentSearch({ ...query, page: 1, ...patch }));

  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  const rows = list.data?.rows ?? [];
  const pages = Math.ceil((list.data?.total ?? 0) / PAGE_SIZE);

  return (
    <Stack>
      <Title order={2}>{t('admin.payments.title')}</Title>
      <Group align="flex-end">
        <TextInput label={t('admin.payments.search')} value={q} w={220}
          onChange={(e) => setQ(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') update({ q: q.trim() }); }}
          onBlur={() => { if (q.trim() !== query.q) update({ q: q.trim() }); }} />
        <Select label={t('admin.payments.statusFilter')} placeholder={t('admin.payments.allStatuses')} clearable w={180}
          value={query.status} onChange={(v) => update({ status: (v as PaymentStatus | null) ?? null })}
          data={PAYMENT_STATUSES.map((s) => ({ value: s, label: t(`admin.payments.status.${s}`) }))} />
        <TextInput type="date" label={t('admin.payments.from')} value={query.from} onChange={(e) => update({ from: e.currentTarget.value })} />
        <TextInput type="date" label={t('admin.payments.to')} value={query.to} onChange={(e) => update({ to: e.currentTarget.value })} />
        <TextInput label={t('admin.payments.currency')} value={query.currency} maxLength={3} w={100}
          onChange={(e) => update({ currency: e.currentTarget.value.toUpperCase() })} />
        <Select label={t('admin.payments.country')} placeholder={t('admin.payments.allCountries')} clearable searchable w={200}
          value={query.country || null} onChange={(v) => update({ country: v ?? '' })} data={countries.data ?? []} />
      </Group>
      {!list.data ? <Loading /> : rows.length === 0 ? <Text c="dimmed">{t('admin.payments.empty')}</Text> : (
        <Table.ScrollContainer minWidth={960}>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('admin.payments.date')}</Table.Th>
                <Table.Th>{t('admin.payments.application')}</Table.Th>
                <Table.Th>{t('admin.payments.applicant')}</Table.Th>
                <Table.Th>{t('admin.payments.category')}</Table.Th>
                <Table.Th>{t('admin.payments.country')}</Table.Th>
                <Table.Th>{t('admin.payments.amount')}</Table.Th>
                <Table.Th>{t('admin.payments.statusFilter')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>{formatDate(r.createdAt)}</Table.Td>
                  <Table.Td>
                    <UnstyledButton onClick={() => update({ open: r.id, page: query.page })}>
                      <Text ff="monospace" fw={600}>{r.applicationNumber ?? t('app.none')}</Text>
                    </UnstyledButton>
                    <StatusBadge status={r.applicationStatus} />
                  </Table.Td>
                  <Table.Td>
                    <Text>{r.organizationName ?? r.applicantName ?? t('app.none')}</Text>
                    <Text size="sm" c="dimmed">{r.applicantEmail}</Text>
                  </Table.Td>
                  <Table.Td>{loc(r.categoryName, t('app.none'))}</Table.Td>
                  <Table.Td>{r.countryCode ?? t('app.none')}</Table.Td>
                  <Table.Td>{formatAmount(r.amount, r.currency)}</Table.Td>
                  <Table.Td><PaymentStatusBadge status={r.status} /></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {pages > 1 ? <Pagination total={pages} value={query.page} onChange={(page) => update({ page, open: null })} /> : null}
    </Stack>
  );
}
```

Add the page strings to `web/src/locales/en.json` under `admin`:

```json
"nav": { "payments": "Payments" },
"payments": {
  "title": "Payments",
  "onlyFinance": "Payments are for finance staff and the super admin.",
  "search": "Application number",
  "statusFilter": "Status",
  "allStatuses": "All statuses",
  "from": "From",
  "to": "To",
  "currency": "Currency",
  "country": "Country",
  "allCountries": "All countries",
  "empty": "No payments match these filters.",
  "date": "Date",
  "application": "Application",
  "applicant": "Applicant",
  "category": "Category",
  "amount": "Amount",
  "status": { "pending": "Pending", "paid": "Paid", "failed": "Failed", "refunded": "Refunded" }
}
```

and to `ru.json`:

```json
"nav": { "payments": "Платежи" },
"payments": {
  "title": "Платежи",
  "onlyFinance": "Раздел «Платежи» доступен финансовому отделу и супер-администратору.",
  "search": "Номер заявки",
  "statusFilter": "Статус",
  "allStatuses": "Все статусы",
  "from": "С",
  "to": "По",
  "currency": "Валюта",
  "country": "Страна",
  "allCountries": "Все страны",
  "empty": "Нет платежей с такими фильтрами.",
  "date": "Дата",
  "application": "Заявка",
  "applicant": "Заявитель",
  "category": "Категория",
  "amount": "Сумма",
  "status": { "pending": "Ожидает", "paid": "Оплачен", "failed": "Не прошёл", "refunded": "Возвращён" }
}
```

(Merge with the `admin.payments.csv` keys from Task 5.)

- [ ] **Step 9: Run the web checks**

Run: `npm --prefix web run typecheck && npm --prefix web test && (cd mobile && npx jest && npx tsc --noEmit)`
Expected: web clean; mobile tests pass after the `isFinance` literals were added (mobile `tsc` may still report `withdrawn` missing in `BADGE_COLORS` — Task 9).

- [ ] **Step 10: Commit**

```bash
git add shared/staff web/src mobile/src
git commit -m "feat(web): finance staff sign in to a Payments list; queue links send them to Payments"
```

---

### Task 7: Payment drawer, refund and CSV export

**Files:**
- Create: `web/src/components/admin/PaymentDrawer.tsx`, `web/src/components/admin/RefundModal.tsx`
- Modify: `web/src/pages/admin/PaymentsPage.tsx`
- Test: `web/src/components/admin/__tests__/RefundModal.test.tsx`, `web/src/pages/admin/__tests__/PaymentsPage.test.tsx` (extend)
- Modify: `web/src/locales/en.json`, `ru.json`

**Interfaces:**
- Consumes: Task 5 `refundBlock`, `refundPayment`, `loadPayment`, `exportPayments`, `buildPaymentsCsv`, `csvFileName`, `downloadCsv`, `formatAmount`; Task 6 `PaymentsPage`, `PaymentStatusBadge`; `historyLink` is added in Task 8 (the drawer's History link is added there).
- Produces: `<PaymentDrawer row={PaymentRow | null} loading={boolean} onClose onRefunded />`; `<RefundModal row opened onClose onDone />`.

- [ ] **Step 1: Write the failing modal test**

Create `web/src/components/admin/__tests__/RefundModal.test.tsx`:

```tsx
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FunctionError } from '../../../lib/functions';
import { refundPayment, type PaymentRow } from '../../../lib/admin/payments';
import i18n from '../../../lib/i18n';
import { renderUi } from '../../../test/render';
import { RefundModal } from '../RefundModal';

vi.mock('../../../lib/admin/payments', async (orig) => ({ ...(await orig<typeof import('../../../lib/admin/payments')>()), refundPayment: vi.fn() }));

const row = { id: 'p1', applicationNumber: 'APP-2026-000001', amount: 15000, currency: 'USD' } as PaymentRow;

beforeEach(() => { void i18n.changeLanguage('en'); vi.mocked(refundPayment).mockReset(); });

test('needs a reason, warns that the application is withdrawn, then refunds', async () => {
  const user = userEvent.setup();
  const onDone = vi.fn();
  vi.mocked(refundPayment).mockResolvedValue({ application_status: 'withdrawn' });
  renderUi(<RefundModal row={row} opened onClose={vi.fn()} onDone={onDone} />);
  expect(screen.getByText(i18n.t('admin.payments.refundWarning'))).toBeInTheDocument();
  const confirm = screen.getByRole('button', { name: i18n.t('admin.payments.refundConfirm', { amount: '150.00 USD' }) });
  await user.click(confirm);
  expect(await screen.findByText(i18n.t('admin.payments.reasonShort'))).toBeInTheDocument();
  expect(refundPayment).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText(i18n.t('admin.payments.reason')), 'Duplicate payment');
  await user.click(confirm);
  await waitFor(() => expect(refundPayment).toHaveBeenCalledWith('p1', 'Duplicate payment'));
  expect(onDone).toHaveBeenCalled();
});

test('a server refusal stays in the modal', async () => {
  const user = userEvent.setup();
  vi.mocked(refundPayment).mockRejectedValue(new FunctionError(409, 'REFUND_NOT_ALLOWED', 'x'));
  renderUi(<RefundModal row={row} opened onClose={vi.fn()} onDone={vi.fn()} />);
  await user.type(screen.getByLabelText(i18n.t('admin.payments.reason')), 'Duplicate payment');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.payments.refundConfirm', { amount: '150.00 USD' }) }));
  expect(await screen.findByText(i18n.t('errors.REFUND_NOT_ALLOWED'))).toBeInTheDocument();
});
```

- [ ] **Step 2: Extend the failing page test**

Append to `web/src/pages/admin/__tests__/PaymentsPage.test.tsx` (add `exportPayments: vi.fn(), downloadCsv: vi.fn(), loadPayment: vi.fn()` to the `vi.mock` of `lib/admin/payments` and import them):

```tsx
test('?open shows the drawer; refund is disabled after a decision with the reason', async () => {
  vi.mocked(loadPayments).mockResolvedValue({ rows: [row('1', { applicationStatus: 'approved' })], total: 1 });
  render('/admin/payments?open=1');
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: i18n.t('admin.payments.refund') })).toBeDisabled();
  expect(screen.getByText(i18n.t('admin.payments.refundBlocked.decided'))).toBeInTheDocument();
});

test('?open for a payment outside the page loads it by id', async () => {
  vi.mocked(loadPayment).mockResolvedValue(row('9', { applicantName: 'Far Away' }));
  render('/admin/payments?open=9');
  expect(await screen.findByText('Far Away')).toBeInTheDocument();
  expect(loadPayment).toHaveBeenCalledWith('9');
});

test('export downloads the current filter as CSV', async () => {
  const user = userEvent.setup();
  vi.mocked(exportPayments).mockResolvedValue([row('1')]);
  render('/admin/payments?status=paid');
  await screen.findByText('Applicant 1');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.payments.export') }));
  await waitFor(() => expect(downloadCsv).toHaveBeenCalled());
  expect(exportPayments).toHaveBeenCalledWith(expect.objectContaining({ status: 'paid' }));
  expect(vi.mocked(downloadCsv).mock.calls[0][0]).toMatch(/^gbr-payments-\d{4}-\d{2}-\d{2}\.csv$/);
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `npm --prefix web test -- src/components/admin/__tests__/RefundModal.test.tsx src/pages/admin/__tests__/PaymentsPage.test.tsx`
Expected: FAIL — `RefundModal` not found; no dialog / export button on the page.

- [ ] **Step 4: Write the refund modal**

Create `web/src/components/admin/RefundModal.tsx`:

```tsx
import { Alert, Button, Group, Modal, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatAmount, refundPayment, type PaymentRow } from '../../lib/admin/payments';
import { errorMessage } from '../../lib/errors';

const REASON_MIN = 5;
const REASON_MAX = 500;

interface Props { row: PaymentRow; opened: boolean; onClose: () => void; onDone: () => void }

export function RefundModal({ row, opened, onClose, onDone }: Props) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const amount = formatAmount(row.amount, row.currency);
  const short = reason.trim().length < REASON_MIN;

  const submit = async () => {
    setTried(true);
    if (short) return;
    setBusy(true);
    setError(null);
    try {
      await refundPayment(row.id, reason);
      notifications.show({ color: 'teal', message: t('admin.payments.refunded', { amount }) });
      setReason('');
      setTried(false);
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('admin.payments.refundTitle', { number: row.applicationNumber ?? '' })}>
      <Stack>
        <Text>{t('admin.payments.refundAmount', { amount })}</Text>
        <Alert color="orange" variant="light">{t('admin.payments.refundWarning')}</Alert>
        <Textarea label={t('admin.payments.reason')} required autosize minRows={3} maxLength={REASON_MAX} value={reason}
          onChange={(e) => { const v = e.currentTarget.value; setReason(v); }}
          error={tried && short ? t('admin.payments.reasonShort') : undefined} />
        {error ? <Alert color="gbrRed" variant="light">{errorMessage(error)}</Alert> : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
          <Button color="gbrRed" loading={busy} onClick={() => void submit()}>{t('admin.payments.refundConfirm', { amount })}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
```

(If `app.cancel` does not exist in the locales, add `"cancel": "Cancel"` / `"Отмена"` under `app`.)

- [ ] **Step 5: Write the drawer**

Create `web/src/components/admin/PaymentDrawer.tsx`:

```tsx
import { Anchor, Button, Drawer, Group, Stack, Table, Text } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatAmount, refundBlock, type PaymentRow } from '../../lib/admin/payments';
import { formatDate, loc } from '../../lib/i18n';
import { worksCases } from '../../lib/staff';
import { useStaffUser } from '../../lib/staffContext';
import { Loading } from '../LoadState';
import { StatusBadge } from '../StatusBadge';
import { PaymentStatusBadge } from './PaymentStatusBadge';
import { RefundModal } from './RefundModal';

interface Props { row: PaymentRow | null; loading: boolean; opened: boolean; onClose: () => void; onRefunded: () => void }

export function PaymentDrawer({ row, loading, opened, onClose, onRefunded }: Props) {
  const { t } = useTranslation();
  const { kind } = useStaffUser();
  const [refunding, setRefunding] = useState(false);
  const block = row ? refundBlock(row) : null;
  const line = (label: string, value: ReactNode) => (
    <Table.Tr><Table.Th w={180}>{label}</Table.Th><Table.Td>{value ?? t('app.none')}</Table.Td></Table.Tr>
  );

  return (
    <Drawer opened={opened} onClose={onClose} position="right" size="lg" title={t('admin.payments.drawerTitle')}>
      {!row ? (loading ? <Loading /> : <Text c="dimmed">{t('errors.PAYMENT_NOT_FOUND')}</Text>) : (
        <Stack>
          <Group gap="sm">
            <Text ff="monospace" fw={700}>{row.applicationNumber ?? t('app.none')}</Text>
            <StatusBadge status={row.applicationStatus} />
            <PaymentStatusBadge status={row.status} />
          </Group>
          <Table>
            <Table.Tbody>
              {line(t('admin.payments.amount'), formatAmount(row.amount, row.currency))}
              {line(t('admin.payments.applicant'), <>{row.organizationName ?? row.applicantName}<Text size="sm" c="dimmed">{row.applicantEmail}</Text></>)}
              {line(t('admin.payments.category'), loc(row.categoryName))}
              {line(t('admin.payments.country'), row.countryCode)}
              {line(t('admin.payments.date'), formatDate(row.createdAt))}
              {line(t('admin.payments.receipt'), row.receiptUrl ? <Anchor href={row.receiptUrl} target="_blank" rel="noreferrer">{t('admin.payments.openReceipt')}</Anchor> : null)}
              {row.failureReason ? line(t('admin.payments.failure'), row.failureReason) : null}
              {row.status === 'refunded' ? line(t('admin.payments.refundedAt'), formatDate(row.refundedAt)) : null}
              {row.status === 'refunded' ? line(t('admin.payments.refundedBy'), row.refundedByName ?? t('admin.payments.refundedInStripe')) : null}
              {row.status === 'refunded' ? line(t('admin.payments.reason'), row.refundReason) : null}
              {row.stripeRefundId ? line(t('admin.payments.stripeRefund'), <Text ff="monospace" size="sm">{row.stripeRefundId}</Text>) : null}
            </Table.Tbody>
          </Table>
          {worksCases(kind) ? <Anchor component={Link} to={`/case/${row.applicationId}`} size="sm">{t('admin.payments.openCase')}</Anchor> : null}
          {row.status === 'paid' ? (
            <Stack gap={4} align="flex-start">
              <Button color="gbrRed" disabled={block !== null} onClick={() => setRefunding(true)}>{t('admin.payments.refund')}</Button>
              {block ? <Text size="sm" c="dimmed">{t(`admin.payments.refundBlocked.${block}`)}</Text> : null}
            </Stack>
          ) : null}
          <RefundModal row={row} opened={refunding} onClose={() => setRefunding(false)}
            onDone={() => { setRefunding(false); onRefunded(); }} />
        </Stack>
      )}
    </Drawer>
  );
}
```

The "Open the application" link is shown only to staff who work cases: for finance-only users `RequireCaseWork` would send it back to Payments.

- [ ] **Step 6: Wire the drawer and the export into the page**

In `web/src/pages/admin/PaymentsPage.tsx`, add `Button` to the `@mantine/core` import, then add the imports:

```tsx
import { notifications } from '@mantine/notifications';
import { PaymentDrawer } from '../../components/admin/PaymentDrawer';
import { buildPaymentsCsv, csvFileName, downloadCsv, exportPayments, loadPayment } from '../../lib/admin/payments';
import { errorMessage } from '../../lib/errors';
```

Inside the component, after `const [q, setQ] = …`:

```tsx
  const openRow = query.open ? list.data?.rows.find((r) => r.id === query.open) ?? null : null;
  const fetched = useLoad(
    () => (query.open && !openRow && list.data ? loadPayment(query.open) : Promise.resolve(null)),
    [query.open, !!openRow, !!list.data],
  );
  const [exporting, setExporting] = useState(false);

  const exportCsv = async () => {
    setExporting(true);
    try {
      downloadCsv(csvFileName(), buildPaymentsCsv(await exportPayments(query), t));
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setExporting(false);
    }
  };
  const close = () => update({ open: null, page: query.page });
```

Replace the title line with:

```tsx
      <Group justify="space-between">
        <Title order={2}>{t('admin.payments.title')}</Title>
        <Button variant="light" loading={exporting} onClick={() => void exportCsv()}>{t('admin.payments.export')}</Button>
      </Group>
```

and add, right after the `<Pagination … />` line:

```tsx
      <PaymentDrawer opened={!!query.open} row={openRow ?? fetched.data} loading={!openRow && fetched.loading}
        onClose={close} onRefunded={() => { list.reload(); fetched.reload(); }} />
```

- [ ] **Step 7: Add the strings**

`en.json` under `admin.payments`:

```json
"export": "Export CSV",
"drawerTitle": "Payment",
"receipt": "Receipt",
"openReceipt": "Open the Stripe receipt",
"failure": "Failure reason",
"refundedAt": "Refunded",
"refundedBy": "Refunded by",
"refundedInStripe": "In the Stripe dashboard",
"stripeRefund": "Stripe refund",
"openCase": "Open the application",
"refund": "Refund",
"refundBlocked": { "decided": "GBR has already decided on this application: refunds are only possible before a decision.", "not_paid": "Only a paid payment can be refunded." },
"refundTitle": "Refund for {{number}}",
"refundAmount": "The full amount, {{amount}}, goes back to the applicant's card.",
"refundWarning": "The application will be withdrawn. This cannot be undone: to apply again, the applicant starts a new application.",
"reason": "Reason",
"reasonShort": "Write a reason of at least 5 characters.",
"refundConfirm": "Refund {{amount}}",
"refunded": "{{amount}} refunded. The application is withdrawn."
```

`ru.json` under `admin.payments`:

```json
"export": "Экспорт CSV",
"drawerTitle": "Платёж",
"receipt": "Чек",
"openReceipt": "Открыть чек Stripe",
"failure": "Причина ошибки",
"refundedAt": "Возвращён",
"refundedBy": "Кто вернул",
"refundedInStripe": "В кабинете Stripe",
"stripeRefund": "Возврат в Stripe",
"openCase": "Открыть заявку",
"refund": "Вернуть",
"refundBlocked": { "decided": "По заявке уже есть решение GBR: вернуть оплату можно только до решения.", "not_paid": "Вернуть можно только оплаченный платёж." },
"refundTitle": "Возврат по {{number}}",
"refundAmount": "Вся сумма, {{amount}}, вернётся на карту заявителя.",
"refundWarning": "Заявка будет отозвана. Это необратимо: чтобы подать снова, заявителю нужно создать новую заявку.",
"reason": "Причина",
"reasonShort": "Напишите причину — не короче 5 символов.",
"refundConfirm": "Вернуть {{amount}}",
"refunded": "{{amount}} возвращено. Заявка отозвана."
```

- [ ] **Step 8: Run the web checks**

Run: `npm --prefix web run typecheck && npm --prefix web test`
Expected: all pass.

- [ ] **Step 9: Commit**

```bash
git add web/src
git commit -m "feat(web): payment drawer with a guarded refund and CSV export of the current filter"
```

---

### Task 8: Audit Log viewer and History links

**Files:**
- Create: `web/src/lib/admin/audit.ts`, `web/src/pages/admin/AuditPage.tsx`
- Modify: `web/src/components/admin/AdminLayout.tsx`, `web/src/router.tsx`, `web/src/components/case/CaseHeader.tsx`, `web/src/components/admin/PaymentDrawer.tsx`
- Test: `web/src/lib/admin/__tests__/audit.test.ts`, `web/src/pages/admin/__tests__/AuditPage.test.tsx`
- Modify: `web/src/locales/en.json`, `ru.json`

**Interfaces:**
- Consumes: Task 2 `audit_log_list`, `audit_log_entities`; `useStaffUser`.
- Produces (`web/src/lib/admin/audit.ts`):
  - `interface AuditEntry { id: number; createdAt: string; actorId: string | null; actorName: string | null; actorEmail: string | null; action: string; entity: string; entityId: string | null; oldValue: Record<string, unknown> | null; newValue: Record<string, unknown> | null; reason: string | null; ip: string | null }`.
  - `interface AuditQuery { entity: string; entityId: string; actor: string; action: string; from: string; to: string; page: number }`; `parseAuditQuery(sp)`, `toAuditSearch(q)`, `toAuditFilter(q)`.
  - `auditChanges(e: AuditEntry): { field: string; before: unknown; after: unknown }[]`; `formatValue(v: unknown): string`.
  - `historyLink(entity: string, id: string): string` → `/admin/audit?entity=<entity>&entity_id=<id>`.
  - `loadAudit(q): Promise<{ rows: AuditEntry[]; total: number }>`; `loadAuditEntities(): Promise<string[]>`; `AUDIT_PAGE_SIZE = 50`.

- [ ] **Step 1: Write the failing helper tests**

Create `web/src/lib/admin/__tests__/audit.test.ts`:

```ts
import { auditChanges, formatValue, historyLink, parseAuditQuery, toAuditFilter, toAuditSearch, type AuditEntry } from '../audit';

const e = (over: Partial<AuditEntry>): AuditEntry => ({
  id: 1, createdAt: '2026-10-13T10:00:00Z', actorId: null, actorName: null, actorEmail: null, action: 'update',
  entity: 'payments', entityId: 'p1', oldValue: null, newValue: null, reason: null, ip: null, ...over,
});

test('an update shows only the fields that changed, without updated_at', () => {
  const changes = auditChanges(e({
    oldValue: { status: 'paid', amount: 15000, updated_at: 'a', meta: { a: 1 } },
    newValue: { status: 'refunded', amount: 15000, updated_at: 'b', meta: { a: 1 }, refund_reason: 'dup' },
  }));
  expect(changes).toEqual([
    { field: 'refund_reason', before: undefined, after: 'dup' },
    { field: 'status', before: 'paid', after: 'refunded' },
  ]);
});

test('inserts and action rows list their data; deletes list what was removed', () => {
  expect(auditChanges(e({ action: 'insert', newValue: { b: 2, a: 1 } }))).toEqual([
    { field: 'a', before: undefined, after: 1 }, { field: 'b', before: undefined, after: 2 },
  ]);
  expect(auditChanges(e({ action: 'delete', oldValue: { a: 1 } }))).toEqual([{ field: 'a', before: 1, after: undefined }]);
  expect(auditChanges(e({ action: 'status_change', newValue: { from: 'paid', to: 'withdrawn' } }))).toHaveLength(2);
});

test('values are printable', () => {
  expect(formatValue(undefined)).toBe('—');
  expect(formatValue(null)).toBe('—');
  expect(formatValue({ en: 'x' })).toBe('{"en":"x"}');
  expect(formatValue(15000)).toBe('15000');
});

test('query round trip and the history link', () => {
  const q = parseAuditQuery(new URLSearchParams('entity=payments&entity_id=p1&page=2&x=1'));
  expect(q).toEqual({ entity: 'payments', entityId: 'p1', actor: '', action: '', from: '', to: '', page: 2 });
  expect(toAuditSearch(q).toString()).toBe('entity=payments&entity_id=p1&page=2');
  expect(toAuditFilter(q)).toEqual({ entity: 'payments', entity_id: 'p1' });
  expect(historyLink('applications', 'a 1')).toBe('/admin/audit?entity=applications&entity_id=a+1');
});
```

- [ ] **Step 2: Write the failing page test**

Create `web/src/pages/admin/__tests__/AuditPage.test.tsx`:

```tsx
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadAudit, loadAuditEntities, type AuditEntry } from '../../../lib/admin/audit';
import i18n from '../../../lib/i18n';
import { StaffContext } from '../../../lib/staffContext';
import { renderRoutes } from '../../../test/render';
import { AuditPage } from '../AuditPage';

vi.mock('../../../lib/admin/audit', async (orig) => ({ ...(await orig<typeof import('../../../lib/admin/audit')>()), loadAudit: vi.fn(), loadAuditEntities: vi.fn() }));

const me = { userId: 's', email: 's@gbr.test', kind: { isAdmin: true, isExpert: false, isCommittee: false, isFinance: false } };
const entry: AuditEntry = {
  id: 7, createdAt: '2026-10-13T10:00:00Z', actorId: 'f', actorName: 'Fatima Finance', actorEmail: 'f@gbr.test', action: 'update',
  entity: 'payments', entityId: 'p1', oldValue: { status: 'paid' }, newValue: { status: 'refunded' }, reason: null, ip: '10.0.0.1',
};

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadAudit).mockResolvedValue({ rows: [entry, { ...entry, id: 8, actorId: null, actorName: null, actorEmail: null }], total: 2 });
  vi.mocked(loadAuditEntities).mockResolvedValue(['applications', 'payments']);
});

const render = (url = '/admin/audit') => renderRoutes([{
  path: '/admin/audit', element: <StaffContext.Provider value={me}><AuditPage /></StaffContext.Provider>,
}], url);

test('opens filtered by the link and shows actor or System', async () => {
  render('/admin/audit?entity=payments&entity_id=p1');
  expect(await screen.findByText('Fatima Finance')).toBeInTheDocument();
  expect(screen.getByText(i18n.t('admin.audit.system'))).toBeInTheDocument();
  expect(loadAudit).toHaveBeenLastCalledWith(expect.objectContaining({ entity: 'payments', entityId: 'p1' }));
});

test('expanding a row shows before and after', async () => {
  const user = userEvent.setup();
  render();
  await user.click((await screen.findAllByRole('button', { name: i18n.t('admin.audit.details') }))[0]);
  expect(screen.getByText('paid')).toBeInTheDocument();
  expect(screen.getByText('refunded')).toBeInTheDocument();
  expect(screen.getByText('10.0.0.1')).toBeInTheDocument();
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `npm --prefix web test -- src/lib/admin/__tests__/audit.test.ts src/pages/admin/__tests__/AuditPage.test.tsx`
Expected: FAIL — modules not found.

- [ ] **Step 4: Write the helpers**

Create `web/src/lib/admin/audit.ts`:

```ts
import type { Database } from '@shared/database.types';
import { supabase } from '../supabase';

export const AUDIT_PAGE_SIZE = 50;

export interface AuditEntry {
  id: number; createdAt: string; actorId: string | null; actorName: string | null; actorEmail: string | null; action: string;
  entity: string; entityId: string | null; oldValue: Record<string, unknown> | null; newValue: Record<string, unknown> | null;
  reason: string | null; ip: string | null;
}

export interface AuditQuery { entity: string; entityId: string; actor: string; action: string; from: string; to: string; page: number }

// URL name ↔ query field ↔ RPC filter key
const KEYS = [
  ['entity', 'entity', 'entity'], ['entity_id', 'entityId', 'entity_id'], ['actor', 'actor', 'actor'],
  ['action', 'action', 'action'], ['from', 'from', 'from'], ['to', 'to', 'to'],
] as const;

export function parseAuditQuery(sp: URLSearchParams): AuditQuery {
  const page = Number.parseInt(sp.get('page') ?? '', 10);
  const q = { entity: '', entityId: '', actor: '', action: '', from: '', to: '', page: Number.isFinite(page) && page > 1 ? page : 1 };
  for (const [url, field] of KEYS) q[field] = sp.get(url)?.trim() ?? '';
  return q;
}

export function toAuditSearch(q: AuditQuery): URLSearchParams {
  const sp = new URLSearchParams();
  for (const [url, field] of KEYS) if (q[field]) sp.set(url, q[field]);
  if (q.page > 1) sp.set('page', String(q.page));
  return sp;
}

export function toAuditFilter(q: AuditQuery): Record<string, string> {
  const f: Record<string, string> = {};
  for (const [, field, rpc] of KEYS) if (q[field]) f[rpc] = q[field];
  return f;
}

export function historyLink(entity: string, id: string): string {
  return `/admin/audit?${new URLSearchParams({ entity, entity_id: id }).toString()}`;
}

const IGNORED = ['updated_at'];

export function auditChanges(e: AuditEntry): { field: string; before: unknown; after: unknown }[] {
  const before = e.oldValue ?? {};
  const after = e.newValue ?? {};
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => !IGNORED.includes(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .sort()
    .map((field) => ({ field, before: before[field], after: after[field] }));
}

export function formatValue(v: unknown): string {
  if (v === undefined || v === null) return '—';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

type RpcRow = Database['public']['Functions']['audit_log_list']['Returns'][number];
const asObject = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export async function loadAudit(q: AuditQuery): Promise<{ rows: AuditEntry[]; total: number }> {
  const { data, error } = await supabase.rpc('audit_log_list', {
    p_filter: toAuditFilter(q), p_limit: AUDIT_PAGE_SIZE, p_offset: (q.page - 1) * AUDIT_PAGE_SIZE,
  });
  if (error) throw error;
  const list = (data ?? []) as RpcRow[];
  return {
    rows: list.map((r) => ({
      id: r.id, createdAt: r.created_at, actorId: r.actor_id, actorName: r.actor_name?.trim() || null, actorEmail: r.actor_email,
      action: r.action, entity: r.entity, entityId: r.entity_id, oldValue: asObject(r.old_value), newValue: asObject(r.new_value),
      reason: r.reason, ip: r.ip,
    })),
    total: Number(list[0]?.total_count ?? 0),
  };
}

export async function loadAuditEntities(): Promise<string[]> {
  const { data, error } = await supabase.rpc('audit_log_entities');
  if (error) throw error;
  return (data ?? []) as string[];
}
```

- [ ] **Step 5: Run the helper tests to verify they pass**

Run: `npm --prefix web test -- src/lib/admin/__tests__/audit.test.ts`
Expected: PASS.

- [ ] **Step 6: Write the page**

Create `web/src/pages/admin/AuditPage.tsx`:

```tsx
import { Button, Code, Group, Pagination, Select, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { Fragment, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import {
  AUDIT_PAGE_SIZE, auditChanges, formatValue, loadAudit, loadAuditEntities, parseAuditQuery, toAuditSearch, type AuditQuery,
} from '../../lib/admin/audit';
import { formatDate } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

export function AuditPage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const query = parseAuditQuery(sp);
  const list = useLoad(() => loadAudit(query), [sp.toString()]);
  const entities = useLoad(loadAuditEntities, []);
  const [openId, setOpenId] = useState<number | null>(null);
  const [draft, setDraft] = useState({ entityId: query.entityId, actor: query.actor, action: query.action });
  const update = (patch: Partial<AuditQuery>) => setSp(toAuditSearch({ ...query, page: 1, ...patch }));
  const onEnter = (key: keyof typeof draft) => (e: KeyboardEvent) => { if (e.key === 'Enter') update({ [key]: draft[key].trim() }); };

  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  const rows = list.data?.rows ?? [];
  const pages = Math.ceil((list.data?.total ?? 0) / AUDIT_PAGE_SIZE);

  return (
    <Stack>
      <Title order={2}>{t('admin.audit.title')}</Title>
      <Group align="flex-end">
        <Select label={t('admin.audit.entity')} placeholder={t('admin.audit.allEntities')} clearable searchable w={200}
          value={query.entity || null} onChange={(v) => update({ entity: v ?? '' })} data={entities.data ?? []} />
        <TextInput label={t('admin.audit.entityId')} value={draft.entityId} w={280}
          onChange={(e) => setDraft({ ...draft, entityId: e.currentTarget.value })} onKeyDown={onEnter('entityId')} />
        <TextInput label={t('admin.audit.actor')} value={draft.actor}
          onChange={(e) => setDraft({ ...draft, actor: e.currentTarget.value })} onKeyDown={onEnter('actor')} />
        <TextInput label={t('admin.audit.action')} value={draft.action} w={160}
          onChange={(e) => setDraft({ ...draft, action: e.currentTarget.value })} onKeyDown={onEnter('action')} />
        <TextInput type="date" label={t('admin.payments.from')} value={query.from} onChange={(e) => update({ from: e.currentTarget.value })} />
        <TextInput type="date" label={t('admin.payments.to')} value={query.to} onChange={(e) => update({ to: e.currentTarget.value })} />
      </Group>
      {!list.data ? <Loading /> : rows.length === 0 ? <Text c="dimmed">{t('admin.audit.empty')}</Text> : (
        <Table.ScrollContainer minWidth={900}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('admin.audit.time')}</Table.Th>
                <Table.Th>{t('admin.audit.actor')}</Table.Th>
                <Table.Th>{t('admin.audit.action')}</Table.Th>
                <Table.Th>{t('admin.audit.entity')}</Table.Th>
                <Table.Th>{t('admin.audit.entityId')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Fragment key={r.id}>
                  <Table.Tr>
                    <Table.Td>{formatDate(r.createdAt)}</Table.Td>
                    <Table.Td>
                      {r.actorId ? <><Text>{r.actorName ?? r.actorEmail}</Text><Text size="sm" c="dimmed">{r.actorEmail}</Text></> : <Text c="dimmed">{t('admin.audit.system')}</Text>}
                    </Table.Td>
                    <Table.Td><Code>{r.action}</Code></Table.Td>
                    <Table.Td>{r.entity}</Table.Td>
                    <Table.Td><Text ff="monospace" size="sm">{r.entityId ?? t('app.none')}</Text></Table.Td>
                    <Table.Td>
                      <Button size="xs" variant="subtle" onClick={() => setOpenId(openId === r.id ? null : r.id)}>{t('admin.audit.details')}</Button>
                    </Table.Td>
                  </Table.Tr>
                  {openId === r.id ? (
                    <Table.Tr>
                      <Table.Td colSpan={6}>
                        <Stack gap="xs">
                          <Table withTableBorder>
                            <Table.Thead>
                              <Table.Tr><Table.Th>{t('admin.audit.field')}</Table.Th><Table.Th>{t('admin.audit.before')}</Table.Th><Table.Th>{t('admin.audit.after')}</Table.Th></Table.Tr>
                            </Table.Thead>
                            <Table.Tbody>
                              {auditChanges(r).map((c) => (
                                <Table.Tr key={c.field}>
                                  <Table.Td><Code>{c.field}</Code></Table.Td>
                                  <Table.Td>{formatValue(c.before)}</Table.Td>
                                  <Table.Td>{formatValue(c.after)}</Table.Td>
                                </Table.Tr>
                              ))}
                            </Table.Tbody>
                          </Table>
                          {r.reason ? <Text size="sm">{t('admin.audit.reason')}: {r.reason}</Text> : null}
                          {r.ip ? <Text size="sm" c="dimmed">{t('admin.audit.ip')}: <span>{r.ip}</span></Text> : null}
                        </Stack>
                      </Table.Td>
                    </Table.Tr>
                  ) : null}
                </Fragment>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {pages > 1 ? <Pagination total={pages} value={query.page} onChange={(page) => update({ page })} /> : null}
    </Stack>
  );
}
```

The test expects `screen.getByText('10.0.0.1')`: the IP sits in its own `<span>` so the exact-text match finds it.

- [ ] **Step 7: Menu, route and History links**

`AdminLayout.tsx` — add to `ITEMS`: `{ to: '/admin/audit', key: 'audit', roles: 'admin' },`.

`router.tsx` — inside the `RequireSuperAdmin` children: `{ path: 'audit', element: <AuditPage /> },` (import `AuditPage`).

`web/src/components/case/CaseHeader.tsx` — show History to super admins:

```tsx
import { historyLink } from '../../lib/admin/audit';
import { useStaffUser } from '../../lib/staffContext';
…
  const { kind } = useStaffUser();
…
      <Group gap="sm">
        <Text ff="monospace" fw={700}>{data.app.application_number ?? t('app.none')}</Text>
        <StatusBadge status={data.app.status} />
        {kind.isAdmin ? <Anchor component={Link} to={historyLink('applications', data.app.id)} size="sm">{t('admin.audit.history')}</Anchor> : null}
      </Group>
```

(If `CaseHeader` tests render without `StaffContext`, wrap them in `<StaffContext.Provider value={…}>` like the page tests do.)

`PaymentDrawer.tsx` — import `historyLink` from `../../lib/admin/audit` and add under the "Open the application" link (the drawer already has `kind`):

```tsx
{kind.isAdmin ? <Anchor component={Link} to={historyLink('payments', row.id)} size="sm">{t('admin.audit.history')}</Anchor> : null}
```

Strings — `en.json`: `admin.nav.audit` "Audit Log"; `admin.audit`: `title` "Audit Log", `entity` "Object type", `allEntities` "All types", `entityId` "Object ID", `actor` "Who", `action` "Action", `time` "Time", `details` "Details", `system` "System", `field` "Field", `before` "Before", `after` "After", `reason` "Reason", `ip` "IP", `empty` "No entries match these filters.", `history` "History". `ru.json`: "Журнал", "Журнал аудита", "Тип объекта", "Все типы", "ID объекта", "Кто", "Действие", "Время", "Подробнее", "Система", "Поле", "Было", "Стало", "Причина", "IP", "Нет записей с такими фильтрами.", "История".

- [ ] **Step 8: Run the web checks**

Run: `npm --prefix web run typecheck && npm --prefix web test`
Expected: all pass.

- [ ] **Step 9: Commit**

```bash
git add web/src
git commit -m "feat(web): Audit Log viewer with before/after and History links on cases and payments"
```

---

### Task 9: Mobile — withdrawn status and the refund on the case screen

**Files:**
- Modify: `mobile/src/lib/applications.ts`, `mobile/src/lib/cases.ts`, `mobile/src/lib/notifications.ts`, `mobile/src/lib/staff/queue.ts`
- Modify: `mobile/src/app/application/[id]/status.tsx`
- Modify: `mobile/src/locales/en.json`, `mobile/src/locales/ru.json`
- Test: `mobile/src/lib/__tests__/cases.test.ts`, `mobile/src/lib/__tests__/notifications.test.ts`, `mobile/src/lib/staff/__tests__/queue.test.ts`

**Interfaces:**
- Consumes: Task 1 payment columns and `application_withdrawn` notification payload.
- Produces: `CaseInfo.payment` gains `refunded_at: string | null` and `refund_reason: string | null` and now covers `paid` or `refunded` payments; `buildTimeline` handles `withdrawn`; notification text for `application_withdrawn`.

- [ ] **Step 1: Write the failing tests**

Append to `mobile/src/lib/__tests__/cases.test.ts`:

```ts
test('withdrawn ends with a refunded payment and a failed decision', () => {
  expect(states(buildTimeline({ ...base, status: 'withdrawn' }))).toEqual(['draft:done', 'payment:failed', 'decision:failed']);
});
```

Append to `mobile/src/lib/__tests__/notifications.test.ts`:

```ts
test('a withdrawal names the refunded amount and opens the case', () => {
  const n = { id: 'n', type: 'application_withdrawn', payload: { application_id: 'a1', amount: 15000, currency: 'USD', reason: 'Duplicate' }, created_at: '', read_at: null };
  expect(notificationText(n)).toBe(i18n.t('notifications.application_withdrawn', { amount: '150 USD' }));
  expect(notificationTarget(n)).toEqual({ pathname: '/application/[id]/status', params: { id: 'a1' } });
});
```

Append to `mobile/src/lib/staff/__tests__/queue.test.ts` (it already defines `admin`, `expert` and `app`; add `isFinance: false` to those three kind literals as Task 6 requires):

```ts
test('a withdrawn case is finished for everyone who sees it', () => {
  expect(bucketOf(app('withdrawn', 'e1'), admin, 'a')).toBe('finished');
  expect(bucketOf(app('withdrawn', 'me'), expert, 'me')).toBe('finished');
});
```

(Use the imports those files already have; add `notificationTarget`, `notificationText` and `i18n` imports if missing.)

- [ ] **Step 2: Run them to verify they fail**

Run: `cd mobile && npx jest src/lib/__tests__/cases.test.ts src/lib/__tests__/notifications.test.ts src/lib/staff`
Expected: FAIL — the withdrawn timeline has more steps; the notification falls back to the generic text.

- [ ] **Step 3: Implement**

`mobile/src/lib/applications.ts` — add to `BADGE_COLORS`: `withdrawn: { fg: colors.muted, bg: colors.chip },`.

`mobile/src/lib/cases.ts` — at the top of `buildTimeline`, after `const d = …`:

```ts
  if (i.status === 'withdrawn') {
    return [
      { key: 'draft', state: 'done', note: d(i.createdAt) },
      { key: 'payment', state: 'failed', note: t('case.note.refunded', { date: d(i.updatedAt) }) },
      { key: 'decision', state: 'failed', note: t('case.note.withdrawn', { date: d(i.updatedAt) }) },
    ];
  }
```

and in `CaseInfo` / `loadCase`:

```ts
  payment: { status: string; amount: number; currency: string; created_at: string; refunded_at: string | null; refund_reason: string | null } | null;
…
    supabase.from('payments').select('status, amount, currency, created_at, refunded_at, refund_reason').eq('application_id', appId)
      .in('status', ['paid', 'refunded']).order('created_at', { ascending: false }).limit(1).maybeSingle(),
```

`mobile/src/lib/notifications.ts` — in `notificationText`, before the final return:

```ts
  if (n.type === 'application_withdrawn') {
    return t('notifications.application_withdrawn', { amount: formatMoney(Number(n.payload.amount), String(n.payload.currency)) });
  }
```

`mobile/src/lib/staff/queue.ts` — `const FINISHED: AppStatus[] = ['approved', 'rejected', 'certified', 'withdrawn'];`

`mobile/src/app/application/[id]/status.tsx` — after the `needsEvidence` warning block, add:

```tsx
          {app.status === 'withdrawn' && payment?.status === 'refunded' && (
            <View style={{ backgroundColor: colors.chip, borderRadius: 18, padding: 16, gap: 6 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: colors.navy }}>
                {t('case.refunded', { amount: formatMoney(payment.amount, payment.currency), date: formatDate(payment.refunded_at) })}
              </Text>
              {payment.refund_reason ? (
                <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.navy }}>
                  {t('case.refundReason', { reason: payment.refund_reason })}
                </Text>
              ) : null}
              <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: colors.muted }}>{t('case.withdrawnNext')}</Text>
            </View>
          )}
```

Locales — `en.json`: `status.withdrawn` "Withdrawn"; `case.note.refunded` "refunded {{date}}"; `case.note.withdrawn` "withdrawn {{date}}"; `case.refunded` "{{amount}} refunded {{date}}"; `case.refundReason` "Reason: {{reason}}"; `case.withdrawnNext` "The application is withdrawn. To apply again, start a new application."; `notifications.application_withdrawn` "Your application is withdrawn and {{amount}} refunded". `ru.json`: "Отозвана"; "возвращено {{date}}"; "отозвана {{date}}"; "{{amount}} возвращено {{date}}"; "Причина: {{reason}}"; "Заявка отозвана. Чтобы подать снова, создайте новую заявку."; "Заявка отозвана, {{amount}} возвращено".

Mind `no-cyrillic.test.ts`: Russian text belongs only in `ru.json`, never in `.ts`/`.tsx`.

- [ ] **Step 4: Run the mobile checks**

Run: `cd mobile && npx tsc --noEmit && npx jest`
Expected: clean and all pass.

- [ ] **Step 5: Commit**

```bash
git add mobile/src
git commit -m "feat(mobile): withdrawn status with the refunded amount and reason on the case screen"
```

---

### Task 10: Demo data, documentation, full verification and the end-to-end check

**Files:**
- Modify: `scripts/demo-staff.ts`
- Modify: `web/README.md`
- Create: `docs/superpowers/notes/2026-10-13-payments-audit-handoff.md`

**Interfaces:**
- Consumes: everything above.
- Produces: a demo finance user `finance@demo.gbr.test` (password and TOTP like the other demo staff) and demo payments in each status, one refunded with a reason.

- [ ] **Step 1: Add the demo finance user and payments**

In `scripts/demo-staff.ts`:
- add `{ email: "finance@demo.gbr.test", name: "Demo Finance", roles: ["finance"] },` to `STAFF`;
- after the demo cases are created, ensure payments for the demo applicant's applications: one `paid` (with `stripe_payment_intent: "pi_demo_paid"`) on an `under_review` case, one `failed`, one `pending` on a draft, and one `refunded` with `refund_reason: "Demo: duplicate payment"`, `refunded_at: now`, `stripe_refund_id: "re_demo_1"` on a case moved to `withdrawn`. Insert through the service client only when the application has no payment yet, so the script stays idempotent. Use `stripe_session_id: "cs_demo_<n>"` values.

Run: `npm run db:reset && npm run demo:setup && npm run demo:staff`
Expected: the script prints the finance user's TOTP secret into `supabase/demo/.staff-totp.json`; running it twice changes nothing.

- [ ] **Step 2: Document**

`web/README.md` — add a "Payments and Audit Log" section:
- who sees what (finance: Payments only; super admin: Payments and Audit Log in Control Center);
- refunds: full only, before a decision, the application becomes `withdrawn`, reason required;
- CSV export: current filters, max 10 000 rows;
- Stripe: the webhook endpoint must subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded` **and `refund.failed`**; `payment-refund` uses `STRIPE_SECRET_KEY` (already set for checkout);
- local testing: `stripe listen --forward-to localhost:54321/functions/v1/stripe-webhook`.

Create `docs/superpowers/notes/2026-10-13-payments-audit-handoff.md` with: what was built, the planning deviations listed at the top of this plan, known gaps (partial refunds, own PDF invoices, country officer screens, dashboard, records/certificates, reports), and an "End-to-end check" section filled in Step 4.

- [ ] **Step 3: Full verification**

Run each and read the output:

```bash
npm run db:reset && npm run db:test
npm run db:lint
npm run fn:check && npm run fn:test
npm --prefix web run typecheck && npm --prefix web test && npm --prefix web run build
cd mobile && npx tsc --noEmit && npx jest
```

Expected: everything passes. Fix failures before going on (use superpowers:systematic-debugging for anything unclear).

- [ ] **Step 4: End-to-end check in the in-app browser (local stack)**

With `supabase start`, `npm run fn:serve`, `stripe listen --forward-to localhost:54321/functions/v1/stripe-webhook`, `npm run web:dev`, and the mobile app (or the demo data):

1. Applicant pays a draft in Stripe test mode (card `4242 4242 4242 4242`) and submits → the payment is `paid`.
2. Sign in as `finance@demo.gbr.test` with TOTP (`npm run demo:totp`) → only "Payments" in the menu; `/queue` redirects to Payments.
3. Filter by status "Paid", open the payment → "Refund" → empty reason is refused → reason "Duplicate payment" → success toast; the row shows "Refunded", the application badge "Withdrawn".
4. The applicant gets the e-mail (Inbucket at `localhost:54324`) and the in-app notification; the mobile case screen shows the amount and the reason.
5. Refund again via the API (or reopen the drawer): the button is gone; a direct call returns `ALREADY_REFUNDED`.
6. Export CSV → the file opens in a spreadsheet with correct columns and Cyrillic names.
7. Sign in as `admin@demo.gbr.test` → Control Center → Payments → the payment → "History" → the Audit Log shows the `payments` update (paid → refunded with reason and actor) and the `status_change` to `withdrawn`.
8. Switch to RU and to the dark theme on Payments and Audit Log.

Record the result (passed / not as planned, with the follow-up) in the handoff note.

- [ ] **Step 5: Commit**

```bash
git add scripts/demo-staff.ts web/README.md docs/superpowers/notes/2026-10-13-payments-audit-handoff.md
git commit -m "docs: payments and Audit Log demo data, README section, handoff and E2E result"
```
