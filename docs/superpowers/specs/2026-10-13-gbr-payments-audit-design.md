# GBR Sub-project 2b-2b — Payments, refunds and the Audit Log (design)

Date: 2026-10-13. Parent: 2b — Control Center (`2026-10-13-gbr-control-center-config-design.md`, handoff `docs/superpowers/notes/2026-10-13-control-center-config-handoff.md`). Source requirements: TZ v1.0 §3 (roles: Finance/Admin), §18 (Payments), §19 (Control Center: Payments, Audit Log), §22 (Audit Log), §30 (MVP: Payment, Audit Log).

2b-2 (operations and reporting) is split into parts, each with its own spec, plan and implementation. Order chosen for the pilot with real applications:

| Part | Scope |
|---|---|
| **2b-2b (this spec)** | Payments list, refunds from the portal, `finance` role screens, CSV export, Audit Log viewer |
| 2b-2c | Records and certificates: status changes, cancellation, reissue |
| 2b-2a | Dashboard (KPIs) |
| 2b-2d | `country_officer` screens |
| 2b-2e | Extra services and surcharges (TZ §18) |
| 2b-2f | Reports and exports |

## 1. Goal and scope

Before the pilot, GBR can refund a payment from the portal with a recorded reason and actor, accounting can export payments, and the super admin can see who changed what. Today a refund is possible only in the Stripe dashboard, and nobody can read `audit_log` without Supabase Studio.

Finance and super admin can:

1. **Payments** — list with filters (status, period, currency, country, application number), a payment card with the Stripe receipt and history.
2. **Refund** — full refund of a `paid` payment with a required reason, while the application has no decision yet. The application becomes `withdrawn`.
3. **CSV export** — payments for the current filters.

Super admin can also:

4. **Audit Log** — filter by entity, actor, action and period; expand a row to see the changed fields (before → after). "History" links on the case page and the payment card open the log filtered to that object.

Applicant sees (mobile app): status "Withdrawn", the payment "Refunded" with the reason, and gets an e-mail and in-app notification.

**Decisions:**

- Refunds are full only. Partial refunds are out of scope.
- A refund is allowed while the application is `draft`, `submitted`, `pre_check`, `under_review`, `additional_evidence` or `committee_review`. Not after a decision (`approved`, `rejected`, `appeal`, `certified`) and not on `withdrawn`.
- `withdrawn` is final: no transitions out of it. To apply again the applicant starts a new application.
- Financial documentation for the pilot = Stripe receipts (`receipt_url`, already stored) + CSV export. GBR's own PDF invoices are out of scope.
- The portal records the refund immediately after Stripe accepts it; the webhook is not needed for the happy path (approach chosen over "request, then wait for the webhook" and over a refund queue).

**Out of scope:** partial refunds; own PDF invoices and credit notes; dashboard; records and certificates; country officer screens; extra services; reports beyond the payments CSV; editing or deleting audit rows (never allowed).

Languages: EN and RU for every new string, e-mail and status label.

## 2. Architecture

```
supabase/migrations/20261013000500_cc_withdrawn_status.sql NEW — adds the enum value only
supabase/migrations/20261013000600_cc_payments_audit.sql   NEW — transitions, refund columns, triggers, RPCs
supabase/functions/payment-refund/                          NEW — handler.ts, index.ts
supabase/functions/_shared/stripe.ts                        + createRefund, refund.failed event
supabase/functions/stripe-webhook/handler.ts                + refund.failed; charge.refunded idempotent with portal refunds
supabase/functions/_shared/email-templates.ts               + application_withdrawn, refund_failed
supabase/functions/notify/                                  + the two new notification types
supabase/tests/database/22_cc_payments_audit.test.sql       NEW — pgTAP
supabase/functions/tests/payment-refund.test.ts             NEW
web/src/lib/admin/payments.ts, audit.ts                     NEW — data functions + pure helpers (filters, CSV, diff)
web/src/pages/admin/PaymentsPage.tsx, AuditPage.tsx         NEW
web/src/components/admin/RefundModal.tsx, PaymentDrawer.tsx NEW
web/src/components/RequireStaff.tsx, lib/staff.ts           + finance gate and landing page
mobile/src/…                                                + withdrawn status, refunded payment with reason
```

Reads go through `security definer` RPCs (joins across applications, profiles, categories and `auth.users`, with paging). The refund needs the Stripe secret key, so it goes through the `payment-refund` Edge Function, which writes through a service-role-only RPC. Existing audit triggers on `payments` and `applications` record every change.

## 3. Database (`20261013000500_cc_withdrawn_status.sql`, `20261013000600_cc_payments_audit.sql`)

### 3.1 Schema

- `alter type public.application_status add value 'withdrawn'` in its own migration (`…0500`): Postgres cannot use a new enum value in the transaction that adds it. No row in `status_transitions` leads out of it.
- `status_transitions`: `(s, 'withdrawn', 'system')` for each refundable status `s` listed in §1.
- `payments` + `refund_reason text`, `refunded_by uuid references auth.users`, `refunded_at timestamptz`, `stripe_refund_id text unique`. Check: `status <> 'refunded' or refunded_at is not null`.
- Index `audit_log (created_at desc)`; index `payments (created_at desc)`.

