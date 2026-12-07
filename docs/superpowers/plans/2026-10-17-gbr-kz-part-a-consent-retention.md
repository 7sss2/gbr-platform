# GBR — KZ data residency, Part A (consent, retention, e-mail) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record versioned consent to personal-data processing and enforce it in the database, hide the holder name publicly without registry consent, delete or anonymise data after its retention period, and cut personal data out of applicant e-mails.

**Architecture:** New tables `policy_versions` and `consents` with RPCs; a single helper `has_current_consent(uuid)` used by triggers on applicant-writable tables and inside `has_role()`/`is_staff()` for staff. The `public_records` view masks `holder_name`. Retention is one `pg_cron` job that calls a new Edge Function `retention` (Storage files must go through the Storage API), which removes files and then calls `retention_apply()`.

**Tech Stack:** Postgres + pgTAP, Supabase Edge Functions (Deno 2.9), Expo app (Jest), React portal (Vite, Vitest), i18n `en`/`ru`.

**Spec:** `docs/superpowers/specs/2026-10-17-gbr-kz-data-residency-design.md`, section 5 (decisions 9–11, 15).

## Global Constraints

- Error style: `raise exception '<CODE>' using errcode = 'P0001'`; new code `CONSENT_REQUIRED`. Edge Functions map it through `fromDbError` (403).
- Server sets every consent timestamp and IP (`now()`, `request_ip()`, or the IP the Edge Function already reads with `clientIp(req)`); clients never send them.
- Purposes: `pd_processing`, `public_registry`. "Current" = the `policy_versions` row with the latest `published_at`.
- Retention defaults in `settings` key `retention`: `{"rejected_months":12,"draft_months":6,"ip_months":12,"notifications_days":90}`.
- Payments, `audit_log` rows, `applications` rows and `records`/`certificates` are never deleted by retention.
- Every new user-facing string exists in `en.json` and `ru.json` of the app it belongs to.
- After every migration: `npm run db:types` and commit both generated `database.types.ts` files.
- Migrations named `20261017000N00_<name>.sql`; pgTAP files continue the numbering (`29_…`).
- Full gate before each commit that touches SQL: `npm run db:reset && npm run db:test`; touching functions: `npm run fn:check && npm run fn:test`.

## Review Focus

1. A sign-up or a `staff-invite` must still create the profile row: the gates block *writes by the user*, not the `handle_new_user()` trigger or service-role code. → test in Task 2.
2. A user who accepted an older policy version must be blocked again after a new version is published, and unblocked by accepting the new one. → test in Task 2.
3. Withdrawing `public_registry` after certification hides the name in `verify` immediately, and search by the name stops matching. → test in Task 3.
4. Retention must not touch an application whose appeal is open, nor approved/certified/revoked records, even when older than the period. → test in Task 5.
5. If Storage deletion fails, rows stay as they were and the next run retries (no evidence rows pointing at removed files, no files without rows that are then forgotten). → test in Task 5.

---

### Task 1: Consent log schema and RPCs

**Files:**
- Create: `supabase/migrations/20261017000100_consents.sql`
- Modify: `supabase/seed.sql` (one `policy_versions` row)
- Test: `supabase/tests/database/29_consents.test.sql`

**Interfaces:**
- Produces:
  - `create type public.consent_purpose as enum ('pd_processing', 'public_registry')`
  - table `policy_versions(version text pk, published_at timestamptz not null default now(), url text not null, sha256 text not null)`; readable by `anon, authenticated`; written only by super admin through `policy_version_publish(p_version text, p_url text, p_sha256 text)` (`require_super_admin()`, `log_action`).
  - table `consents(id uuid pk, subject_kind text check in ('user','witness'), user_id uuid null references auth.users, witness_id uuid null references witnesses, purpose consent_purpose, policy_version text references policy_versions, granted_at timestamptz not null, ip inet, user_agent text, withdrawn_at timestamptz)`; check exactly one of `user_id`/`witness_id`; RLS: a user selects own rows, staff with `super_admin` select all; no client write grants.
  - `current_policy_version() returns text` (stable).
  - `has_current_consent(p_uid uuid, p_purpose consent_purpose default 'pd_processing') returns boolean` — security definer; true if a row for the user, purpose, current version, not withdrawn exists.
  - `consent_give(p_purpose consent_purpose, p_version text) returns void` — `auth.uid()` required; `p_version` must equal `current_policy_version()` else `BAD_REQUEST`; idempotent for the same version; IP from `request_ip()`, user agent from the `user-agent` request header.
  - `consent_withdraw(p_purpose consent_purpose) returns void` — sets `withdrawn_at` on the user's active rows of that purpose.
  - `consent_status() returns jsonb` — `{"current_version": text, "pd_processing": bool, "public_registry": bool}` for `auth.uid()`.
