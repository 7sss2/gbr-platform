# GBR 2b-2c handoff: Records and certificates

Branch `feat/2b2c-records`. Spec: `docs/superpowers/specs/2026-10-14-gbr-records-certificates-design.md`; plan: `docs/superpowers/plans/2026-10-14-gbr-2b2c-records.md`.

## What was built

- **Database** (`20261014000200_cc_records.sql`): certificate columns `revoke_reason` (`reissued` | `cancelled`), `revoked_by`, `replaced_by`; `records_guard` names the staff member in `record_history` through the `gbr.actor` setting; service-role RPCs `record_update` (validated fields, `NO_CHANGES`, status `updated`, old certificate revoked as `reissued`, new number, audit row, `record_updated` notification) and `record_cancel` (final, certificate revoked as `cancelled`, `record_cancelled` notification); super-admin RPCs `records_list` (search by Record ID, any certificate number or holder; filters; literal wildcards) and `record_detail` (record, certificates chain, history); `search_public_records` recreated as SECURITY DEFINER with `matched_certificate` / `matched_revoked`; `set_record_status` closed to clients.
- **Edge Functions:** `record-manage` (super admin + MFA; `update` / `cancel` / `regenerate`; rate limit 30/h counted before validation; a failed PDF after a correction answers `pdf: "failed"` and logs `certificate_pdf_failed`); PDF code moved from `decide` to `_shared/certificate-issue.ts` (title in the applicant's language, then EN, then any); `verify` returns `matched_certificate` / `matched_revoked`; e-mails `record_updated` and `record_cancelled` (EN/RU).
- **Web:** Control Center → Records (`/admin/records`): list, card (`?open=`) with certificates and history, "Correct data" (only changed fields sent; Save disabled without a change; reason required), "Cancel record" (reason + typed Record ID), "Generate PDF"; case page link "Record GBR-WR-…" for super admins.
- **Mobile:** Verify warns when the query is a revoked certificate number; the record card shows the status (updated with its date, cancelled with a red badge, no download); the case screen shows a cancelled record instead of the certificate block; notification texts for both types.
- **Demo:** APP-2026-900008, a certified record whose certificate has no PDF yet (generate it from the card).

## Decisions made while implementing

- `iso_date`-style helpers: `record_reason`, `record_text` (immutable) and `record_i18n` (stable, per db lint) are revoked from clients.
- The drawer loads `record_detail` directly by `?open` (result tagged with its id): an unknown id shows "not found" without Retry; other errors show Retry.
- `StaffCase.record` is optional so existing fixtures stay valid.
- `09_records` test of `set_record_status` rewritten to `record_cancel`, as the spec closes the old function.
- The Russian `case.recordCancelled` text has no period after `{{date}}` (long Russian dates end with "г."; an existing test enforces it).
- The record date in the card is shown as a day (it showed a time shifted by the time zone; found in the browser check).

## Known gaps / follow-ups

- Out of scope: "record broken" (`superseded`) with a link to the new record; editing category or country; restoring a cancelled record; hiding without cancelling (`published`); bulk actions; record management in the mobile staff mode.
- The public holder-name search in `search_public_records` does not escape `%`/`_` (pre-existing behaviour, kept).
- Screen-level tests are missing for the mobile cancelled-case box and record-card badge (helpers are tested); the CaseHeader link test was written after the code.
- `new Date('YYYY-MM-DD')` is UTC midnight; date-only values elsewhere in the portal can show the previous day west of UTC (pre-existing pattern).
- `npm run db:test` passes only right after `npm run db:reset` (05/06 number tests, pre-existing).

## End-to-end check

Run 2026-10-14 on `feat/2b2c-records` after `npm run db:reset` and `npm run demo:setup`, `npm run demo:staff` (run twice, no errors): web portal in the in-app browser as `admin@demo.gbr.test` (TOTP), local stack, functions served with `npm run fn:serve`. The demo record is GBR-WR-2026-KZ-000021 (case APP-2026-900008), certificate GBR-C-2026-0000028 (the numbers differ between runs).

Passed:
- Records list shows the records; the card opens by `?open=` and shows the demo certificate without a PDF.
- "Generate PDF" → the certificate gets a PDF, Download appears.
- Correct data (holder name → "Demo Applicant (corrected)") with a reason → status Updated; GBR-C-2026-0000029 is current with a PDF; GBR-C-2026-0000028 is revoked as `reissued`; `record_updated` notification exists.
- Public `verify` by the old number → the record with `matched_revoked: true` and the new current number 0000029.
- Records list search by the old certificate number finds the record.
- Cancel record: the "Cancel the record" button is disabled until the Record ID is typed; after cancelling, both certificates are revoked (0000028 `reissued`, 0000029 `cancelled`), the status is `cancelled` with the reason, the action buttons are gone, the card shows the "Cancelled" banner and the change history with the staff member's name; `verify` → `cancelled` with no current certificate; `certificate-url` → 410 `RECORD_CANCELLED`; `record_cancelled` notification exists.

Not run by hand: the mobile screens and the e-mails (covered by Jest and Deno tests). The Inbucket inbox was not opened.
