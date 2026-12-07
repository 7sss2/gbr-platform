# GBR Sub-project 2b-2c — Records and certificates (design)

Date: 2026-10-14. Parent: 2b-2 — Control Center operations (`2026-10-13-gbr-payments-audit-design.md`, part table; handoff `docs/superpowers/notes/2026-10-13-payments-audit-handoff.md`). Builds on 1 (records, certificates, `decide`, `verify`, `certificate-url`) and 2b-1/2b-2b (Control Center shell, Audit Log, `query.ts`, `usePastTheEnd`). The original TZ document is not on this machine; scope was agreed in the brainstorming session of 2026-10-14.

## 1. Goal and scope

Before the pilot, GBR staff can find any record, correct its public data with a new signed certificate, and cancel a record — without Supabase Studio, with a reason and an actor in the Audit Log. Today records can only be changed in Studio, and `set_record_status` changes the status without touching the certificate.

The super admin can:

- list and search all records (Record ID, certificate number — current or revoked —, holder name; filters by status, country, category, registration date);
- open a record card: public data, all certificates (current and revoked, with reason and replacement), change history, links to the application and the Audit Log;
- **correct** the public data (holder name, title EN/RU, record date, place, result, summary EN/RU) with a reason: the record becomes `updated`, the current certificate is revoked as `reissued`, a new certificate number and signed PDF are issued;
- **cancel** a record with a reason: the record becomes `cancelled` (final), its certificate is revoked as `cancelled`, the public check shows the cancellation and the certificate can no longer be downloaded.

The public check (app `verify` screen, record card) finds a record also by a revoked certificate number and says that this certificate is revoked and which one is current. The applicant gets an e-mail and an in-app notification about a reissue or a cancellation and sees the current certificate (or the cancellation) on the case screen.

Decisions:

- Only `super_admin` (with MFA) manages records.
- A reissue always gets a new certificate number; the old one stays revoked with `replaced_by` pointing at the new one. Record ID never changes (already enforced by `records_guard`).
- Category and country are not editable (the country is part of the Record ID). A record with a wrong category or country is cancelled and a new application is filed.
- Cancellation is final; there is no restore.
- `set_record_status` is closed to clients; reissue and cancellation are the only ways to change a record.

**Out of scope:** "record broken" (`superseded`) and linking an old record to a new one; editing category or country; restoring a cancelled record; hiding a record (`published`) without cancelling; bulk actions; record management in the mobile staff mode; the public website.

## 2. Architecture

```
web /admin/records ──► record-manage (Edge Function, super admin + MFA)
                         ├─ update:     RPC record_update ──► new certificate row ──► _shared/certificate-issue.ts (PDF + signature + storage)
                         ├─ cancel:     RPC record_cancel
                         └─ regenerate: _shared/certificate-issue.ts for the current certificate without a PDF
web list/card ─────────► RPCs records_list, record_detail (super admin, read)
decide ────────────────► _shared/certificate-issue.ts (moved out of decide, same behaviour)
app verify / record card ► verify ──► search_public_records (also by revoked certificate numbers)
notifications record_updated / record_cancelled ──► notify (e-mail EN/RU) + app notification list
```

The signing key stays in the Edge Functions that are called by staff (`decide`, `record-manage`); the public `certificate-url` only signs download URLs for existing PDFs, as today.

## 3. Database (`20261014000200_cc_records.sql`)

**Certificates.** New columns on `certificates`: `revoke_reason text` (`reissued` | `cancelled`, check constraint, required when `revoked_at` is set), `revoked_by uuid` (references `auth.users`, on delete set null), `replaced_by uuid` (references `certificates`). The unique index "one active certificate per record" stays. Existing revoked rows (none in practice) get `revoke_reason = 'reissued'`.

**`record_update(p_record uuid, p_changes jsonb, p_reason text, p_actor uuid) returns table (record public.records, certificate public.certificates, previous_certificate_number text)`** — `service_role` only.