- Seed: `('2026-10-17-draft', '2026-10-17', '<PORTAL>/privacy', 'draft')` — the placeholder version.

- [ ] **Step 1: Write `29_consents.test.sql`** with `pg_temp.login` helpers as in `07_witnesses.test.sql`. Assertions:
  - `consent_give('pd_processing', current_policy_version())` as user A → `has_current_consent(A)` true; row has `granted_at` within the last minute and `subject_kind = 'user'`.
  - `consent_give('pd_processing', 'old')` → throws `P0001` `BAD_REQUEST`.
  - calling `consent_give` twice for the same version leaves one active row.
  - insert of a second `policy_versions` row (as super admin through `policy_version_publish`) → `has_current_consent(A)` false; `consent_status()` shows the new `current_version` and `pd_processing = false`.
  - `consent_withdraw('pd_processing')` → `has_current_consent(A)` false.
  - as authenticated: direct `insert into public.consents` → `42501`; user B sees 0 rows of A.
  - anon: `consent_give` → not executable (`42501`).
- [ ] **Step 2: Run** `npm run db:reset && npm run db:test` → `29_consents` fails (functions missing).
- [ ] **Step 3: Write the migration and seed row** per Interfaces. Follow `applications_normalise_consent` / `request_ip()` patterns; `revoke … from public, anon`, `grant execute … to authenticated` for the three user RPCs.
- [ ] **Step 4: Run** `npm run db:reset && npm run db:test` → all pass. `npm run db:lint` clean. `npm run db:types`.
- [ ] **Step 5: Commit** `feat(db): consent log with policy versions`.

### Task 2: Consent gates (applicants and staff)

**Files:**
- Create: `supabase/migrations/20261017000200_consent_gates.sql`
- Modify: existing pgTAP files that write as `authenticated` or act as staff (found in Step 2) — add consent setup
- Test: `supabase/tests/database/30_consent_gates.test.sql`

**Interfaces:**
- Consumes: `has_current_consent(uuid, consent_purpose)` (Task 1).
- Produces:
  - `require_current_consent() returns trigger` — raises `CONSENT_REQUIRED` when `auth.role() = 'authenticated'` and not `has_current_consent(auth.uid())`; otherwise returns `new`. Service role, `postgres` and triggers running inside GoTrue are not affected.
  - Triggers `before insert or update` on `profiles` (only when `full_name`, `phone` or `country_code` changes: `when (… is distinct from …)`), and `before insert` on `organizations`, `applications`, `witnesses`, `evidence_files`, `evidence_comments`, `messages`, `appeals`, `committee_reviews`; `before update` on `applications`, `organizations`, `witnesses`.
  - `has_role()` and `is_staff()` redefined: existing body `and public.has_current_consent(auth.uid())`. Staff without current consent therefore lose staff access until they accept (portal shows the consent screen first, Task 7). *Plan's call: staff gating via the one choke point instead of every staff RPC.*
  - `handle_new_user()` redefined: no longer copies `full_name` from metadata (`locale` stays).
  - `pgtap` helper for tests, defined at the top of each touched test file: `pg_temp.consent(uid uuid)` inserting an active `pd_processing` row for the current version as `postgres`.