### 3.2 Refund effect — one path for portal and Stripe dashboard

Trigger `payments_refund_effects` (after update of `status`, when it becomes `refunded`), `security definer`:

- If the application is in a refundable status: `transition_application(app, 'withdrawn', refund_reason)` (actor `system`; the trigger runs inside a service-role call — the Edge Function or the webhook).
- Otherwise (a refund made in the Stripe dashboard after a decision): the application keeps its status; `log_action('refund_after_decision', 'applications', app_id)` and a `refund_after_decision` notification to every finance and super admin user.

`mark_payment` (webhook) sets `refunded_at = now()` when it moves a payment to `refunded` and leaves `refund_reason` and `refunded_by` null.

`applications_status_effects` (replaced): for `to = 'withdrawn'` it inserts `application_withdrawn` (payload: application id and number, amount, currency, reason) instead of `status_changed`. Withdrawn applications drop out of `staff_queue`; the case page stays readable.

### 3.3 RPCs

| Function | Behaviour | Errors |
|---|---|---|
| `payment_record_refund(p_payment uuid, p_refund_id text, p_reason text, p_actor uuid)` | Service role only. Locks the payment; `paid` → `refunded` with reason, actor, `refunded_at`, refund id. Already refunded with the same refund id → returns the row (idempotent). | `PAYMENT_NOT_FOUND`, `ALREADY_REFUNDED`, `INVALID_PAYMENT_TRANSITION` |
| `payment_refund_check(p_payment uuid)` | Service role only. Locks the payment and its application; raises unless the payment is `paid` and the application is refundable. Returns `stripe_payment_intent`, amount, currency, application id. | `PAYMENT_NOT_FOUND`, `ALREADY_REFUNDED`, `REFUND_NOT_ALLOWED` |
| `payments_list(p_filter jsonb, p_limit int, p_offset int)` | Finance or super admin. Filter keys: `status[]`, `from`, `to`, `currency`, `country`, `q` (application number prefix). Rows: payment fields, application id/number/status, applicant name and e-mail, organization name, category name, country, refund fields with the refunder's name, `total_count`. Newest first. | `FORBIDDEN`, `BAD_REQUEST` |
| `payments_export(p_filter jsonb)` | Same filter, no paging, max 10 000 rows. | `FORBIDDEN`, `EXPORT_TOO_LARGE` |
| `audit_log_list(p_filter jsonb, p_limit int, p_offset int)` | Super admin. Filter keys: `entity`, `entity_id`, `actor`, `action`, `from`, `to`. Rows: audit fields + actor name and e-mail, `total_count`. Newest first. | `FORBIDDEN`, `BAD_REQUEST` |
| `audit_log_entities()` | Super admin. Distinct `entity` values for the filter. | `FORBIDDEN` |

All RPCs: `set search_path = ''`, `revoke execute from public, anon`; role checks through `public.has_role`, which already requires `aal2`. Error codes raised as the exception message.

### 3.4 Policies

- `payments` select: unchanged (applicant, finance, super admin). Writes stay closed to clients.
- `audit_log`: unchanged (super admin reads; nobody updates or deletes).
- Finance gets `select` on the applications it has payments for only through `payments_list` — no new table policies.

## 4. `payment-refund` Edge Function

Request `POST { payment_id, reason }`. Caller must be finance or super admin with `aal2` (checked through the user client calling `has_role`, as in `staff-invite`).

1. Validate input: `payment_id` uuid, `reason` trimmed 5–500 characters. Rate limit per caller (`ratelimit.ts`).
2. `payment_refund_check(payment_id)`.
3. `stripe.createRefund({ payment_intent, idempotencyKey: 'refund-' + payment_id, metadata: { payment_id, application_id } })`. A double click or retry returns the same Stripe refund.
4. Stripe refund `status` is `succeeded` or `pending` → `payment_record_refund(payment_id, refund.id, reason, caller)`. The trigger withdraws the application and queues `application_withdrawn` (e-mailed by the existing `notifications_dispatch` → `notify`).
5. Stripe error or refund `failed`/`canceled` → nothing is written; respond `STRIPE_ERROR` with Stripe's message code.
6. Response `{ payment, application_status }`.

Errors: `FORBIDDEN` (403), `BAD_REQUEST` (400), `PAYMENT_NOT_FOUND` (404), `ALREADY_REFUNDED`, `REFUND_NOT_ALLOWED` (409), `RATE_LIMITED` (429), `STRIPE_ERROR` (502).

If step 4 fails after Stripe accepted the refund, the webhook `charge.refunded` later moves the payment to `refunded` through `mark_payment` and the same trigger withdraws the application; the reason is then missing, and the function logs `refund_record_failed` with the reason through `log_action`.

### 4.1 Webhook changes

- `charge.refunded`: unchanged mapping; `mark_payment` is already idempotent when the payment is `refunded`.
- `refund.failed` (new): find the payment by `payment_intent`; `log_action('refund_failed', 'payments', id, failure_reason)`; `refund_failed` notification to finance and super admin users. The payment status is not changed back automatically — staff resolve it in Stripe.

