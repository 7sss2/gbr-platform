# GBR Simple Submission Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 13-step wizard and the expert/committee review with a six-field record request that admins triage through four statuses in the app and the portal, with e-mail and push notifications.

**Architecture:** One new table `record_requests` with all writes behind `security definer` SQL functions (submit, open, set status) that also write audit and `notifications` rows. The existing `notify` Edge Function gains push delivery (Expo push API) and a second entry point for the staff-inbox e-mail; a cron job retries undelivered work. The app's «Работа» tab and the portal home become request lists; all old-flow UI, functions and the non-admin roles are removed. Old-flow tables stay.

**Tech Stack:** Supabase (Postgres, RLS, pgTAP, pg_net, pg_cron, Deno Edge Functions), Expo 57 + expo-router + expo-notifications, React + Vite portal (Vitest), Resend.

**Spec:** `docs/superpowers/specs/2026-10-21-gbr-simple-submission-design.md`

## Global Constraints

- Base branch: `main` after the chosen IRWR import PR (#17 or #19) is merged; new migrations use the `20261021…` prefix so they sort after `20261020000100_legacy_records.sql`.
- Statuses, DB value → Russian / English label: `unseen` → «Не просмотрена» / "Not viewed yet"; `in_review` → «На рассмотрении» / "Under review"; `accepted` → «Принято — мы свяжемся с вами» / "Accepted — we will contact you"; `rejected` → «Отказано» / "Declined". Admin lists use the short «Принято» / "Accepted".
- No label or copy may suggest a request is an official or registered record.
- Fields, all required: first name, last name, age (integer 1–120), phone (7–20 chars of digits, spaces, `+ - ( )`, at least 7 digits), e-mail (valid address), description (20–2000 chars after trim). Names 1–100 chars after trim.
- Rate limit: 5 submissions per user per 24-hour window (fixed window of `hit_rate_limit`), key `record_request:<user_id>`, error code `RATE_LIMITED`.
- Admin = `super_admin` with `aal2` (`public.has_role('super_admin')`). No other staff role exists after Task 2.
- Staff inbox address: env `REQUESTS_INBOX_EMAIL` on the `notify` function; empty → inbox e-mail is skipped and logged, never an error.
- Copy is Russian + English (`mobile/src/locales/{ru,en}.json`, `web/src/locales/*`); e-mails in the recipient's `profiles.locale`; the inbox e-mail in Russian.
- Brand: light theme, navy `#233C59`, Montserrat — use existing `theme.ts` tokens and `components/ui.tsx` only.
- Keep working: registry, Verify, `record-manage`, `certificate-url`, `verify`, IRWR import, accounts, consents, retention, account deletion.
- Run `npm run db:types` after every migration and commit `shared/database.types.ts` + its copy.

## Review Focus

1. Admin opens a request in the app and the portal at the same moment → exactly one `unseen → in_review` change, one applicant notification (Task 1 test `open twice notifies once`).
2. Mail provider down or `REQUESTS_INBOX_EMAIL` empty → request is still saved, the inbox e-mail is retried by cron and the failure is logged (Task 3/4 tests).
3. Device push token rejected by Expo (`DeviceNotRegistered`) → token row deleted, other devices still get the push (Task 4 test).
4. Signed-out person taps «Подать рекорд» → after sign-in/sign-up returns to the form, not to home (Task 8 test).
5. Applicant deletes the account with open requests → contacts cleared, admins still see description and status (Task 5 test).

---

## Phase 1 — Database and functions

### Task 1: `record_requests` table and its SQL functions

**Files:**
- Create: `supabase/migrations/20261021000100_record_requests.sql`
- Test: `supabase/tests/database/35_record_requests.test.sql`
- Modify: `shared/database.types.ts`, `supabase/functions/_shared/database.types.ts` (generated)

**Interfaces:**
- Produces:
  - enum `public.request_status` (`unseen`, `in_review`, `accepted`, `rejected`)
  - table `public.record_requests (id uuid pk, applicant_id uuid not null references auth.users, first_name, last_name text, age int, phone, email, description text, status request_status default 'unseen', staff_note text null, inbox_emailed_at timestamptz null, created_at, updated_at, anonymised_at timestamptz null)` with the field checks from Global Constraints
  - `public.submit_record_request(p_first_name text, p_last_name text, p_age int, p_phone text, p_email text, p_description text) returns public.record_requests`
  - `public.open_record_request(p_id uuid) returns public.record_requests` — admin only; `unseen → in_review` once, otherwise returns the row unchanged
  - `public.set_record_request_status(p_id uuid, p_status public.request_status, p_note text default null) returns public.record_requests` — admin only, any status to any other, `p_status = 'unseen'` rejected
  - notification types written: `request_received` (to applicant, on submit), `request_new` (to every admin, payload `{request_id}`), `request_status_changed` (to applicant, payload `{request_id, from, to}`)

- [ ] **Step 1: Write the failing pgTAP test** `35_record_requests.test.sql` covering, at minimum:
  - applicant inserts/updates the table directly → `42501` (no direct writes; select own rows only)
  - `submit_record_request` happy path returns `status = 'unseen'`, trims text, writes one `request_received` notification for the applicant and one `request_new` per `super_admin`
  - validation: age 0 and 121, description of 19 chars, phone `abc`, e-mail `x@` → each raises `22023` with message `INVALID_<FIELD>`
  - sixth submit within 24 h → raises `P0001` `RATE_LIMITED`
  - another applicant cannot select the row; admin at `aal2` selects all; admin at `aal1` selects none
  - `open twice notifies once`: two `open_record_request` calls → status `in_review`, exactly one `request_status_changed` notification
  - `set_record_request_status` by non-admin → `42501`; to `unseen` → `22023`; `accepted` writes one `request_status_changed` and an `audit_log` row; same status again writes nothing
- [ ] **Step 2:** `npm run db:reset && npm run db:test` → FAIL (`35_record_requests` errors: relation does not exist)
- [ ] **Step 3: Write the migration.** RLS on, `select` policy `applicant_id = auth.uid() or public.has_role('super_admin')`; revoke insert/update/delete from `authenticated`; `audit_row()` trigger after insert/update; `set_updated_at` trigger; functions `security definer set search_path = ''`, `grant execute … to authenticated`. Rate limit via `public.hit_rate_limit('record_request:' || auth.uid(), 5, 86400)`. Status-change notification inserted from an `after update of status` trigger (same shape as `applications_status_effects`), so open and set share it.
- [ ] **Step 4:** `npm run db:reset && npm run db:test && npm run db:lint` → all PASS; `npm run db:types`
- [ ] **Step 5: Commit** `feat(db): record requests with submit, open and status functions`

### Task 2: One staff role

**Files:**
- Create: `supabase/migrations/20261021000200_admin_only_staff.sql`
- Test: `supabase/tests/database/36_admin_only_staff.test.sql`
- Modify: `supabase/functions/staff-invite/handler.ts`, `supabase/functions/tests/staff-invite.test.ts`, `web/src/components/admin/{InviteModal,StaffDrawer}.tsx` + `web/src/lib/admin/staff.ts` (only the admin role offered; tests beside them), `shared/staff/roles.ts` + `shared/staff/permissions.ts` (+ their tests), `supabase/functions/_shared/email-templates.ts` (`roleLabels`)

**Interfaces:**
- Produces: `staff_roles` holds only `super_admin`; `shared/staff/roles.ts` exports `StaffKind = { isAdmin: true }` and `staffKind(roles): StaffKind | null` (null unless `super_admin`).

Enum values are not dropped: Postgres cannot remove enum labels without rebuilding every policy on the old-flow tables we keep. The migration deletes non-admin rows and adds `check (role = 'super_admin')`; code stops naming the other roles. (Deviation from spec §9 "from the role type" — recorded in the PR description.)

- [ ] **Step 1: Failing tests**: pgTAP — inserting `expert` into `staff_roles` → `23514`; after migration `select count(*) from staff_roles where role <> 'super_admin'` = 0. Deno — `staff-invite` with `roles: ["expert"]` → 400 `INVALID_ROLE`; with `["super_admin"]` → 200.
- [ ] **Step 2:** `npm run db:reset && npm run db:test` and `npm run fn:test -- --filter staff-invite` → FAIL
- [ ] **Step 3:** Migration + handler + shared role helpers; remove expert/committee/country_officer/finance branches and their tests from `shared/staff/*`.
- [ ] **Step 4:** `npm run db:test && npm run fn:test && npm run fn:check` → PASS
- [ ] **Step 5: Commit** `refactor: admin is the only staff role`

### Task 3: Staff-inbox e-mail and request e-mails in `notify`

**Files:**
- Create: `supabase/migrations/20261021000300_request_dispatch.sql`
- Modify: `supabase/functions/notify/handler.ts`, `supabase/functions/notify/index.ts`, `supabase/functions/_shared/email-templates.ts`, `supabase/functions/.env.example`
- Test: `supabase/functions/tests/notify.test.ts`, `supabase/functions/tests/email.test.ts`, `supabase/tests/database/37_request_dispatch.test.sql`

**Interfaces:**
- Consumes: Task 1 table and notification types.
- Produces:
  - `NotifyDeps.inboxEmail?: string` (from `REQUESTS_INBOX_EMAIL`)
  - `notify` accepts body `{ notification_id }` (unchanged) **or** `{ request_id }` (inbox e-mail); same bearer check
  - `EmailType` gains `request_received`, `request_status_changed`, `request_inbox`
  - DB trigger `record_requests_dispatch` after insert posts `{request_id}` to vault `notify_url` (same pattern and error swallowing as `notifications_dispatch`)
  - column `notifications.delivered_at timestamptz` set by `notify` when it finishes a notification (sent or skipped as not-emailed)

- [ ] **Step 1: Failing tests** (fake mailer from `tests/fakes.ts`):
  - `{request_id}` sends one mail to `inboxEmail`, subject contains first + last name, body contains all six fields and `${portalUrl}/requests/<id>`; sets `inbox_emailed_at`; second call → `{sent:false, reason:"ALREADY_EMAILED"}`
  - `inboxEmail` empty → `{sent:false, reason:"NO_INBOX"}`, `inbox_emailed_at` stays null, `console.warn` called
  - mailer throws → 502 `MAIL_FAILED`, `inbox_emailed_at` back to null
  - `request_received` and `request_status_changed` (to `accepted`) e-mail the applicant in `ru` and `en`; `request_new` is not e-mailed (`NOT_EMAILED_TYPE`) but `delivered_at` is set
  - `email.test.ts`: the three new templates render in `ru`/`en`; `request_status_changed` for `accepted` contains «мы свяжемся с вами» and does not contain «зарегистрирован»
  - pgTAP: inserting a request with vault secrets absent does not fail
- [ ] **Step 2:** `npm run fn:test -- --filter notify` → FAIL
- [ ] **Step 3:** Implement. Inbox claim mirrors the notification claim (`update … set inbox_emailed_at = now() where id = $1 and inbox_emailed_at is null`), release on mail failure. Status label for e-mails comes from one map in `email-templates.ts`, values from Global Constraints.
- [ ] **Step 4:** `npm run db:reset && npm run db:test && npm run fn:test && npm run fn:check` → PASS
- [ ] **Step 5: Commit** `feat(notify): request e-mails and the staff inbox e-mail`

### Task 4: Push notifications and delivery retry

**Files:**
- Create: `supabase/migrations/20261021000400_push_and_retry.sql`, `supabase/functions/_shared/push.ts`
- Modify: `supabase/functions/notify/handler.ts`, `supabase/functions/notify/index.ts`
- Test: `supabase/functions/tests/push.test.ts`, `supabase/functions/tests/notify.test.ts`, `supabase/tests/database/38_push_and_retry.test.sql`

**Interfaces:**
- Produces:
  - table `public.push_tokens (token text pk, user_id uuid not null references auth.users on delete cascade, platform text check in ('ios','android'), updated_at)`; RLS: user selects/deletes own rows
  - `public.register_push_token(p_token text, p_platform text) returns void` — upsert, moves a token to the caller if another user had it
  - column `notifications.pushed_at timestamptz`
  - `interface Pusher { send(messages: PushMessage[]): Promise<PushTicket[]> }`, `PushMessage = { to: string; title: string; body: string; data: { request_id: string } }`, `expoPusher(fetchFn?)` posting to `https://exp.host/--/api/v2/push/send`
  - `NotifyDeps.pusher: Pusher`
  - pushed types: `request_new`, `request_status_changed`; push text from the same template map, recipient locale
  - `public.redispatch_undelivered()` scheduled `*/10 * * * *` as cron job `redispatch`: re-posts notifications with `delivered_at is null` and requests with `inbox_emailed_at is null`, created between 24 h and 5 min ago
- [ ] **Step 1: Failing tests:**
  - `request_new` for an admin with two tokens → one `send` with two messages; `pushed_at` set; second delivery sends nothing
  - ticket `{status:"error", details:{error:"DeviceNotRegistered"}}` for one token → that row deleted, the other kept
  - user with no tokens → no `send`, `delivered_at` still set
  - pusher throws → e-mail part still runs, `pushed_at` stays null, function returns 502 `PUSH_FAILED` so the retry picks it up
  - pgTAP: `register_push_token` by user B for A's token moves it; `redispatch_undelivered()` posts for a 10-minute-old undelivered row and not for a 1-minute-old or 2-day-old one (assert via a stubbed `net.http_post` count, as `19_staff_notifications` does)
- [ ] **Step 2:** run → FAIL
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run db:reset && npm run db:test && npm run fn:test && npm run fn:check` → PASS
- [ ] **Step 5: Commit** `feat(notify): Expo push for requests and a retry job`

### Task 5: Retention and account deletion for requests

**Files:**
- Create: `supabase/migrations/20261021000500_request_retention.sql`
- Modify: `supabase/functions/account-delete/handler.ts`, `web/src/pages/PrivacyPage.tsx` (and its locale strings)
- Test: `supabase/tests/database/32_retention.test.sql` (extend), `supabase/functions/tests/account-delete.test.ts`, `web/src/pages/__tests__/PrivacyPage.test.tsx`

**Interfaces:**
- Produces: `retention_apply` also deletes `record_requests` with `status = 'rejected' and updated_at < now() - rejected_months`; its result JSON gains `requests` (count). `public.anonymise_record_requests(p_user uuid) returns int` (service role only): clears names to `''`, age to null, phone and e-mail to `''`, sets `anonymised_at`. Column checks must allow the anonymised state (`anonymised_at is not null` branch).
- [ ] **Step 1: Failing tests:** rejected request 13 months old is deleted, 11 months kept, `accepted` 5 years old kept; `account-delete` → the user's requests have empty contacts, description and status unchanged, response gains `anonymised_requests: n`; Privacy page mentions requests and the anonymisation in both languages.
- [ ] **Step 2:** run → FAIL
- [ ] **Step 3:** Implement; call the anonymiser from `account-delete` before the profile is anonymised.
- [ ] **Step 4:** `npm run db:test && npm run fn:test && npm run web:test` → PASS
- [ ] **Step 5: Commit** `feat: retention and account deletion cover record requests`

## Phase 2 — Mobile app

### Task 6: Request client library

**Files:**
- Create: `shared/requests.ts`, `shared/__tests__/requests.test.ts`, `mobile/src/lib/requests.ts`, `mobile/src/lib/__tests__/requests.test.ts`

**Interfaces:**
- Produces (`shared/requests.ts`, used by app and portal):
  - `type RequestStatus = 'unseen' | 'in_review' | 'accepted' | 'rejected'`
  - `interface RequestForm { firstName: string; lastName: string; age: string; phone: string; email: string; description: string }`
  - `validateRequest(f: RequestForm): Partial<Record<keyof RequestForm, 'required' | 'invalid' | 'tooShort' | 'tooLong'>>` — same limits as Global Constraints
  - `splitFullName(full: string | null): { firstName: string; lastName: string }` — first word / rest
  - `REQUEST_STATUSES: readonly RequestStatus[]` (display order: unseen, in_review, accepted, rejected)
- Produces (`mobile/src/lib/requests.ts`): `submitRequest(f: RequestForm): Promise<{ id: string }>`, `listMyRequests(): Promise<MyRequest[]>`, `listAllRequests(status?: RequestStatus): Promise<AdminRequest[]>`, `openRequest(id): Promise<AdminRequest>`, `setRequestStatus(id, status, note?): Promise<AdminRequest>`; RPC error `RATE_LIMITED` / `INVALID_*` mapped through `lib/errors.ts` to translated messages.
- [ ] **Step 1: Failing tests** — `validateRequest` boundaries (age `"0"`, `"1"`, `"120"`, `"121"`, `"12a"`; description 19/20/2000/2001 chars after trim; phone `"+7 (701) 123-45-67"` ok, `"12-34"` invalid); `splitFullName("Акижан Серикович Ахметов")` → `{firstName:"Акижан", lastName:"Серикович Ахметов"}`, `null` → empties; `submitRequest` calls `rpc('submit_record_request', {p_first_name…})` with trimmed values and age as number (mocked supabase as in `lib/__tests__/records.test.ts`).
- [ ] **Step 2:** `npm --prefix mobile test -- requests` and `deno test shared/__tests__/requests.test.ts` (or the runner `shared/__tests__` already uses) → FAIL
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** tests → PASS
- [ ] **Step 5: Commit** `feat(mobile): record request client`

### Task 7: «Подать рекорд» form and «Мои заявки»

**Files:**
- Create: `mobile/src/app/request/new.tsx`, `mobile/src/app/request/sent.tsx`, `mobile/src/components/RequestStatusBadge.tsx`, `mobile/src/app/__tests__/requestNew.test.tsx`
- Modify: `mobile/src/app/(tabs)/index.tsx` (CTA → `/request/new`), `mobile/src/app/(tabs)/cabinet.tsx` (replace the applications list and draft button with «Мои заявки» + «Подать рекорд»), `mobile/src/app/auth/sign-in.tsx`, `mobile/src/app/auth/sign-up.tsx` (honour `returnTo` param), `mobile/src/app/notifications.tsx` (render `request_received`, `request_new`, `request_status_changed`; tap opens the request), `mobile/src/locales/{ru,en}.json`

**Interfaces:**
- Consumes: Task 6.
- Produces: route `/request/new`; signed-out visit redirects to `/auth/sign-in?returnTo=/request/new`; `returnTo` accepted only if it starts with `/` and not `//`.
- [ ] **Step 1: Failing tests** (`@testing-library/react-native`, mocked lib):
  - form prefills first/last name from `profiles.full_name` via `splitFullName`, phone from `profiles.phone`, e-mail from session
  - pressing «Отправить» with an empty description shows the field error and does not call `submitRequest`
  - success navigates (replace) to `/request/sent`; `RATE_LIMITED` shows «Слишком много заявок за сутки. Попробуйте завтра.»
  - signed-out render redirects to sign-in with `returnTo=/request/new`; sign-in with `returnTo=//evil.com` goes home
  - cabinet lists requests newest first with `RequestStatusBadge` labels from Global Constraints
- [ ] **Step 2:** `npm --prefix mobile test` → FAIL
- [ ] **Step 3:** Implement with `components/ui.tsx` inputs; description field multi-line with a live counter `n / 2000`; sent screen copy: «Заявка отправлена» / «Мы свяжемся с вами по почте или телефону.»
- [ ] **Step 4:** `npm --prefix mobile test && (cd mobile && npx tsc --noEmit -p .)` → PASS
- [ ] **Step 5: Commit** `feat(mobile): submit a record request and see my requests`

### Task 8: Admin «Работа» tab

**Files:**
- Create: `mobile/src/components/staff/RequestList.tsx`, `mobile/src/app/staff/request/[id].tsx`, tests beside them
- Modify: `mobile/src/app/(tabs)/work.tsx`, `mobile/src/lib/staff/roles.ts` (admin only), `mobile/src/locales/{ru,en}.json`

**Interfaces:**
- Consumes: Task 6 admin functions, existing `MfaGate`.
- [ ] **Step 1: Failing tests:**
  - list shows `unseen` first, then newest first; status filter chips; tab badge shows the `unseen` count
  - opening a card calls `openRequest(id)` once on mount, shows the six fields, `tel:` and `mailto:` links, staff note
  - status buttons call `setRequestStatus` and update the badge; current status button is disabled
  - non-admin (or no session) never sees the tab (`href: null`)
- [ ] **Step 2:** run → FAIL
- [ ] **Step 3:** Implement inside `MfaGate`.
- [ ] **Step 4:** mobile tests + typecheck → PASS
- [ ] **Step 5: Commit** `feat(mobile): admin request list and card`

### Task 9: Push registration in the app

**Files:**
- Create: `mobile/src/lib/push.ts`, `mobile/src/lib/__tests__/push.test.ts`
- Modify: `mobile/app.json` (`expo-notifications` plugin, `extra.eas.projectId`), `mobile/package.json` (`expo-notifications` via `npx expo install`), `mobile/src/app/_layout.tsx`

**Interfaces:**
- Produces: `registerForPush(): Promise<'registered' | 'denied' | 'unsupported'>` — asks permission once after sign-in, gets the Expo token with `projectId` from config, calls `rpc('register_push_token')`; `useNotificationTaps()` routes a tapped push with `data.request_id` to `/staff/request/<id>` for admins, `/cabinet` otherwise.
- Blocked on the owner: an Expo account and `npx eas init` to obtain `projectId`. Until then `registerForPush` returns `'unsupported'` when `projectId` is missing — a test pins this.
- [ ] **Step 1: Failing tests:** permission denied → `'denied'`, no RPC; simulator (`Device.isDevice === false`) → `'unsupported'`; missing projectId → `'unsupported'`; granted → RPC with token and platform; tap routing for admin and applicant.
- [ ] **Step 2:** run → FAIL
- [ ] **Step 3:** Implement; call on sign-in and on app start with a session.
- [ ] **Step 4:** mobile tests + typecheck → PASS
- [ ] **Step 5: Commit** `feat(mobile): push notifications for requests`

## Phase 3 — Portal

### Task 10: Requests pages in the portal

**Files:**
- Create: `web/src/pages/RequestsPage.tsx`, `web/src/pages/RequestPage.tsx`, `web/src/lib/requests.ts`, `web/src/components/RequestStatusBadge.tsx`, tests in matching `__tests__`
- Modify: `web/src/router.tsx` (`/requests`, `/requests/:id` under `RequireStaff`; index redirects to `/requests`), `web/src/components/HomeRedirect.tsx`, `web/src/components/AppLayout.tsx` (nav), `web/src/components/NotificationsBell.tsx` (`request_new` links to `/requests/<id>`), `web/src/locales/*`

**Interfaces:**
- Consumes: `shared/requests.ts`, Task 1 RPCs (same names as Task 6).
- [ ] **Step 1: Failing tests:** list order and filters as in Task 8; page calls `open_record_request` once; status change and note save; a non-admin hitting `/requests` gets `NoAccessPage`; the link format `/requests/<id>` matches the one in the inbox e-mail (Task 3).
- [ ] **Step 2:** `npm run web:test` → FAIL
- [ ] **Step 3:** Implement with the existing table/badge styles.
- [ ] **Step 4:** `npm run web:test && npm --prefix web run typecheck && npm run web:build` → PASS
- [ ] **Step 5: Commit** `feat(web): request list and request page`

## Phase 4 — Removing the old flow

### Task 11: Remove the wizard and old staff screens from the app

**Files:** delete `mobile/src/app/application/`, `mobile/src/app/a/`, `mobile/src/app/witness/`, `mobile/src/app/staff/case/`, `mobile/src/app/staff/evidence/`, `mobile/src/components/wizard/`, `mobile/src/components/EvidenceUploader.tsx`, old `mobile/src/components/staff/*` (keep `MfaGate.tsx` and Task 8 files), `mobile/src/lib/{applications,precheck,evidence,witnesses,payments,messages,draftSaver,assessment,cases}.ts`, `mobile/src/lib/upload/`, `mobile/src/lib/staff/{actions,case,evidence,experts,permissions,queue}.ts`, and every test of those; modify `mobile/src/lib/account.ts` (drop draft deletion), `mobile/app.json` (drop `expo-image-picker` plugin; keep `expo-camera` for QR), `mobile/package.json` (drop now-unused deps), locales (drop unused keys), `mobile/src/lib/links.ts` (drop `/a/` and `/witness/` deep links).

- [ ] **Step 1:** Delete; then `grep -rnE "application/\[id\]|wizard|witness|evidence|precheck|payment" mobile/src` → only hits that are about records/certificates.
- [ ] **Step 2:** Add a test `mobile/src/lib/__tests__/links.test.ts` case: `gbr://a/<id>` and `gbr://witness/<token>` resolve to home.
- [ ] **Step 3:** `npm --prefix mobile test && (cd mobile && npx tsc --noEmit -p .)` → PASS; `npx expo export --platform ios` succeeds (no dangling routes).
- [ ] **Step 4: Commit** `refactor(mobile): remove the submission wizard and review screens`

### Task 12: Remove the old review and payments from the portal

**Files:** delete `web/src/pages/{QueuePage,CasePage,EvidencePage}.tsx`, `web/src/pages/admin/PaymentsPage.tsx`, `web/src/components/{QueueFiltersBar,QueueTable,RequireCaseWork}.tsx`, `web/src/components/{case,evidence,actions}/`, `web/src/components/admin/{PaymentDrawer,PaymentStatusBadge,RefundModal,RequireFinance}.tsx`, `web/src/lib/{actions,case,evidence,experts,messages,queue,timeline}.ts`, `web/src/lib/admin/{payments,money}.ts`, their tests; modify `router.tsx`, `AdminLayout.tsx`/`AdminHome.tsx` (drop Payments link), `components/__tests__/FinanceRouting.test.tsx` (delete).

- [ ] **Step 1:** Delete and fix imports.
- [ ] **Step 2:** Router test: `/queue`, `/case/x`, `/admin/payments` redirect to `/requests`.
- [ ] **Step 3:** `npm run web:test && npm --prefix web run typecheck && npm run web:build` → PASS
- [ ] **Step 4: Commit** `refactor(web): remove case review and payments pages`

### Task 13: Remove old-flow Edge Functions

**Files:** delete `supabase/functions/{precheck,evidence-finalize,witness-invite,witness-confirm,payment-create-checkout,payment-refund,stripe-webhook,decide}/`, `supabase/functions/_shared/{precheck,stripe}.ts` if nothing else imports them, tests `precheck*.test.ts`, `evidence.test.ts`, `witness.test.ts`, `payment*.test.ts`, `stripe-unit.test.ts`, `decide.test.ts`; modify `README.md` (functions table), `supabase/functions/.env.example` (drop Stripe keys, add `REQUESTS_INBOX_EMAIL=`), `scripts/staging-smoke.ts` and `scripts/staging-bootstrap.ts` if they call removed functions, `docs/staging.md` (drop Stripe secrets, add `REQUESTS_INBOX_EMAIL`, `RESEND_API_KEY`, `EMAIL_FROM` as required).

Keep `certificate-issue.ts` and whatever `record-manage` imports. Removed functions also stay deployed on staging until deleted there: add `supabase functions delete <name> --project-ref …` lines to `docs/staging.md` and run them once after merge.

- [ ] **Step 1:** Delete; `npm run fn:check` shows every dangling import; fix.
- [ ] **Step 2:** `npm run fn:test && npm run scripts:test` → PASS
- [ ] **Step 3: Commit** `refactor(functions): remove submission, witness, payment and decide functions`

## Phase 5 — Verification

### Task 14: End-to-end check on staging

Prerequisites (owner): Resend domain and API key set as `RESEND_API_KEY` / `EMAIL_FROM` on staging; `REQUESTS_INBOX_EMAIL` set (placeholder until the real address arrives); Supabase Auth SMTP pointed at Resend so sign-up confirmations arrive; `eas init` done and a development build installed on a phone.

- [ ] **Step 1:** PR green, merged, CI deploys staging.
- [ ] **Step 2:** On the phone: sign up a new user → confirmation e-mail arrives → «Подать рекорд» → send → applicant gets «Заявка получена», the inbox gets the full request, the admin phone gets a push.
- [ ] **Step 3:** In the portal: the request shows «Не просмотрена»; open it → status «На рассмотрении», the applicant gets e-mail + push; set «Принято» and «Отказано» → same.
- [ ] **Step 4:** Send 6 requests within the window → the sixth is refused with the rate-limit message.
- [ ] **Step 5:** Record the results (screenshots, e-mail subjects) in the PR description.