- `p_changes` holds only the fields to change: `holder_name` (text, required non-empty when present, ≤ 200), `public_title` (object with `en`/`ru` strings; at least one non-empty, each ≤ 200; empty languages are dropped), `record_date` (ISO date via `iso_date`, not in the future, not null), `location` and `result` (text ≤ 200 or null to clear), `public_summary` (object `en`/`ru`, each ≤ 2000). Unknown keys → `BAD_REQUEST`.
- Reason: 5–500 characters after trim (`char_length`).
- Errors: `RECORD_NOT_FOUND` (P0002), `RECORD_CANCELLED`, `BAD_REQUEST`, `NO_CHANGES` (every given value equals the current one).
- In one transaction (row locked): update the record (`records_guard` writes `record_history`; its `changed_by` becomes `coalesce(auth.uid(), nullif(current_setting('gbr.actor', true), '')::uuid)`, and `record_update` / `record_cancel` set `gbr.actor` to `p_actor` with `set_config(…, true)` for the transaction, so the history names the staff member although the call runs as the service role), `status = 'updated'`, `status_reason = reason`; revoke the current certificate (`revoked_at`, `revoke_reason = 'reissued'`, `revoked_by`); `issue_certificate` for a new one; set `replaced_by` on the old one; `log_action_as('record_update', 'records', id, p_actor, reason, {changed fields old/new, old and new certificate number})`; notification `record_updated` to the applicant `{application_id, record_id, certificate_number, previous_certificate_number}`.
- A record without a current certificate (should not happen) still gets one; `previous_certificate_number` is then null.

**`record_cancel(p_record uuid, p_reason text, p_actor uuid) returns public.records`** — `service_role` only. Same reason rule; `RECORD_NOT_FOUND`, `RECORD_CANCELLED`. Sets `status = 'cancelled'`, `status_reason`; revokes the current certificate with `revoke_reason = 'cancelled'`; `log_action_as('record_cancel', …)`; notification `record_cancelled` `{application_id, record_id, reason}`.

**`records_list(p_filter jsonb, p_limit int, p_offset int)`** — super admin (`require_super_admin`). Filter keys: `q` (Record ID or certificate number prefix, current or revoked, case-insensitive; or holder name substring, ≥ 3 characters; literal via `like_escape`), `status` (array of `record_status`), `country`, `category` (uuid), `from`/`to` (registration date, `iso_date`), `id`. Rows: id, record_id, application_id, title (jsonb), holder_name, country_code, category name, record_date, status, status_changed_at, registered_at, current certificate number and whether its PDF exists, `total_count`. Order: `registered_at desc, id`. Limit 1–200.

**`record_detail(p_record uuid)`** — super admin. Returns one jsonb: the record, its certificates (number, issued_at, revoked_at, revoke_reason, revoked_by name, replaced_by number, has_pdf), its `record_history` rows (changed_at, changed_by name, snapshot), the application number.

**`set_record_status`** — `revoke execute … from authenticated`.

**`search_public_records(p_query text)`** — dropped and recreated with extra columns `matched_certificate text` and `matched_revoked boolean`: besides the current behaviour it also matches `upper(certificate_number)` of revoked certificates of published records; `certificate_number` stays the current one (null for a cancelled record). `verify` maps the new columns.

Notification types `record_updated` and `record_cancelled` are e-mailed (`notify`).

## 4. `record-manage` Edge Function

`POST` `{ action: "update" | "cancel" | "regenerate", record: uuid, changes?, reason? }`.

1. `requireUser`; `has_role('super_admin')` under the user's token (aal2) — else 403 `FORBIDDEN`.
2. Rate limit `record-manage:<user>` 30/hour, before validation.
3. Validate: `record` uuid; `reason` 5–500 characters counted as code points (`[...s].length`) for update/cancel; `changes` an object for update (shape checks mirror the database; the database is the final check). Else 400 `BAD_REQUEST`.
4. `update`: RPC `record_update`; then `ensureCertificatePdf` for the new certificate. If the PDF step fails, log `certificate_pdf_failed` (record, certificate number, error) and answer 200 `{ …, pdf: "failed" }`; otherwise `pdf: "ok"`.
5. `cancel`: RPC `record_cancel`; answer the record.
6. `regenerate`: load the current certificate; none → 404 `CERTIFICATE_NOT_FOUND`; run `ensureCertificatePdf` (no-op when the PDF exists); errors → 502 `PDF_FAILED`.

`_shared/certificate-issue.ts` gets `ensureCertificatePdf(deps, svc, record, cert)` and `certificatePath` from `decide/handler.ts`. The title on the certificate uses the applicant's locale (`profiles.locale`), falling back to `en`, then to any language. `decide` imports it; its tests must pass unchanged.

E-mails (`email-templates.ts`, EN/RU):
- `record_updated`: "The data of record {record_id} was corrected and a new certificate No. {certificate_number} was issued. Certificate No. {previous_certificate_number} is no longer valid." + case link.
- `record_cancelled`: "Record {record_id} was cancelled. Reason: {reason}." + case link.