## 5. Web

### 5.1 Access and navigation

- `finance` becomes a staff kind with portal access. A finance-only user lands on `/payments` and sees only "Payments" in the header (no queue, no Control Center). Super admin sees "Payments" and "Audit Log" in the Control Center side menu.
- `/payments` and `/payments/:id` under a `RequireFinance` guard (finance or super admin); `/admin/audit` under `RequireSuperAdmin`.

### 5.2 Payments — `/payments`

- Table: date, application number (link to the case for staff who can open it), applicant / organization, category, country, amount with currency, status badge (Pending / Paid / Failed / Refunded). Filters: status, period, currency, country, search by application number. Paging 50.
- Row opens a drawer (`/payments/:id`): all fields, Stripe receipt link, refund block (reason, who, when, Stripe refund id), "History" → Audit Log (super admin), "Refund" button.
- "Refund" is shown for `paid` payments; disabled with an explanation when the application already has a decision. Modal: amount and application, required reason, warning "The application will be withdrawn. This cannot be undone." Confirm button repeats the amount.
- "Export CSV" downloads the current filter: UTF-8 with BOM, comma-separated, every field quoted, amounts in major units with a dot, dates in ISO 8601 UTC, header row in the UI language.

### 5.3 Audit Log — `/admin/audit`

- Table: time, actor (name, e-mail; "System" when null), action, entity, entity id. Filters: entity, actor (search), action, period. Paging 50.
- Expanded row: changed fields only (before → after) for updates, full snapshot for inserts and deletes, reason and IP when present. Secret columns are already stripped by `audit_row`.
- Opened with `?entity=…&entity_id=…` from the "History" links on the case page (super admin) and the payment drawer.

### 5.4 Status

`withdrawn` gets a badge and EN/RU labels in the queue filters, case page and timeline.

### 5.5 Code layout

Pure logic (filter → RPC params, CSV building, audit diff, refundable check for the button) in `web/src/lib/admin/payments.ts` and `audit.ts` with unit tests. Data functions call the RPCs and the Edge Function and throw the server error code.

## 6. Mobile

Display only: status "Withdrawn" (EN/RU) in the list, case screen and timeline; the payment block shows "Refunded", the date and the reason; the `application_withdrawn` notification opens the case.

## 7. Errors

New codes mapped in `web/src/lib/errors.ts` (and mobile where shown): `ALREADY_REFUNDED`, `REFUND_NOT_ALLOWED`, `STRIPE_ERROR`, `EXPORT_TOO_LARGE`, `PAYMENT_NOT_FOUND`. Reused: `FORBIDDEN`, `BAD_REQUEST`, `RATE_LIMITED`, `INVALID_PAYMENT_TRANSITION`.

## 8. Testing

- **pgTAP** (`22_cc_payments_audit.test.sql`): refund of a paid payment withdraws an application in each refundable status; refund after a decision keeps the status, logs `refund_after_decision` and notifies finance; `withdrawn` has no outgoing transitions; `payment_record_refund` idempotent with the same refund id and `ALREADY_REFUNDED` otherwise; `payment_refund_check` refuses pending/failed/refunded payments and decided applications; `application_withdrawn` notification instead of `status_changed`; `payments_list` / `payments_export` for finance and super admin, refused to applicant, expert, committee and without `aal2`; filters and `total_count`; `audit_log_list` only for super admin; withdrawn cases not in `staff_queue`.
- **Deno** (`payment-refund.test.ts`, existing fakes): success records the refund and returns `withdrawn`; Stripe called with the idempotency key; retry after success returns `ALREADY_REFUNDED` without a second Stripe call; Stripe error writes nothing; decided application → `REFUND_NOT_ALLOWED`; non-finance and `aal1` → 403; bad reason → 400; record failure after Stripe success logs `refund_record_failed`. Webhook: `refund.failed` logs and notifies.
- **Vitest** (`web`): CSV builder (quoting, BOM, amounts, dates), audit diff, filter params; refund modal requires a reason and shows the warning; refund button disabled after a decision; finance user lands on payments and has no queue; audit page hidden from non-admins.
- **Mobile**: withdrawn label and refunded payment block.
- **Manual E2E** (in-app browser, local stack, Stripe test mode with `stripe listen`): applicant pays a draft and submits → finance user signs in (MFA) and sees only Payments → refund with a reason → application `withdrawn`, applicant e-mail and in-app notification, mobile shows the reason → second refund refused → CSV contains the row → super admin opens "History" on the payment and sees the refund in the Audit Log; RU and both themes.

## 9. Demo and documentation

- `npm run demo:staff` adds a finance user (TOTP in `supabase/demo/.staff-totp.json`) and payments in each status, one refunded with a reason.
- `web/README.md`: Payments and Audit Log sections; Stripe webhook must subscribe to `refund.failed` in addition to the existing events.
- Handoff note: `docs/superpowers/notes/2026-10-13-payments-audit-handoff.md`.
