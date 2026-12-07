# GBR 2b-2b follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the "Known gaps / follow-ups" of the 2b-2b handoff: harden the refund database code and Edge Functions, fix the refund e-mails, polish the Payments and Audit Log pages, fix the mobile refund display and add the missing tests.

**Architecture:** One new migration (`20261014000100_cc_payments_followups.sql`) replaces the affected functions; Edge Functions move the `refund.failed` handling into one atomic RPC; notify gets conditional payment links and readable Stripe failure reasons; web and mobile fixes stay inside the existing files. No new screens.

**Tech Stack:** Supabase Postgres (pgTAP), Deno Edge Functions, Vite + React + Mantine (Vitest), Expo / React Native (Jest).

**Spec:** `docs/superpowers/notes/2026-10-13-payments-audit-handoff.md`, section "Known gaps / follow-ups" (the 2b-2b spec `docs/superpowers/specs/2026-10-13-gbr-payments-audit-design.md` still applies).

## Global Constraints

- Branch `fix/2b2b-followups` from `main` (after PR #5).
- Do not edit applied migrations; replace functions in a new migration `supabase/migrations/20261014000100_cc_payments_followups.sql`.
- Refund reason: 5–500 characters after trim (same as the Edge Function and the web modal).
- Export limit stays 10 000 rows.
- Error codes are RAISE messages with `errcode = 'P0001'` (`BAD_REQUEST`, `FORBIDDEN`, …); clients map them via `errors.<CODE>`.
- UI texts in both `web/src/locales/en.json` and `ru.json` (mobile: `mobile/src/locales/*.json`).
- After DB changes: `npm run db:reset`, `npm run db:types` (updates `shared/` and `supabase/functions/_shared/` types), `npm run db:lint`.
- Checks: `npm run db:test`, `npm run fn:check`, `npm run fn:test`, `npm run web:test`, `npm --prefix web run build`, `cd mobile && npm test && npx tsc --noEmit`.
- Conventional commits, one per task.

## Out of scope (stays in the handoff as known)

- `npm run demo:staff` re-writing the `record_categories` audit row (pre-existing upsert, harmless).
- A live Stripe test-mode refund (needs staging).
- Partial refunds, PDF invoices, country officer screens, dashboard, reports.

## Review Focus

1. A `?open=<id>` deep link to a payment outside the current page: the drawer must show loading, then the payment — never a "not found" flash; a network error must offer Retry.
2. Search text containing `%` or `_` (Payments `q`, Audit `actor`) must match literally, not as a wildcard.
3. A hand-edited URL with `from=yesterday` or `page=99999999`: the page must not end in an error screen or a stuck empty page.
4. A redelivered or concurrently delivered `refund.failed` event: exactly one audit row and one notification per staff member, even if the first attempt failed half-way.
5. A refund e-mail when `PORTAL_URL` is unset or the payload lacks an amount: no dangling "Open the payment:" line, no `NaN`.

---

### Task 1: Database hardening (migration + pgTAP)

**Files:**
- Create: `supabase/migrations/20261014000100_cc_payments_followups.sql`
- Create: `supabase/tests/database/26_cc_payments_followups.test.sql`
- Modify: `shared/database.types.ts`, `supabase/functions/_shared/database.types.ts` (generated)

**Interfaces:**
- Produces: `public.iso_date(p text) returns date` (raises `BAD_REQUEST`), `public.like_escape(p text) returns text`, `public.payment_refund_failed(p_intent text, p_event_id text, p_refund_id text, p_reason text) returns boolean` (service role; true when the event was new), unique index `payments_stripe_payment_intent_key`.

What changes:
1. `iso_date(text)`: `null` for null/empty; otherwise must match `^\d{4}-\d{2}-\d{2}$` and cast, else `BAD_REQUEST`. `immutable`, `search_path = ''`, revoked from `public, anon, authenticated` (used inside security definer functions only).
2. `like_escape(text)`: `replace(replace(replace(p, '\', '\\'), '%', '\%'), '_', '\_')`. Same grants.
3. `payment_rows`: use `iso_date` for `from`/`to`; `q` filter becomes `ilike public.like_escape(upper(btrim(f ->> 'q'))) || '%'`.
4. `payments_export`: one scan — `return query select * from public.payment_rows(p_filter) limit 10001; get diagnostics n = row_count; if n > 10000 then raise EXPORT_TOO_LARGE`. Raising after `return query` discards the result.
5. `audit_log_list`: `iso_date` for dates; actor filter `ilike '%' || public.like_escape(v_actor) || '%'`.
6. `payment_record_refund`: after the not-found check, `if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then raise BAD_REQUEST`; store `btrim(p_reason)`.
7. `payments_refund_effects`: if the application is already `withdrawn`, log `refund_after_withdrawal` (payment id) and notify nobody; refundable → as now; else → `refund_after_decision` as now.
8. `payment_refund_failed(...)`: `pg_advisory_xact_lock(hashtextextended('refund_failed:' || p_event_id, 0))`; find the payment by intent (none → `false`); if an `audit_log` row `refund_failed` with `new_value->>'event_id' = p_event_id` exists → `false`; else `log_action_as('refund_failed', 'payments', id, null, p_reason, {event_id, refund_id})` and insert `refund_failed` notifications for distinct finance and super admin users with `{payment_id, application_id, application_number, reason}`; return `true`. Grant to `service_role` only.
9. `create unique index payments_stripe_payment_intent_key on public.payments (stripe_payment_intent) where stripe_payment_intent is not null;`
10. `revoke execute on function public.refundable_status(public.application_status) from public, anon, authenticated;`

- [ ] **Step 1: Write the failing test file** `26_cc_payments_followups.test.sql` (same setup style as `25_…`: `pg_temp.login`, users applicant `…0a`, finance `…0f`, expert `…0e`, admin `…05`; applications with numbers `APP-2026-810001…`). Assertions:
  - `payments_list('{"q":"%"}')` returns 0 rows; `payments_list('{"q":"APP-2026-81"}')` returns the seeded rows (wildcards are literal).
  - `payments_list('{"to":"2026-13-40"}')` throws `BAD_REQUEST`.
  - `audit_log_list('{"actor":"Fatima"}')` finds the finance actor's row; `'{"actor":"%"}'` finds none; `'{"from":"2099-01-01"}'` returns 0; `'{"from":"x"}'` throws `BAD_REQUEST`.
  - Expert and aal1 admin: `audit_log_list()` throws `FORBIDDEN`.
  - `authenticated` calling `public.payment_rows('{}')` throws `42501`.
  - 10 001 `failed` payments on one application (`generate_series`, unique `stripe_session_id`) → `payments_export('{"q":"APP-2026-810009"}')` throws `EXPORT_TOO_LARGE`; with `"status":["paid"]` it returns.
  - `payment_record_refund(…, 'abc', …)` and a 501-character reason throw `BAD_REQUEST`; `'  Duplicate  '` is stored as `'Duplicate'`.
  - `assign_expert` on a withdrawn application throws `APPLICATION_NOT_FOUND`.
  - Refund via `mark_payment` on an `approved` application → one `refund_after_decision` audit row and notifications for finance and admin, application stays `approved`.
  - Webhook-only refund (`mark_payment(session, 'refunded')`) on `under_review` → application `withdrawn`, one `application_withdrawn` notification with `reason` null.
  - Already-emailed race: set that notification's `emailed_at`, then `payment_record_refund` with a reason → payment gets the reason, the notification payload keeps `reason` null, audit row `refund_reason_added` exists.
  - A second payment refunded on a `withdrawn` application → audit `refund_after_withdrawal`, no new notifications.
  - `payment_refund_failed('pi_x', 'evt_1', 're_1', 'expired_or_canceled_card')` returns true, twice for the same event returns false; one audit row; one notification per finance/admin user; unknown intent returns false.
  - Inserting a second payment with the same `stripe_payment_intent` throws `23505`.
- [ ] **Step 2: Run** `npm run db:test` — the new file fails (functions missing / old behaviour).
- [ ] **Step 3: Write the migration** with the 10 changes above (full `create or replace` bodies of `payment_rows`, `payments_export`, `audit_log_list`, `payment_record_refund`, `payments_refund_effects`; existing grants stay as in `…0700`).
- [ ] **Step 4: Run** `npm run db:reset && npm run db:test && npm run db:lint && npm run db:types` — all pass, types now include `payment_refund_failed`.
- [ ] **Step 5: Commit** `fix(db): validate refund reasons, escape search wildcards, export in one scan and record refund.failed atomically`

### Task 2: Edge Functions

**Files:**
- Modify: `supabase/functions/payment-refund/handler.ts`, `supabase/functions/stripe-webhook/handler.ts`
- Test: `supabase/functions/tests/payment-refund.test.ts`

**Interfaces:**
- Consumes: `payment_refund_failed` RPC (Task 1).

What changes:
1. `payment-refund`: rate limit right after the role check, before reading the body (invalid requests count too).
2. `STRIPE_ERROR` responses carry no Stripe text: `throw new HttpError(502, "STRIPE_ERROR")`; the detail stays in `console.error`.
3. A refund that Stripe created but reports as `requires_action`/`failed`/`canceled`: log an audit row `refund_not_completed` (`p_data: { stripe_refund_id, status }`, reason, IP, request id) before answering 502, so staff can match it.
4. `stripe-webhook` `refundFailed`: replace the select/check/insert sequence with one `svc.rpc("payment_refund_failed", { p_intent, p_event_id, p_refund_id, p_reason })`.
5. `sessionForIntent` keeps `maybeSingle` (the intent is unique now, Task 1).

- [ ] **Step 1: Write the failing tests** in `payment-refund.test.ts`:
  - reason of 501 characters → 400 `BAD_REQUEST`; `payment_id: "abc"` → 400; random uuid → 404 `PAYMENT_NOT_FOUND`.
  - super admin (with `makeStaff(…, "super_admin")` + `signInAal2`) may refund → 200.
  - a `pending` payment → 409 `REFUND_NOT_ALLOWED`, Stripe not called.
  - Stripe throws `new Error("secret detail")` → body `message` does not contain `secret detail`; no `refund*` audit rows, no `application_withdrawn` notification.
  - `refundStatus = "requires_action"` → 502 and one `refund_not_completed` audit row carrying the refund id.
  - webhook `refund.failed` notifies a super admin too.
  - 31 bad requests (`reason: "x"`) in a row → the 31st is 429.
- [ ] **Step 2: Run** `npm run fn:test -- --filter refund` (or the whole `npm run fn:test`) — new tests fail.
- [ ] **Step 3: Implement** the five changes.
- [ ] **Step 4: Run** `npm run fn:check && npm run fn:test` — pass.
- [ ] **Step 5: Commit** `fix(functions): no Stripe text to clients, log incomplete refunds, count every refund request and handle refund.failed in one call`

### Task 3: Refund e-mails

**Files:**
- Modify: `supabase/functions/_shared/email-templates.ts`, `supabase/functions/notify/handler.ts`
- Test: `supabase/functions/tests/email.test.ts`, `supabase/functions/tests/notify.test.ts`

What changes:
1. Remove the "Open the payment: {payment_url}" lines from `refund_failed` and `refund_after_decision`; add `PAYMENT_LINE` (EN "Open the payment: {payment_url}", RU "Открыть платёж: {payment_url}") appended only when `payment_url` is set (like `CASE_LINE`).
2. `REFUND_FAILURE: Record<Lang, Record<string, string>>` for Stripe codes `lost_or_stolen_card`, `expired_or_canceled_card`, `charge_for_pending_refund_disputed`, `insufficient_funds`, `declined`, `merchant_request`, `unknown`; `renderEmail` fills `reason_label` from it (fallback: the raw code); `refund_failed` uses `{reason_label}`.
3. notify `formatAmount`: return "—" when the amount is not a finite number or the currency is empty.

- [ ] **Step 1: Write the failing tests**: `email.test.ts` — `refund_failed` without `payment_url` has no "Open the payment" text; with code `expired_or_canceled_card` shows "card has expired or was cancelled" (EN) and the RU text; unknown code shows the code; `refund_after_decision` EN and RU subjects; `application_withdrawn` escapes `<b>` in the reason in HTML. `notify.test.ts` — `application_withdrawn` with a payload without amount sends "—", not `NaN`; `refund_after_decision` e-mail with portal link.
- [ ] **Step 2: Run** `npm run fn:test` — fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run fn:check && npm run fn:test` — pass.
- [ ] **Step 5: Commit** `fix(functions): refund e-mails without dangling links, readable Stripe reasons and safe amounts`

### Task 4: Web — Payments

**Files:**
- Create: `web/src/lib/admin/query.ts`
- Modify: `web/src/components/HeaderControls.tsx` (SectionSwitch), `web/src/router.tsx` (AdminHome), `web/src/components/admin/RefundModal.tsx`, `web/src/components/admin/PaymentDrawer.tsx`, `web/src/pages/admin/PaymentsPage.tsx`, `web/src/lib/admin/payments.ts`, locales
- Test: `web/src/lib/admin/__tests__/payments.test.ts`, `web/src/components/admin/__tests__/RefundModal.test.tsx`, `web/src/pages/admin/__tests__/PaymentsPage.test.tsx`, `web/src/components/__tests__/FinanceRouting.test.tsx`, `web/src/components/__tests__/NotificationsBell.test.tsx`

What changes:
1. `SectionSwitch` is shown when `kind.isAdmin || (kind.isFinance && worksCases(kind))` — a finance + expert user can switch to the Control Center (Payments).
2. `AdminHome`: admin → `categories`, finance → `payments`, otherwise `<Navigate to={homePath(kind)} />` (no "only finance" page for an expert).
3. `RefundModal`: `Textarea` gets `required` / `withAsterisk`; reason, `tried` and error reset when the modal closes (wrap `onClose`).
4. `PaymentDrawer`: blocked-refund text has an id and the button `aria-describedby` it; category cell `loc(row.categoryName, t('app.none'))`; accepts `error` + `onRetry` props and shows `ErrorState` instead of "not found" when the single-payment load failed.
5. `PaymentsPage`:
   - `update()` clears `open` unless the patch sets it (filters close a stale drawer).
   - The single-payment load returns `{ id, row }`; the drawer gets `row = openRow ?? (fetched.data?.id === query.open ? fetched.data.row : null)` and `loading = !row && fetched.data?.id !== query.open && !fetched.error` (no flash).
   - When the list is loaded, empty and `page > 1`, replace the URL with page 1.
6. New `web/src/lib/admin/query.ts` with `isIsoDate(v: string): boolean` and `clampPage(raw: string | null): number` (1…`MAX_PAGE = 100000`); `parsePaymentQuery` drops `from`/`to` that are not `YYYY-MM-DD` and uses `clampPage`.

- [ ] **Step 1: Write the failing tests**:
  - `payments.test.ts`: `csvField` cases for `+`, `-`, `@`, tab, CR prefixes (through `buildPaymentsCsv`); `parsePaymentQuery` drops `from=yesterday`, clamps `page=99999999`.
  - `RefundModal.test.tsx`: textarea is required; after typing, error, Cancel and reopening, the reason is empty and no error is shown.
  - `PaymentsPage.test.tsx`: changing a filter removes `open` from the URL; out-of-page `?open` shows loading then the payment (never "not found"); failed single load shows Retry; empty page 3 redirects to page 1; finance user sees no "Open case" link; export failure shows a notification.
  - `FinanceRouting.test.tsx`: finance + expert sees the section switch; expert opening `/admin` lands on `/queue`.
  - `NotificationsBell.test.tsx`: `refund_failed` without `payment_id` links to the case (fallback).
- [ ] **Step 2: Run** `npm run web:test` — new tests fail.
- [ ] **Step 3: Implement** 1–6.
- [ ] **Step 4: Run** `npm run web:test && npm --prefix web run build` — pass.
- [ ] **Step 5: Commit** `fix(web): Payments drawer without flashes or stale links, resettable refund modal and a way to Payments for finance experts`

### Task 5: Web — Audit Log

**Files:**
- Modify: `web/src/pages/admin/AuditPage.tsx`, `web/src/lib/admin/audit.ts`, locales
- Test: `web/src/lib/admin/__tests__/audit.test.ts`, `web/src/pages/admin/__tests__/AuditPage.test.tsx`, `web/src/pages/admin/__tests__/PaymentsPage.test.tsx` (History link)

What changes:
1. `auditChanges` ignores `updated_at` only when both snapshots exist (insert/delete rows show it).
2. Values render in a `Code block` with `maxHeight: 240`, `overflow: auto`, `whiteSpace: pre-wrap`, `wordBreak: break-word`; objects are `JSON.stringify(v, null, 2)`.
3. No changes → `admin.audit.noChanges` text instead of an empty table.
4. Own date labels `admin.audit.from` / `admin.audit.to`.
5. `parseAuditQuery` drops non-ISO `from`/`to`, clamps `page` (`isIsoDate` and `clampPage` from `lib/admin/query.ts`, Task 4).

- [ ] **Step 1: Write the failing tests**: `audit.test.ts` — insert row keeps `updated_at`, update row drops it; `formatValue` pretty-prints objects; bad dates dropped. `AuditPage.test.tsx` — row with a reason shows it when expanded; a row with equal snapshots shows "No field changes"; date labels come from `admin.audit`. `PaymentsPage.test.tsx` — History link visible for admin, hidden for finance.
- [ ] **Step 2: Run** `npm run web:test` — fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run web:test && npm --prefix web run build` — pass.
- [ ] **Step 5: Commit** `fix(web): Audit Log shows insert snapshots in full, bounded values and its own labels`

### Task 6: Mobile — refunds on the case screens

**Files:**
- Modify: `mobile/src/lib/cases.ts`, `mobile/src/app/application/[id]/status.tsx`, `mobile/src/app/staff/case/[id].tsx` (and its loader if it filters `status = 'paid'`), locales
- Test: `mobile/src/lib/__tests__/cases.test.ts`

What changes:
1. `buildTimeline` input gains `refundedAt: string | null`. Withdrawn uses `refundedAt ?? updatedAt` for both notes. Any other status with `refundedAt` → payment step `failed` with `case.note.refunded`.
2. Both screens pass `refundedAt: payment?.status === 'refunded' ? payment.refunded_at : null`; the staff loader selects `refunded_at` and includes refunded payments.
3. Staff `canAssign` also excludes `withdrawn`.

- [ ] **Step 1: Write the failing tests**: approved + `refundedAt` → payment step `failed` with the refunded note; withdrawn uses `refundedAt` date, not `updatedAt`.
- [ ] **Step 2: Run** `cd mobile && npm test -- cases` — fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cd mobile && npm test && npx tsc --noEmit` — pass.
- [ ] **Step 5: Commit** `fix(mobile): show refunds after a decision and use the refund date`

### Task 7: Demo data, docs and full verification

**Files:**
- Modify: `scripts/demo-staff.ts` (demo refund 900007 gets `refunded_by` = admin demo user), `docs/superpowers/notes/2026-10-13-payments-audit-handoff.md` (mark closed gaps, list what remains), README only if commands changed.

- [ ] **Step 1:** Set `refunded_by` on the demo refunded payment; run `npm run demo:staff` twice (idempotent).
- [ ] **Step 2:** Full checks: `npm run db:test`, `npm run db:lint`, `npm run fn:check`, `npm run fn:test`, `npm run web:test`, `npm --prefix web run build`, `cd mobile && npm test && npx tsc --noEmit`.
- [ ] **Step 3:** Short browser check (in-app browser, local stack): Payments deep link `?open=` for a payment on page 2, filter change closes the drawer, refund modal reset after cancel, Audit Log insert row and long value, finance + expert switch.
- [ ] **Step 4:** Update the handoff (closed items, remaining ones) and commit `docs: 2b-2b follow-ups closed`.
