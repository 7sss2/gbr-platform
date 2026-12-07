# Edge Functions — handoff notes for Plan 3 (mobile app)

All functions live under `supabase/functions/`; contracts are in Plan 2 (`docs/superpowers/plans/2026-10-04-gbr-02-edge-functions.md`, "Interfaces" of each task). Error bodies are always `{ "error": "<CODE>", "message": "..." }`; map codes, not messages, to UI text.

## The app must

- Evidence: upload with TUS to `evidence/{application_id}/{evidence_file_id}/{uuid}-{file_name}`, compute SHA-256 on the device, then call `evidence-finalize`. The `file_name` stored for the version is the text after the leading `{uuid}-` of the last path segment. Show `HASH_MISMATCH`, `UNSUPPORTED_MEDIA_TYPE`, `FILE_TOO_LARGE`, `EVIDENCE_LOCKED`.
- Wizard step 13: call `precheck` with `dry_run` to render the checklist (`items[].step` = wizard step to jump to); `submit` only when `ready`. `duplicates` is a warning, not a blocker.
- Payment: `payment-create-checkout` → open `url` in an in-app browser; return deep links are `CHECKOUT_SUCCESS_URL` / `CHECKOUT_CANCEL_URL`. The payment is confirmed only by the webhook: poll `payments` or wait for the `payment_received` notification. `payment-create-checkout` may answer `409 PAYMENT_IN_PROGRESS` when the previous Stripe session already completed but its webhook has not arrived yet — show "payment is being confirmed" instead of an error.
- Witnesses: `witness-invite` per witness (3 per witness per day). The `/witness/{token}` deep link opens a public screen that calls `witness-confirm` (GET details, POST statement).
- Registry: `verify?q=` for search and for QR scans of `/r/{record_id}`; `certificate-url?record_id=` for the PDF (URL valid 5 minutes — fetch it on tap, never cache it).
- Profile & Security: account deletion calls `account-delete` with `{ "confirm": "DELETE" }` after an explicit confirmation screen, then signs out locally.
- Temporary expert mode: approval and rejection go through `decide` (super admin with MFA only).

## Demo app (plan 3a)

A first demo app exists in `mobile/`. It uses demo-only RPCs from `supabase/demo/` (`demo_pay`, `demo_submit`, `demo_decide`). Plan 3 must replace them with `payment-create-checkout`, `precheck` and `decide`.

## Deployment and demo warnings

- `supabase/demo/*.sql` must never be run against a hosted project: `demo_pay` / `demo_decide` let applicants pay for and approve their own cases.
- Deployment check: the Vault secret `service_role_key` must equal the functions' `SUPABASE_SERVICE_ROLE_KEY`. Otherwise every `notify` call is answered 401 and nothing reports it.
- `decide` publishes the record before the PDF exists. If PDF generation fails, `certificate-url` returns 404 until `decide` is re-run.
- `evidence-finalize`: load-test a ~200 MiB file on the hosted project before launch and lower `HASH_VERIFY_MAX_BYTES` if CPU limits are hit.
- When `RESEND_API_KEY` is set, `EMAIL_FROM` is required (functions fail at startup otherwise).

## Still deferred

- Only `status_changed` and `payment_received` are e-mailed; the other TZ §25 events need templates.
- `kk` and `tr` e-mails fall back to English.
- Holder-name search does not escape `%`/`_` (from Plan 1).