- [ ] **Step 1: Write `30_consent_gates.test.sql`.** Assertions:
  - `insert into auth.users … raw_user_meta_data '{"full_name":"X"}'` → profile row exists, `full_name` is null.
  - user without consent, as authenticated: `update profiles set full_name` → `CONSENT_REQUIRED`; `update profiles set locale` → lives; `insert applications` → `CONSENT_REQUIRED`; `insert organizations` → `CONSENT_REQUIRED`.
  - same user after `consent_give` → the three writes live.
  - new policy version published → `insert applications` → `CONSENT_REQUIRED` again; after `consent_give(<new>)` → lives.
  - staff user with `expert` role and `aal2`, without consent → `has_role('expert')` false and `is_staff()` false; with consent → true.
  - as service role: `insert applications` for a user without consent → lives.
- [ ] **Step 2: Run** `npm run db:reset && npm run db:test` → `30_…` fails; note which existing files also fail once the migration exists (expected after Step 3).
- [ ] **Step 3: Write the migration** per Interfaces.
- [ ] **Step 4: Run** `npm run db:test`; for every failing existing file add `pg_temp.consent(...)` for the users it logs in as, right after they are created. Do not change any existing assertion. Repeat until green.
- [ ] **Step 5: Run** `npm run fn:test` — Deno tests that create users through `helpers.ts` will fail; add a `giveConsent(userId)` helper in `supabase/functions/tests/helpers.ts` (service-role insert into `consents` for the current version) and call it wherever tests create applicants or staff. Green.
- [ ] **Step 6:** `npm run db:lint`, `npm run db:types`. **Commit** `feat(db): writes and staff roles require current consent`.

### Task 3: Public registry without consent shows "name hidden"

**Files:**
- Create: `supabase/migrations/20261017000300_registry_consent.sql`
- Modify: `mobile/src/app/r/*`, `mobile/src/app/record/*` and `mobile/src/lib/verify.ts` (whichever render `holder_name`), `mobile/src/locales/{en,ru}.json`
- Test: `supabase/tests/database/31_registry_consent.test.sql`, `supabase/functions/tests/verify.test.ts`, the mobile test next to the record screen

**Interfaces:**
- Consumes: `has_current_consent(uuid, 'public_registry')`.
- Produces: view `public.public_records` recreated (same columns, same options, same grants as `20261004000900_records.sql:257-271`) with `holder_name` = the record's `holder_name` when `has_current_consent(<application.applicant_id>, 'public_registry')`, else `null`. `search_public_records` keeps its body: the `ilike` on a null name matches nothing. *Note: `public_registry` is checked against the current policy version; a new version hides names until re-accepted — plan's call, consistent with "current" everywhere.* PDF certificates are not touched.
- i18n key `record.nameHidden`: en "Name hidden at the holder's request", ru "Имя скрыто по просьбе владельца".

- [ ] **Step 1: Tests.** pgTAP: certified record whose applicant has `public_registry` → view shows the name, `search_public_records('<part of name>')` finds it; after `consent_withdraw('public_registry')` as that applicant → name null, search by name returns 0 rows, search by `record_id` still returns the record. Deno `verify.test.ts`: record without consent → `holder_name: null`. Mobile: record screen with `holder_name: null` renders `record.nameHidden`.
- [ ] **Step 2: Run** → fail.
- [ ] **Step 3: Migration, mobile rendering, strings.**
- [ ] **Step 4: Run** `npm run db:test`, `npm run fn:test`, `npm --prefix mobile test` → pass. `npm run db:types`.
- [ ] **Step 5: Commit** `feat(records): hide holder name without registry consent`.

### Task 4: Witness consent

**Files:**
- Create: `supabase/migrations/20261017000400_witness_consent.sql`
- Modify: `supabase/functions/witness-confirm/handler.ts`, `mobile/src/app/witness/[token].tsx`, `mobile/src/locales/{en,ru}.json`
- Test: `supabase/functions/tests/witness.test.ts`, `supabase/tests/database/07_witnesses.test.sql`

