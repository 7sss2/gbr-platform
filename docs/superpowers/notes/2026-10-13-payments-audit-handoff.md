# GBR 2b-2b handoff: Payments, refunds and the Audit Log

Branch `feat/2b2b-payments-audit`. Spec: `docs/superpowers/specs/2026-10-13-gbr-payments-audit-design.md`; plan: `docs/superpowers/plans/2026-10-13-gbr-2b2b-payments-audit.md`.

## What was built

- **Database:** application status `withdrawn` (final, no outgoing transitions); refund columns on `payments` (`refund_reason`, `refunded_by`, `refunded_at`, `stripe_refund_id`); one trigger that turns any refund (portal or Stripe dashboard) into the right application effect (withdraw an undecided case; after a decision keep the status and notify finance); RPCs `payment_refund_check`, `payment_record_refund`, `payments_list`, `payments_export` (max 10 000 rows), `audit_log_list`, `audit_log_entities`; `staff_queue` shows withdrawn cases in `finished`; `assign_expert` refuses them.
- **Edge Functions:** `payment-refund` (finance or super admin, full refund through the Stripe Refunds API with idempotency key `refund-<payment_id>`, rate limited); `stripe-webhook` handles `refund.failed` (audit row and notification to finance, deduplicated by event id).
- **E-mails and notifications:** applicant `application_withdrawn` (amount and reason), staff `refund_after_decision` and `refund_failed`, EN and RU.
- **Web:** `/admin/payments` (filters, drawer, guarded refund with reason, CSV export of the current filter; `finance` is a portal role that sees only Payments), `/admin/audit` (super admin: filters, before/after diff, History links from cases and payments).
- **Mobile:** the case screen shows the withdrawn status with the refunded amount and reason.
- **Demo:** `finance@demo.gbr.test` and demo payments APP-2026-900004 (paid, `pi_demo_paid`), 900005 (failed), 900006 (pending), 900007 (refunded, "Demo: duplicate payment", case withdrawn); `npm run demo:staff` is idempotent.

## Deviations from the spec, decided while planning

- Routes: Payments is `/admin/payments` (with `?open=<payment id>` for the drawer) inside the Control Center shell, not `/payments` and `/payments/:id`; the side menu is filtered by role, so a finance-only user sees just "Payments".
- Withdrawn cases stay in `staff_queue`, in the `finished` bucket, so staff can still find them.
- The read RPCs live in `20261013000700_cc_payments_audit_read.sql`, the refund schema in `…0600_cc_payments_refund.sql`.
- The refund trigger updates `applications.status` directly (and logs `status_change`) instead of calling `transition_application`: only the service role and `postgres` can update `payments`, and a Studio fix by `postgres` must not fail on the actor check.
- `payment_refund_check` does not lock; `payment_record_refund` locks the row and, when the webhook got there first, fills in the reason, actor and refund id.
- `payment_rows` also accepts an `id` filter so the drawer can open a payment from a notification link.
- `refund_after_decision` and `refund_failed` notifications link to `/admin/payments?open=<payment id>`.

## Decisions made during implementation

- Webhook-first race: when `charge.refunded` arrives before the portal records its refund, an audit row `refund_reason_added` (reason, actor) is written and the not-yet-sent `application_withdrawn` notification gets the reason. If that e-mail already went out, it shows "-" for the reason (the in-app text and the payment row have it).
- `from`/`to` filters must be ISO `YYYY-MM-DD` (stricter than the plan; Postgres would otherwise accept `yesterday`).
- A redelivered `refund.failed` event does not notify finance twice.
- CSV: the BOM is written as an escape, and the download link is attached to the page before the click (Firefox/Safari); the object URL is released afterwards.
- The Payments drawer shows "loading", not "not found", while the list loads (deep links from notifications).
- Payments currency filter and Audit Log text filters apply on Enter/blur and re-sync with the URL (back/forward), so the visible filter equals the applied one.
- The refund reason field has no `required` marker yet (validation is manual).

## Known gaps / follow-ups

Out of scope for 2b-2b: partial refunds, own PDF invoices, country officer screens, dashboard, records/certificates, reports.

Closed on 2026-10-14 by the follow-up plan `docs/superpowers/plans/2026-10-14-gbr-2b2b-followups.md` (branch `fix/2b2b-followups`, migration `20261014000100_cc_payments_followups.sql`):