## 5. Web

- Menu item "Records" (`/admin/records`), super admin only; route under `RequireSuperAdmin`.
- List page in the Payments pattern: search box, status, country, category, from/to; URL state (`parseRecordQuery` / `toRecordSearch`, `isIsoDate`, `clampPage`), `usePastTheEnd`, 50 rows per page, `?open=<id>` opens the drawer (result tagged with its id; Retry on error).
- Drawer: header (Record ID, status badge), public data table, certificates table (current with a download link through `certificate-url`; revoked with date, reason label, replacement number), history (changed fields before/after, reusing the Audit Log value view), links "Open the application" (`/case/:id`) and "History" (`historyLink('records', id)`).
- "Correct data" modal: prefilled fields, required reason, warning "A new certificate will be issued; No. … will stop being valid", Save disabled while nothing changed; resets on close; sends only the changed fields. On success a notification "Certificate No. … issued"; with `pdf: "failed"` the drawer shows a warning with "Generate PDF" (`regenerate`).
- "Cancel record" modal: required reason, red warning (irreversible; shown as cancelled in the public check; certificate cannot be downloaded), the user must type the Record ID to enable the button.
- A cancelled record shows who/when/why and no action buttons. A current certificate without a PDF shows "Generate PDF".
- Case page: for super admins, a link "Record GBR-WR-…" to `/admin/records?open=<id>` when the application has a record.
- Strings EN/RU; errors `NO_CHANGES`, `RECORD_CANCELLED`, `CERTIFICATE_NOT_FOUND`, `PDF_FAILED`.

## 6. Mobile

- `verify` / record card: with `matched_revoked`, a warning "Certificate No. {matched} is revoked and not valid. The current certificate of this record is No. {current}." (for a cancelled record: "This record is cancelled; its certificates are not valid"). `updated` records show "Data updated {date}".
- Case screen: the certificate block shows the current number (the query already ignores revoked certificates); a cancelled record replaces the block with a red box "Record cancelled {date}. Reason: …" and no download (the record query adds `status, status_reason, status_changed_at`).
- Notifications `record_updated` / `record_cancelled`: texts and the case link.
- Staff mode: unchanged.

## 7. Errors

| Code | HTTP | When |
|---|---|---|
| `FORBIDDEN` | 403 | not a super admin with MFA |
| `BAD_REQUEST` | 400 | bad id, reason, or changes |
| `RECORD_NOT_FOUND` | 404 | unknown record |
| `RECORD_CANCELLED` | 409 | update or cancel of a cancelled record |
| `NO_CHANGES` | 409 | update without a real change |
| `CERTIFICATE_NOT_FOUND` | 404 | regenerate without a current certificate |
| `PDF_FAILED` | 502 | regenerate could not build or store the PDF |
| `RATE_LIMITED` | 429 | over 30 requests/hour |

## 8. Testing

- pgTAP: rights (expert, finance, aal1, client calls to service-only functions → 42501), every validation rule, `NO_CHANGES`, certificate chain (one current, `replaced_by`, reasons), `record_history` row with the actor, audit rows, notifications, cancel finality, `records_list` filters/search by revoked number/literal wildcards, `record_detail`, `search_public_records` by a revoked number, `set_record_status` closed.
- Deno: rights, validation (code points), update → new number + stored and verifiable PDF + old revoked, PDF failure → `pdf: "failed"` + `regenerate`, cancel twice, `decide` unchanged after the move, `verify` with a revoked number, both e-mails EN/RU.
- Vitest: query round trip, list/empty, drawer deep link + Retry, correct-data modal (disabled without changes, reason required, reset, only changed fields sent), cancel modal (Record ID confirmation), cancelled record without actions, "Generate PDF", menu visibility, case page link.
- Jest: `verify` parsing and the revoked warning, cancelled case screen, notification texts and links.

## 9. Demo and documentation

- `npm run demo:staff` adds one certified demo record (APP-2026-900008, its record and certificate rows created with the existing `create_record` / `issue_certificate` RPCs). Its PDF is generated by calling `record-manage` `regenerate` from the portal ("Generate PDF"), which also exercises that path; the demo script itself does not sign PDFs.
- README section "Records" (Control Center), handoff note `docs/superpowers/notes/2026-10-14-records-certificates-handoff.md`, end-to-end check in the in-app browser.