**Interfaces:**
- Consumes: `current_policy_version()`.
- Produces: `confirm_witness(p_token_hash text, p_confirmed boolean, p_statement text, p_id_last4 text, p_ip inet, p_user_agent text, p_policy_version text)` — old signature dropped; raises `CONSENT_REQUIRED` if `p_policy_version` is null or not current; inserts a `consents` row (`subject_kind 'witness'`, `witness_id`, `pd_processing`) in the same transaction. The confirm request body gains `pd_consent_version: string`. `GET` response of `witness-confirm` gains `policy_version` and `policy_url` so the screen can show and send them.
- Mobile: a required checkbox above the submit button replacing the `witnessScreen.privacy` line; new keys `witnessScreen.consent` (text naming storage in Kazakhstan, the e-mail provider and a link to the policy) and `witnessScreen.consentRequired`.

- [ ] **Step 1: Tests.** Deno: POST without `pd_consent_version` → 403 `CONSENT_REQUIRED`, no statement row; with current version → 200 and one `consents` row with the request IP. pgTAP 07: existing `confirm_witness` calls updated to the new signature; one new assertion for the consent row.
- [ ] **Step 2: Run** → fail.
- [ ] **Step 3: Implement** migration, handler, screen, strings.
- [ ] **Step 4: Run** `npm run db:test`, `npm run fn:check`, `npm run fn:test`, `npm --prefix mobile test` → pass. `npm run db:types`.
- [ ] **Step 5: Commit** `feat(witness): statement requires consent`.

### Task 5: Retention

**Files:**
- Create: `supabase/migrations/20261017000500_retention.sql`, `supabase/functions/retention/index.ts`, `supabase/functions/retention/handler.ts`
- Modify: `supabase/config.toml` (`[functions.retention]`, `verify_jwt = false`, same as `notify`), `supabase/seed.sql` (settings row), `scripts/local-secrets.sh` and `scripts/staging-bootstrap.ts` (Vault secret `retention_url`)
- Test: `supabase/tests/database/32_retention.test.sql`, `supabase/functions/tests/retention.test.ts`

**Interfaces:**
- Produces:
  - `retention_settings() returns jsonb` — the `retention` settings value with the defaults from Global Constraints filled in for missing keys.
  - `retention_due_files() returns table(path text)` — Storage paths (bucket `evidence`) of evidence versions of (a) applications `rejected` or `withdrawn` whose last status change is older than `rejected_months` and that have no open appeal, (b) drafts not updated for `draft_months`. Service role only.
  - `retention_apply() returns jsonb` — service role only; in one transaction: deletes the (b) drafts (same rows as `account-delete` deletes); for (a) deletes `evidence_versions`/`evidence_files`/`evidence_comments`/`messages` of those applications and sets `witnesses.full_name = 'Removed'`, `email = 'removed-<id>@deleted.invalid'`, `phone = null`, `witness_statements.statement = null`, `witness_name = 'Removed'`, `witness_email` likewise, IP null; nulls `ip` in `audit_log`, `consents`, `witness_statements` older than `ip_months`; deletes `notifications` older than `notifications_days`; writes one `log_action('retention_run', …)` with counts; returns the counts as `{"drafts":n,"rejected":n,"ips":n,"notifications":n}`.
  - Immutability: `forbid_mutation()` gets a bypass when `current_setting('gbr.retention', true) = 'on'`; `retention_apply()` sets it with `set_config('gbr.retention','on', true)` (transaction-local). Applies to the row-level triggers on `audit_log`, `witness_statements` and evidence tables it touches; statement-level truncate triggers stay strict.
  - `retention_dispatch() returns void` — reads Vault `retention_url` and `service_role_key`, `net.http_post` like `notifications_dispatch`; no-op if a secret is missing.
  - `cron.schedule('retention', '30 2 * * *', $$select public.retention_dispatch()$$)`.
  - Edge Function `retention`: POST only, authorised exactly like `notify` (service-role bearer); calls `retention_due_files()`, removes the paths from bucket `evidence` in chunks of 100; if any removal fails → 500 `STORAGE_CLEANUP_FAILED` and **does not** call `retention_apply()`; otherwise calls `retention_apply()` and returns its counts.