- **Database:** reason length checked in `payment_record_refund` (5–500, stored trimmed); a refund on an already withdrawn case logs `refund_after_withdrawal` and notifies nobody; `payments_export` scans once; one `iso_date()` helper; `%`/`_` in `q` and actor match literally (`like_escape()`); `refundable_status` no longer PUBLIC; unique `stripe_payment_intent`; `refund.failed` handled by one locked RPC `payment_refund_failed` (no double or lost notifications). All previously untested cases now have pgTAP tests (`26_cc_payments_followups.test.sql`).
- **Edge Functions:** no Stripe text in `STRIPE_ERROR` responses; a refund Stripe created but did not complete logs `refund_not_completed` with its id; the rate limit counts invalid requests too; missing tests added.
- **E-mails:** "Open the payment" line only with `PORTAL_URL`; Stripe failure codes in words (EN/RU); "—" instead of `NaN` for a missing amount; tests for `refund_after_decision`, RU, no portal, HTML escaping.
- **Web, Payments:** finance + expert users get the Cases / Control Center switch; an expert opening `/admin` lands on the queue; the reason field is required and the modal resets on close; the blocked-refund text is `aria-describedby`; empty category shows "—"; a failed payment load offers Retry; filter changes clear `?open`; no "not found" flash for out-of-page `?open`; bad `from`/`to` dropped, pages clamped, an empty page past the end returns to page 1; tests for all of these and for CSV prefixes, export failure, no case link for finance, notification link fallback.
- **Web, Audit Log:** long values scroll inside the cell; "No field changes" hint; `updated_at` shown on insert/delete snapshots; own date labels; tests for History-link visibility and reasons.
- **Mobile:** the payment step shows a refund after a decision; withdrawn dates use `refunded_at`; staff cannot assign a withdrawn case.
- **Demo data:** the demo refund (APP-2026-900007) names Demo Finance as the refunder.
- **Demo data note (not a gap):** `supabase/demo/01_demo_data.sql` sets the empty-string auth token columns on its demo applicants (current GoTrue cannot list users with NULL tokens).
- **Review fixes:** reason length is counted in characters in the modal and the Edge Function (as the database does); the empty-page redirect on Payments and the Audit Log only acts on the result of the current URL; impossible dates such as `2026-02-30` are dropped from the URL.

Still open:

- `npm run demo:staff` re-writes a `record_categories` audit row on every run (pre-existing upsert, harmless).
- The pgTAP files `05_transitions` and `06_evidence` check sequence-based numbers, so `npm run db:test` passes only right after `npm run db:reset`.
- A live Stripe test-mode refund is still to be run on staging before the pilot.

## End-to-end check

Run 2026-10-14 by the controller: web portal in the in-app browser, local stack with the demo data; functions served with `supabase functions serve` and an env file with a deliberately invalid Stripe key (no Stripe test key or Stripe CLI on this machine).

Passed:
- `finance@demo.gbr.test` signs in with TOTP and lands on Payments (from `/queue`); the side menu shows only "Payments"; `/case/abc` redirects to Payments; the user menu shows the Finance badge.
- The list shows demo payments in every status (pending, failed, paid, refunded) with application status badges, including Withdrawn; the "Paid" filter narrows to 4 rows and the URL keeps it.
- Paid payment (APP-2026-900004): Refund opens the modal with the withdrawal warning and "Refund 150.00 USD"; an empty reason is refused inline; with a reason Stripe refuses (invalid key) and the modal shows the `STRIPE_ERROR` text; the database is unchanged (payment paid, application under_review, no refund audit rows).
- Refunded demo payment (APP-2026-900007): refund date, reason and Stripe refund id shown, no Refund button.
- CSV export of the "Refunded" filter: `gbr-payments-<date>.csv`, UTF-8 BOM, quoted fields, RU header, amount 150.00, ISO dates.
- `admin@demo.gbr.test`: Control Center menu shows Categories, Rules, Staff, Countries & settings, Payments, Audit Log; "History" on the payment opens `/admin/audit` filtered to it; the expanded update row shows status paid -> refunded, `refund_reason`, `refunded_at`, `stripe_refund_id`; the `status_change` row shows under_review -> withdrawn with the reason and IP.
- RU and EN texts on Payments, the drawer and the Audit Log.

Not as planned / not run:
- A successful live Stripe refund was not run (no Stripe test key or CLI locally). The success path, idempotency and webhook paths are covered by the Deno integration tests with the fake Stripe gateway (`payment-refund.test.ts`). Follow-up: run it once on staging in Stripe test mode before the pilot.
- The demo refunded payment has no `refunded_by`, so the drawer says "In the Stripe dashboard" although it has a reason (demo-data artefact only).
- Mobile screens and e-mails (Inbucket) were not checked by hand; covered by jest and notify tests.
- Dark theme only; the light theme was not switched in this run.
