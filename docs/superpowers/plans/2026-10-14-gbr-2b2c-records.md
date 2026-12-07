# GBR 2b-2c Records and certificates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The super admin can list and open records in the Control Center, correct a record's public data with a new signed certificate, and cancel a record; the public check and the app show revoked certificates and cancellations.

**Architecture:** One migration adds certificate revocation columns, the write RPCs `record_update` / `record_cancel` (service role, actor passed in), the read RPCs `records_list` / `record_detail`, and a recreated `search_public_records`. A new Edge Function `record-manage` (super admin + MFA) calls the write RPCs and signs PDFs through code moved out of `decide` into `_shared/certificate-issue.ts`. The web gets `/admin/records` in the Payments pattern; the app gets the revoked/cancelled display.

**Tech Stack:** Supabase Postgres (pgTAP), Deno Edge Functions, Vite + React + Mantine (Vitest), Expo / React Native (Jest).

**Spec:** `docs/superpowers/specs/2026-10-14-gbr-records-certificates-design.md`

## Global Constraints

- Branch `feat/2b2c-records` (from `main` after PR #6).
- New migration `supabase/migrations/20261014000200_cc_records.sql`; never edit applied migrations.
- Only `super_admin` with MFA (aal2) manages records; write RPCs are `service_role` only and take `p_actor`.
- Reason: 5–500 characters after trim, counted as characters (Postgres `char_length`, JS `[...s].length`).
- Field limits: `holder_name` 1–200; title `en`/`ru` ≤ 200 each, at least one non-empty; `location`, `result` ≤ 200 or null; summary `en`/`ru` ≤ 2000; `record_date` ISO, not in the future, not null.
- Record ID never changes; category and country are not editable.
- `revoke_reason` values: `reissued`, `cancelled`.
- Error codes: `FORBIDDEN` 403, `BAD_REQUEST` 400, `RECORD_NOT_FOUND` 404, `RECORD_CANCELLED` 409, `NO_CHANGES` 409, `CERTIFICATE_NOT_FOUND` 404, `PDF_FAILED` 502, `RATE_LIMITED` 429.
- Rate limit `record-manage:<user>` 30/hour, before validation.
- Texts in EN and RU (web `web/src/locales/*.json`, mobile `mobile/src/locales/*.json`, e-mails `email-templates.ts`).
- After DB changes: `npm run db:reset`, `npm run db:types`, `npm run db:lint`. `npm run db:test` only right after `db:reset` (05/06 number tests).
- Checks: `npm run db:test`, `npm run fn:check`, `npm run fn:test`, `npm run web:test`, `npm run web:build`, `npm --prefix mobile test`, `cd mobile && npx tsc --noEmit`.
- Conventional commits, one or more per task.

## Review Focus

1. Two staff members correct the same record at the same time: exactly one current certificate, a straight `replaced_by` chain, no lost update (row lock in `record_update`).
2. A correction succeeds in the database but the PDF fails: the portal must show "Generate PDF", the download must not hand out a missing file, and `regenerate` must fix it without a third certificate.
3. A search in the public check with an old certificate number of a cancelled record: the record shows as cancelled, not as valid.
4. A title edit that clears one language: the empty language is dropped, the other stays; clearing both is `BAD_REQUEST`.
5. A hand-edited `/admin/records?open=<random uuid>` or `?status=bogus&page=99999999`: loading then "not found", no error screen, no stuck empty page.

---

### Task 1: Database — write path

**Files:**
- Create: `supabase/migrations/20261014000200_cc_records.sql` (first half)
- Create: `supabase/tests/database/27_cc_records_write.test.sql`

**Interfaces:**
- Produces: `certificates.revoke_reason text`, `certificates.revoked_by uuid`, `certificates.replaced_by uuid`; `public.record_update(p_record uuid, p_changes jsonb, p_reason text, p_actor uuid) returns table (record_pk uuid, record_id text, certificate_id uuid, certificate_number text, previous_certificate_number text)`; `public.record_cancel(p_record uuid, p_reason text, p_actor uuid) returns public.records`; notification types `record_updated` `{application_id, record_id, certificate_number, previous_certificate_number}`, `record_cancelled` `{application_id, record_id, reason}`.

Contents:
1. Columns: `revoke_reason text check (revoke_reason in ('reissued','cancelled'))`, `revoked_by uuid references auth.users (id) on delete set null`, `replaced_by uuid references public.certificates (id)`; backfill `revoke_reason = 'reissued'` where `revoked_at is not null`; constraint `certificates_revoke_reason_required check (revoked_at is null or revoke_reason is not null)`.
2. `records_guard` replaced: `changed_by` = `coalesce(auth.uid(), nullif(current_setting('gbr.actor', true), '')::uuid)`; everything else as in `20261004000900`.
3. `private helper public.record_reason(p text) returns text`: trims, raises `BAD_REQUEST` unless 5–500 characters (revoked from clients).
4. `record_update`:
   - lock the record (`for update`), `RECORD_NOT_FOUND` (P0002), `RECORD_CANCELLED`;
   - reason via `record_reason`; `set_config('gbr.actor', p_actor::text, true)`;
   - unknown keys in `p_changes` (allowed: `holder_name`, `public_title`, `record_date`, `location`, `result`, `public_summary`) → `BAD_REQUEST`;
   - normalise each present key (titles/summary: keep only non-empty `en`/`ru` strings, trimmed; text: trimmed, empty → null for `location`/`result`); validate limits; `record_date` through `iso_date`, `> current_date` → `BAD_REQUEST`, null → `BAD_REQUEST`;
   - build the new row; if equal to the current values for every present key → `NO_CHANGES`;
   - update the record with `status = 'updated'`, `status_reason = reason`;
   - revoke the current certificate (`revoked_at = now()`, `revoke_reason = 'reissued'`, `revoked_by = p_actor`), `issue_certificate(record)`, set `replaced_by`;
   - `log_action_as('record_update', 'records', id, p_actor, reason, {changes: {field: {from, to}}, certificate_number, previous_certificate_number})`;
   - notification `record_updated` to the applicant;
   - return the row.
5. `record_cancel`: lock, not found, already cancelled → `RECORD_CANCELLED`; reason; actor setting; `status = 'cancelled'`, `status_reason`; revoke the current certificate with `revoke_reason = 'cancelled'`; `log_action_as('record_cancel', …)`; notification `record_cancelled`.
6. `revoke execute on function public.set_record_status(uuid, public.record_status, text) from authenticated;` grants: `record_update`, `record_cancel` to `service_role` only; helpers revoked from `public, anon, authenticated`.

- [ ] **Step 1: Write the failing test** `27_cc_records_write.test.sql` (style of `26_…`: `pg_temp.login`, `pg_temp.as_service`; seed applicant `…0a`, admin `…05`, expert `…0e`, an application `approved` with `holder_name`, then `create_record` + `issue_certificate` as the service role). Assertions:
  - authenticated callers get `42501` on `record_update`, `record_cancel`; `set_record_status` as super admin → `42501`.
  - `record_update` with reason `'abc'` → `BAD_REQUEST`; with `{"color":"red"}` → `BAD_REQUEST`; `holder_name: ""` → `BAD_REQUEST`; title `{"en":"","ru":""}` → `BAD_REQUEST`; `record_date` tomorrow → `BAD_REQUEST`; `location` of 201 characters → `BAD_REQUEST`.
  - `{"holder_name": <current>}` → `NO_CHANGES`.
  - a real change (`holder_name` + title `{"en":"New","ru":""}`) returns a new certificate number different from the old; record `status = 'updated'`, `public_title = {"en":"New"}`; the old certificate has `revoked_at`, `revoke_reason = 'reissued'`, `revoked_by = admin`, `replaced_by = new id`; exactly one certificate with `revoked_at is null`.
  - `record_history` got one row with `changed_by = admin` and the old holder name in the snapshot.
  - one `record_update` audit row with `actor_id = admin` and `new_value -> 'changes' ? 'holder_name'`.
  - one `record_updated` notification for the applicant with both certificate numbers.
  - `location: ""` clears the location to null.
  - `record_cancel` → record `cancelled`, current certificate revoked with `cancelled`, no certificate without `revoked_at`, one `record_cancelled` notification with the reason, audit row `record_cancel`.
  - `record_cancel` again → `RECORD_CANCELLED`; `record_update` on it → `RECORD_CANCELLED`; unknown id → `RECORD_NOT_FOUND` (P0002).
- [ ] **Step 2: Run** `npm run db:reset && npm run db:test` → the new file fails (functions missing).
- [ ] **Step 3: Write the migration** items 1–6.
- [ ] **Step 4: Run** `npm run db:reset && npm run db:test && npm run db:lint` → all pass, lint clean.
- [ ] **Step 5: Commit** `feat(db): correct a record with a new certificate or cancel it, with reason, actor and history`

### Task 2: Database — read path and public search

**Files:**
- Modify: `supabase/migrations/20261014000200_cc_records.sql` (second half; the branch's own migration)
- Create: `supabase/tests/database/28_cc_records_read.test.sql`
- Modify (generated): `shared/database.types.ts`, `supabase/functions/_shared/database.types.ts`

**Interfaces:**
- Produces: `records_list(p_filter jsonb default '{}', p_limit int default 50, p_offset int default 0)` returning `id, record_id, application_id, application_number, public_title jsonb, holder_name, country_code, category_name jsonb, record_date, status, status_changed_at, registered_at, certificate_number, certificate_has_pdf boolean, total_count bigint`; `record_detail(p_record uuid) returns jsonb` `{record, application_number, certificates: [{id, certificate_number, issued_at, revoked_at, revoke_reason, revoked_by_name, replaced_by_number, has_pdf}], history: [{changed_at, changed_by_name, snapshot}]}`; `search_public_records(p_query text)` returning the `public_records` columns plus `matched_certificate text, matched_revoked boolean`.

Contents:
1. `records_list`: `require_super_admin()`; filter `q` — `upper(record_id) like like_escape(upper(q)) || '%'` or a certificate (any, revoked or not) with that prefix, or (≥ 3 characters) `holder_name ilike '%' || like_escape(q) || '%'`; `status` array (bad value → `BAD_REQUEST`), `country`, `category` (uuid, bad → `BAD_REQUEST`), `from`/`to` on `registered_at` via `iso_date`, `id`; order `registered_at desc, id`; limit 1–200.
2. `record_detail`: `require_super_admin()`; `RECORD_NOT_FOUND`; history ordered newest first.
3. `drop function public.search_public_records(text);` recreate `returns table (…public_records columns…, matched_certificate text, matched_revoked boolean)`: current matching, plus a published record whose any certificate number equals the query (case-insensitive); `matched_certificate` = that number, `matched_revoked` = its `revoked_at is not null`; other matches give nulls/false. `grant execute … to anon, authenticated`.
4. Grants: `records_list`, `record_detail` to `authenticated` (they check the role).

- [ ] **Step 1: Write the failing test** `28_cc_records_read.test.sql`: seed two records (one corrected through `record_update` as the service role, one cancelled); assertions:
  - super admin: `records_list('{"q":"<record id prefix>"}')` finds both; by the old (revoked) certificate number finds the corrected one; `{"q":"%"}` → 0; `{"status":["cancelled"]}` → 1; `{"status":["bogus"]}` → `BAD_REQUEST`; `{"from":"2099-01-01"}` → 0; `total_count` counts all; rows carry `certificate_number` of the current certificate and `certificate_has_pdf = false`.
  - finance, expert, aal1 admin → `FORBIDDEN` on both read RPCs.
  - `record_detail` lists two certificates for the corrected record with `revoke_reason = 'reissued'` and `replaced_by_number`, one history row with the admin's name.
  - anon `search_public_records(<old number>)` returns the corrected record with `matched_revoked = true`, `matched_certificate = old`, `certificate_number = new`; by the new number `matched_revoked = false`; by a cancelled record's old number: `status = 'cancelled'`, `certificate_number` null, `matched_revoked = true`.
- [ ] **Step 2: Run** `npm run db:reset && npm run db:test` → fails.
- [ ] **Step 3: Implement** items 1–4.
- [ ] **Step 4: Run** `npm run db:reset && npm run db:test && npm run db:lint && npm run db:types` → pass; types contain `records_list`, `record_detail`, `matched_revoked`.
- [ ] **Step 5: Commit** `feat(db): records list and detail for the super admin; the public search finds revoked certificate numbers`

### Task 3: Edge Functions — shared certificate issue, `record-manage`, `verify`

**Files:**
- Create: `supabase/functions/_shared/certificate-issue.ts`, `supabase/functions/record-manage/handler.ts`, `supabase/functions/record-manage/index.ts`, `supabase/functions/tests/record-manage.test.ts`
- Modify: `supabase/functions/decide/handler.ts`, `supabase/functions/verify/handler.ts`, `supabase/functions/tests/verify.test.ts`, `supabase/config.toml`

**Interfaces:**
- Consumes: RPCs from Tasks 1–2.
- Produces: `ensureCertificatePdf(deps: CertificateDeps, svc: Db, record: RecordRow, cert: CertificateRow): Promise<void>`, `certificatePath(recordId, certificateNumber)`, `interface CertificateDeps { signingKey; linkBase; loadFonts? }` in `_shared/certificate-issue.ts`; `record-manage` request `{action, record, changes?, reason?}`, responses: update `{record_id, certificate_number, previous_certificate_number, pdf: "ok" | "failed"}`, cancel `{record_id, status: "cancelled"}`, regenerate `{certificate_number, pdf: "ok"}`; `verify` results gain `matched_certificate`, `matched_revoked`.

Contents:
1. Move `certificatePath` and `ensureCertificatePdf` from `decide/handler.ts` to `_shared/certificate-issue.ts`; the title is chosen by the exported pure `certificateTitle(titles, locale)` with the applicant's `profiles.locale` (lookup via `applications.applicant_id` of `record.application_id`): that locale, then `en`, then the first entry. `decide` imports them; `DecideDeps extends BaseDeps, CertificateDeps`.
2. `record-manage/handler.ts`: `requireMethod POST`, `requireUser`, `has_role('super_admin')` under the user client → 403; `enforceRateLimit(svc, record-manage:<id>, 30, 3600)`; validate (`isUuid(record)`, action, reason code points 5–500 for update/cancel, `changes` a plain object for update) → 400; dispatch:
   - update: RPC `record_update` with `p_actor = caller.id`; load the record row and the new certificate row; `try ensureCertificatePdf` → `pdf: "ok"`; `catch` → `console.error`, `log_action_as('certificate_pdf_failed', 'certificates', cert id, caller, null, {record_id, certificate_number, error})`, `pdf: "failed"`;
   - cancel: RPC `record_cancel`;
   - regenerate: record → `RECORD_NOT_FOUND`; cancelled → 409 `RECORD_CANCELLED`; current certificate → `CERTIFICATE_NOT_FOUND`; `ensureCertificatePdf`, failure → 502 `PDF_FAILED`.
   Map `NO_CHANGES`, `RECORD_CANCELLED`, `RECORD_NOT_FOUND` through `fromDbError` (add `NO_CHANGES: 409` and `RECORD_CANCELLED: 409` to `DB_ERRORS` in `_shared/http.ts`; `RECORD_NOT_FOUND: 404` and `BAD_REQUEST: 400` already exist).
3. `index.ts` like `decide/index.ts` (`CERT_SIGNING_KEY`, `APP_LINK_BASE`); `config.toml` `[functions.record-manage]` `verify_jwt = true`, `import_map`, `static_files` fonts.
4. `verify/handler.ts` `toResult` adds `matched_certificate`, `matched_revoked` (default false).

- [ ] **Step 1: Write the failing tests** `record-manage.test.ts` (setup: `certifiedRecord(d)`, `superAdmin(d)`, deps with the record's `keys`):
  - expert and aal1 admin → 403; `record: "x"` → 400; reason of 4 characters with an emoji (`"ok 👍"`) → 400; unknown record → 404.
  - update holder name → 200, new certificate number ≠ old, `pdf: "ok"`; the new certificate has `pdf_path` and a signature that `verifyPayload` accepts with `keys.publicKey`; the PDF downloads; the old certificate is revoked.
  - update without a change → 409 `NO_CHANGES`.
  - update with `loadFonts` that throws → 200 `pdf: "failed"`, one `certificate_pdf_failed` audit row, the new certificate has no `pdf_path`; then `regenerate` with working deps → 200, `pdf_path` set, still exactly one current certificate.
  - cancel → 200; again → 409 `RECORD_CANCELLED`; update after cancel → 409; regenerate after cancel → 409.
  - 31 bad requests → 429.
  - `verify.test.ts`: by the old certificate number after an update → result with `matched_revoked: true` and the new `certificate_number`.
  - `decide.test.ts` stays unchanged and passes.
  - `certificate-issue` unit test for the exported `certificateTitle(titles: Record<string, string>, locale: string | null): {locale, title}`: `{en: "A", ru: "Б"}` with `ru` → `Б`; with `kk` → `A` (en fallback); `{ru: "Б"}` with `en` → `Б` (first entry); `{}` → `""`.
- [ ] **Step 2: Run** `npm run fn:test` → new tests fail.
- [ ] **Step 3: Implement** 1–4.
- [ ] **Step 4: Run** `npm run fn:check && npm run fn:test` → pass.
- [ ] **Step 5: Commit** `feat(functions): record-manage corrects and cancels records and re-signs certificates; verify reports revoked numbers`

### Task 4: E-mails for corrected and cancelled records

**Files:**
- Modify: `supabase/functions/_shared/email-templates.ts`, `supabase/functions/notify/handler.ts`
- Test: `supabase/functions/tests/email.test.ts`, `supabase/functions/tests/notify.test.ts`

Contents: email types `record_updated` (EN "GBR: your record certificate was reissued" / RU "GBR: сертификат рекорда перевыпущен"; line "The data of record {record_id} was corrected and a new certificate No. {certificate_number} was issued. Certificate No. {previous_certificate_number} is no longer valid.") and `record_cancelled` (EN "GBR: your record was cancelled" / RU "GBR: рекорд аннулирован"; "Record {record_id} was cancelled. Reason: {reason}."); applicant case link as for other applicant mails; notify adds both to the e-mailed list and fills `record_id`, `certificate_number`, `previous_certificate_number` ("—" when missing), `reason`.

- [ ] **Step 1: Write the failing tests**: both templates EN/RU subjects and texts; reason escaped in HTML; notify sends `record_updated` with both numbers and the `/a/{id}` link when `linkBase` is set; `record_cancelled` with the reason.
- [ ] **Step 2: Run** `npm run fn:test` → fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run fn:check && npm run fn:test` → pass.
- [ ] **Step 5: Commit** `feat(functions): e-mails for a reissued certificate and a cancelled record`

### Task 5: Web — records list

**Files:**
- Create: `web/src/lib/admin/records.ts`, `web/src/lib/admin/__tests__/records.test.ts`, `web/src/pages/admin/RecordsPage.tsx`, `web/src/pages/admin/__tests__/RecordsPage.test.tsx`, `web/src/components/admin/RecordStatusBadge.tsx`
- Modify: `web/src/components/admin/AdminLayout.tsx` (menu item `records`, admin), `web/src/router.tsx` (`records` under `RequireSuperAdmin`), locales

**Interfaces:**
- Produces: `RECORD_STATUSES`, `type RecordStatus`, `interface RecordRow`, `interface RecordQuery { status; from; to; country; category; q; page; open }`, `parseRecordQuery`, `toRecordSearch`, `toRecordFilter`, `loadRecords(q) → {rows, total}`, `loadRecord(id) → RecordRow | null`, `RECORDS_PAGE_SIZE = 50`.

Contents: same structure as `lib/admin/payments.ts` + `PaymentsPage.tsx` (search on Enter/blur synced with the URL, status/country/category selects, from/to date inputs, `isIsoDate`, `clampPage`, `usePastTheEnd` with a tagged list result, `update()` clears `open`); table columns Record ID (button opening the drawer), title (`loc`), holder, country, category, registered, status badge, certificate number (monospace, "—"). Category options from `record_categories` (reuse an existing loader in `lib/admin/categories.ts` if there is one, otherwise `supabase.from('record_categories').select('id, name')`). Locale keys under `admin.records.*` and `admin.nav.records`, status labels `admin.records.status.{verified,active,updated,superseded,cancelled}`.

- [ ] **Step 1: Write the failing tests**: query round trip (drops bad status, bad dates, clamps page, keeps `open`); `toRecordFilter` uses arrays for status; page lists rows and an empty state; filter in the URL reloads; past-the-end redirect; menu item visible for admin, hidden for finance (in `AdminLayout.test.tsx`).
- [ ] **Step 2: Run** `npm run web:test` → fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run web:test && npm run web:build` → pass.
- [ ] **Step 5: Commit** `feat(web): records list in the Control Center`

### Task 6: Web — record drawer, correction, cancellation, case link

**Files:**
- Create: `web/src/components/admin/RecordDrawer.tsx`, `web/src/components/admin/RecordEditModal.tsx`, `web/src/components/admin/RecordCancelModal.tsx`, tests `web/src/components/admin/__tests__/RecordEditModal.test.tsx`, `RecordCancelModal.test.tsx`, `web/src/components/admin/__tests__/RecordDrawer.test.tsx`
- Modify: `web/src/lib/admin/records.ts` (detail + actions), `web/src/pages/admin/RecordsPage.tsx`, `web/src/components/case/CaseHeader.tsx`, `web/src/lib/case.ts` (record id/number of the application), locales

**Interfaces:**
- Produces: `loadRecordDetail(id) → RecordDetail`, `changedFields(original, form) → Partial<RecordChanges>` (only differing keys, titles/summary as `{en, ru}` with empty strings), `updateRecord(id, changes, reason)`, `cancelRecord(id, reason)`, `regeneratePdf(id)` (all via `callFunction('record-manage', …)`), `certificateDownloadUrl(recordId)` via `callFunction('certificate-url', {method: 'GET', query: {record_id}, auth: false})`.

Contents:
1. Drawer (`?open`, id-tagged loads as in Payments, Retry on error): header (Record ID, status badge), data table, certificates table (current: number + "Download" link opening the signed URL; revoked: date, reason label `admin.records.revoked.{reissued,cancelled}`, "→ No. …"), history (each snapshot diffed against the next newer state with `auditChanges`-style rows and `AuditValue`), links "Open the application" and "History" (`historyLink('records', id)`), cancelled info (when, reason); buttons "Correct data" and "Cancel record" hidden when cancelled; "Generate PDF" when the current certificate has no PDF.
2. `RecordEditModal`: fields holder name, title EN, title RU, record date (date input), place, result, summary EN, summary RU (textarea), reason (required, code points), warning with the current certificate number; Save disabled while `changedFields` is empty; reset on close; on success notification `admin.records.reissued` with the new number; with `pdf: "failed"` an orange notification and the drawer reload shows "Generate PDF".
3. `RecordCancelModal`: reason (required), red warning, a text box that must equal the Record ID before the red button enables; reset on close.
4. `CaseHeader`: for `kind.isAdmin` and a record on the application, an anchor "Record {record_id}" to `/admin/records?open=<id>`; `loadCase` adds `supabase.from('records').select('id, record_id').eq('application_id', appId).maybeSingle()`.
5. Errors `NO_CHANGES`, `RECORD_CANCELLED`, `CERTIFICATE_NOT_FOUND`, `PDF_FAILED` in `errors.*` EN/RU.

- [ ] **Step 1: Write the failing tests**: `changedFields` only returns differing keys and keeps an emptied language as `""`; edit modal disabled without changes, reason required (emoji counts as one), sends only changed fields, resets on close, shows the new number; cancel modal enables only with the exact Record ID, resets on close; drawer: deep link loads by id then shows the record, Retry after an error, cancelled record without action buttons, "Generate PDF" shown when `has_pdf` is false and calls `regeneratePdf`; case header link for admin only.
- [ ] **Step 2: Run** `npm run web:test` → fail.
- [ ] **Step 3: Implement** 1–5.
- [ ] **Step 4: Run** `npm run web:test && npm run web:build` → pass.
- [ ] **Step 5: Commit** `feat(web): record card with certificates and history, correction with reissue, cancellation`

### Task 7: Mobile — revoked certificates and cancelled records

**Files:**
- Modify: `mobile/src/lib/verify.ts`, `mobile/src/app/(tabs)/verify.tsx`, `mobile/src/app/record/[recordId].tsx`, `mobile/src/lib/cases.ts`, `mobile/src/app/application/[id]/status.tsx`, `mobile/src/lib/notifications.ts`, locales
- Test: `mobile/src/lib/__tests__/verify.test.ts` (create if missing), `mobile/src/lib/__tests__/cases.test.ts`, `mobile/src/lib/__tests__/notifications.test.ts`

**Interfaces:**
- Produces: `VerifyResult.matched_certificate: string | null`, `matched_revoked: boolean`; `revokedNotice(r: VerifyResult): string | null` (the warning text or null); `recordStatusLabel(status: string): string`; `CaseInfo.record` gains `status`, `status_reason`, `status_changed_at`.

Contents:
1. `revokedNotice`: `matched_revoked` and status `cancelled` → `verify.revokedCancelled`; `matched_revoked` → `verify.revoked` `{matched, current}`; else null. Verify card shows it above the record (red text box).
2. Record card: status row uses `recordStatusLabel` (`verified`/`active` → active, `updated` → "Data updated {date}", `cancelled` → "Cancelled {date}"); the header badge says cancelled for a cancelled record; the download button is hidden for a cancelled record.
3. Case screen: record query selects `status, status_reason, status_changed_at`; a cancelled record replaces the certificate block with a red box `case.recordCancelled` `{date, reason}`.
4. Notifications: `record_updated` → `notifications.record_updated` `{number}`, `record_cancelled` → `notifications.record_cancelled`; target is the case status screen (default branch).

- [ ] **Step 1: Write the failing tests**: `revokedNotice` three cases; `recordStatusLabel` for each status; notification texts for both types and the case target.
- [ ] **Step 2: Run** `npm --prefix mobile test` → fail.
- [ ] **Step 3: Implement** 1–4.
- [ ] **Step 4: Run** `npm --prefix mobile test && (cd mobile && npx tsc --noEmit)` → pass.
- [ ] **Step 5: Commit** `feat(mobile): show revoked certificates and cancelled records`

### Task 8: Demo data, documentation, full verification and the end-to-end check

**Files:**
- Modify: `scripts/demo-staff.ts`, `README.md`, create `docs/superpowers/notes/2026-10-14-records-certificates-handoff.md`

- [ ] **Step 1:** `demo-staff.ts`: case APP-2026-900008 "Highest standing jump (demo)", status `approved` with `holder_name`, then (if no record yet) RPCs `create_record` and `issue_certificate` and `transition_application` to `certified` as the service role; idempotent; console line names it. Run `npm run demo:staff` twice.
- [ ] **Step 2:** README section "Records (Control Center)": what the super admin can do, `record-manage` env (`CERT_SIGNING_KEY`, `APP_LINK_BASE`), demo record.
- [ ] **Step 3:** Full checks (Global Constraints list).
- [ ] **Step 4:** In-app browser, local stack with `supabase functions serve` (env file with `CERT_SIGNING_KEY` from `npm run cert:keys` if missing — check `supabase/functions/.env` exists first): admin opens Records, opens APP-2026-900008's record, "Generate PDF", correct the holder name → new number, PDF downloads; search by the old number in the list; cancel with the Record ID confirmation; the app verify screen (or `verify` via curl) shows the revoked notice for the old number.
- [ ] **Step 5:** Handoff note (built, decisions, known gaps, E2E result); commit `docs: records and certificates handoff, README and demo record`.