- [ ] **Step 1: pgTAP `32_retention.test.sql`** (time travel by setting `updated_at`/`status_changed_at` in the past as `postgres`). Assertions:
  - rejected application 13 months old, no appeal → in `retention_due_files()`; after `retention_apply()`: its evidence rows gone, witness anonymised, statement null, application row and payment row still present, one `audit_log` row `retention_run`.
  - rejected 11 months old → untouched.
  - rejected 13 months old with an appeal in status `appeal` → untouched.
  - certified record's application 5 years old → untouched; a record with status `cancelled` → untouched.
  - draft untouched 7 months → deleted; 5 months → kept.
  - `audit_log.ip` 13 months old → null; 11 months → kept.
  - `settings.retention = {"rejected_months": 1}` → a 2-month rejected application is due (override works, other keys default).
  - as authenticated: `retention_apply()` → `42501`; `update audit_log` without the setting → `IMMUTABLE_ROW` still.
- [ ] **Step 2: Deno `retention.test.ts`** with the fakes from `fakes.ts`: storage remove failing → 500 and `retention_apply` not called; success → called once, counts returned; request without service bearer → 401.
- [ ] **Step 3: Run** both → fail.
- [ ] **Step 4: Implement** migration, function, config, seed, Vault secret in both scripts (`http://host.docker.internal:54321/functions/v1/retention` locally, `https://<ref>.supabase.co/functions/v1/retention` in the bootstrap).
- [ ] **Step 5: Run** `npm run db:reset && npm run db:test`, `npm run fn:check && npm run fn:test`, `npm run scripts:test` → pass. `npm run db:types`.
- [ ] **Step 6: Commit** `feat(retention): daily cleanup by application outcome`.

### Task 6: E-mail minimisation

**Files:**
- Modify: `supabase/functions/_shared/email-templates.ts`, callers that pass `record_title` (`notify` handler), `supabase/functions/payment-create-checkout/handler.ts` (only if it sends names/titles to Stripe)
- Test: `supabase/functions/tests/email.test.ts`, `supabase/functions/tests/payments.test.ts`

**Interfaces:** template keys keep their names; applicant templates (status, payment, message, evidence due, refund) lose `{record_title}` and keep `{application_number}` + app link. New copy, en / ru:
- status: "Your application {application_number} has a new status: {status_label}." / "У вашей заявки {application_number} новый статус: {status_label}."
- payment: "We received {amount} for your application {application_number}. Thank you." / "Мы получили оплату {amount} по заявке {application_number}. Спасибо."
- message: "GBR wrote to you about the application {application_number}. To read it, open the app." / "GBR написал вам по заявке {application_number}. Чтобы прочитать сообщение, откройте приложение."
- evidence due: "The expert is waiting for additional evidence for the application {application_number} by {due_date}. Add it in the app or write to GBR if you need more time." / "Эксперт ждёт дополнительные доказательства по заявке {application_number} до {due_date}. Добавьте их в приложении или напишите GBR, если нужно больше времени."
- refund: "We refunded {amount} for the application {application_number}. The application is withdrawn." / "Мы вернули {amount} за заявку {application_number}. Заявка отозвана."
Witness invite and staff templates unchanged. Subjects follow the same rule (no title).

- [ ] **Step 1: Tests.** For each applicant template and both languages: rendered subject and body contain the application number and do not contain a sample `record_title` value. Stripe: the checkout session params contain `customer_email` and no `name`/title in `metadata`, `description` or line-item names (line item may be a generic "GBR application fee").
- [ ] **Step 2: Run** `npm run fn:test` → fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run fn:check && npm run fn:test` → pass.
- [ ] **Step 5: Commit** `feat(email): no record titles in applicant e-mails`.

### Task 7: Consent screens, privacy page, sign-up without name

**Files:**
- Create: `web/src/pages/PrivacyPage.tsx`, `web/src/components/RequireConsent.tsx`, `mobile/src/app/consent.tsx`, `mobile/src/lib/consent.ts`, `web/src/lib/consent.ts`
- Modify: `web/src/router.tsx` (public `/privacy`; `RequireConsent` wraps `RequireStaff`), `mobile/src/components/AuthForm.tsx` (no name field, no `full_name` in metadata), `mobile/src/app/_layout.tsx` (redirect to `/consent` when signed in without current consent), the mobile submission step that accepts rules/declaration (add the optional registry checkbox), `mobile/src/app/profile.tsx` (switch to withdraw registry consent), locales of both apps
- Test: `web/src/components/__tests__/RequireConsent.test.tsx`, `mobile/src/lib/__tests__/consent.test.ts`, mobile tests for `AuthForm` and the submission step

**Interfaces:**
- Consumes: `consent_status()`, `consent_give()`, `consent_withdraw()`, `policy_versions` (Task 1).
- Produces:
  - `getConsentStatus(): Promise<{ currentVersion: string; pdProcessing: boolean; publicRegistry: boolean }>` and `giveConsent(purpose: 'pd_processing' | 'public_registry', version: string): Promise<void>`, `withdrawConsent(purpose): Promise<void>` in each app's `lib/consent.ts`.
  - Consent screen (both apps): policy link, text that data is stored in Kazakhstan and that payment (Stripe) and e-mail (Resend) providers abroad receive the e-mail address, one required checkbox, button "Accept". Shown when `pdProcessing` is false — first sign-in and after a new version.
  - `/privacy` (portal, public): shows the current version number and the placeholder text from locale key `privacy.placeholder` = "Privacy policy text pending legal review." / "Текст политики конфиденциальности готовится юристом." with a visible banner; the mobile consent screen links to `${PORTAL_URL}/privacy`.
  - Submission: optional checkbox `submit.publicRegistry` ("Show my name in the public registry" / "Показывать моё имя в публичном реестре"); when checked, `giveConsent('public_registry', currentVersion)` before the submit call.
  - Profile: after consent the existing profile screen is where the name is entered (the sign-up form no longer asks for it); a switch for `public_registry`.

- [ ] **Step 1: Tests.** Web: `RequireConsent` with `pdProcessing: false` renders the consent screen and not the children; clicking Accept calls `giveConsent('pd_processing', currentVersion)` and then renders children. Mobile: `AuthForm` sign-up calls `signUp` without `full_name` in `options.data`; layout redirects to `/consent` for a signed-in user with `pdProcessing: false`; submission step with the box checked calls `giveConsent('public_registry', …)`, unchecked does not; `consent.ts` maps the RPC result to the camelCase shape.
- [ ] **Step 2: Run** `npm --prefix web test`, `npm --prefix mobile test` → fail.
- [ ] **Step 3: Implement.** Map `CONSENT_REQUIRED` in both apps' `errors.ts` to a message that sends the user to the consent screen.
- [ ] **Step 4: Run** `npm --prefix web run typecheck && npm --prefix web test`, `cd mobile && npx tsc --noEmit -p . && npm test` → pass.
- [ ] **Step 5: Manual check** on the local stack (`npm run db:reset`, `npm run web:dev`, `npm run demo:start`): sign up in the app → consent screen → profile → submit with registry unchecked → after certification by demo staff, `verify` shows "name hidden". Sign in to the portal as a demo staff user → consent screen first.
- [ ] **Step 6: Commit** `feat(apps): consent screens, privacy page, sign-up without name`.

### Task 8: Docs and handoff

**Files:**
- Modify: `README.md` (one paragraph: consent, retention, where the policy text comes from), `docs/staging.md` (new Vault secret `retention_url`; publish a policy version after bootstrap)
- Create: `docs/superpowers/notes/2026-10-17-kz-part-a-handoff.md`

- [ ] **Step 1:** Write the docs and handoff: what was built, decisions made during the work, open items for the lawyer (spec §8), the placeholder policy that blocks launch.
- [ ] **Step 2:** Full gate: `npm run db:reset && npm run db:lint && npm run db:test && npm run fn:check && npm run fn:test && npm run scripts:test && npm --prefix web test && npm --prefix mobile test` → all green.
- [ ] **Step 3: Commit** `docs: KZ part A handoff`. Offer the user to copy updated `docs/staging.md` to `~/Desktop/VSC Settings/GBR/`.
