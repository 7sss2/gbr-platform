# GBR KZ part A handoff: consent, retention, minimisation

Branch `feat/kz-part-a`. Spec: `docs/superpowers/specs/2026-10-17-gbr-kz-data-residency-design.md`; plan: `docs/superpowers/plans/2026-10-17-gbr-kz-part-a-consent-retention.md`.

## What was built

- **T1 Consent log** (`20261017000100_consents.sql`): `policy_versions`, `consents` (RLS), `current_policy_version`, `has_current_consent`, `policy_version_publish` (super admin, audited), `consent_give` / `consent_withdraw` / `consent_status`; seed placeholder version `2026-10-17-draft`.
- **T2 Gates** (`20261017000200_consent_gates.sql`): `CONSENT_REQUIRED` triggers on user writes (profiles PII, organizations, applications, witnesses, evidence files and comments, messages, appeals, committee reviews); `has_role` / `is_staff` need current consent; `handle_new_user` no longer copies `full_name`. Service-role functions `precheck`, `evidence-finalize`, `witness-invite`, `payment-create-checkout` call the shared `requireConsent`; storage insert policy and `has_country_access` are gated too. `CONSENT_REQUIRED` maps to HTTP 403.
- **T3 Registry** (`20261017000300_registry_consent.sql`): `public_records` returns `holder_name` null unless the applicant has an active `public_registry` consent for the current version; mobile shows "name hidden".
- **T4 Witness** (`20261017000400_witness_consent.sql`): `confirm_witness` takes `p_policy_version` and writes the witness consent with the statement; `witness_invite_details` returns `policy_version` / `policy_url`; mobile witness screen has the consent checkbox.
- **T5 Retention** (`20261017000500_retention.sql`, Edge Function `retention`): `retention_settings`, `retention_due_files()` returns `(application_id, path)`, `retention_apply(p_application_ids uuid[])`, `retention_dispatch` + daily cron `retention` at 02:30, Vault `retention_url`, `settings_update` accepts key `retention` (4 integer keys, 1..1200). Function removes storage objects first, then applies; first storage failure aborts with 500.
- **T6 E-mail minimisation:** applicant templates and the Stripe checkout name use the application number, no record title.
- **T7 Screens:** web `RequireConsent` before `RequireStaff`, public `/privacy` page; mobile consent screen with redirect gate, sign-up without name, `public_registry` checkbox on submit and in profile.
- **T8 Docs:** README section, `docs/staging.md` (Vault `retention_url`, policy version after bootstrap), this note.

## Rulings made during the work

- T2: service-role Edge Functions and storage insert policy are gated too (spec 5.1 "every applicant write RPC"), plus `has_country_access`; `witness-confirm` and the Stripe webhook stay ungated on purpose.
- T2: `02_identity` assertion changed (`full_name` from metadata is now null): the spec removes that behaviour.
- T2: commit 54dab3c alone leaves tests red; not squashed (history is local).
- T4: a witness decline also requires consent (it still writes name, e-mail, IP). To make it confirm-only, move the check under `if p_confirmed`.
- T5: `audit_log` old/new snapshots from earlier inserts/updates still hold personal data; spec keeps audit rows, so surfaced as an open item.
- T3 deviation: the consent check in `public_records` is inlined (anon cannot execute `has_current_consent`); must stay in step with it.

## Final review fixes

Migrations `20261017000600` .. `20261017000800`; commits after `f6d95aa`.

- **Certificate privacy (C1):** `certificate-url` checks the applicant's `public_registry` consent; without it the PDF (which prints the name) goes only to the applicant or to staff (`is_staff` through the caller's JWT), others get 403 `FORBIDDEN`. Mobile record screen hides Download when the name is hidden; mobile and the web records drawer now send the session to `certificate-url` (the applicant's cabinet keeps working).
- **RULING I6:** `public_registry` stays valid under any policy version until withdrawn; `pd_processing` still needs the current version. `has_current_consent`, the inlined check in `public_records` and so `consent_status` follow it (`20261017000600`). `consent_give` still accepts only the current version.
- **RULING I7:** `account-delete` sets `withdrawn_at` on all active consents in the profile step, so the name leaves the registry.
- **Staff welcome (C2):** the welcome form has the consent box; `completeWelcome` gives `pd_processing`, then saves the name, then sets the password and `password_set` last, so a failure (network, `CONSENT_REQUIRED`) stays retryable, also after a reload.
- **Consent exits (I5):** mobile consent screen: Sign out and Delete my account (confirm dialog); web consent screen: Sign out.
- **Staging lockout (I1):** `20261017000700` inserts the placeholder version when `policy_versions` is empty (`policy_placeholder_ensure()`); the seed insert is `on conflict do nothing`; `consent_give` without a current version is `BAD_REQUEST`. `docs/staging.md` corrected.
- **Names (I2):** blocking pre-check item `holder_name` (step 1; organization name or profile name, as submit snapshots it); `witness-invite` and `payment-create-checkout` refuse with 422 `APPLICANT_NAME_REQUIRED` (shared `_shared/holder.ts`).
- **RULING I3:** the `payment_received` e-mail has no application number (a draft has none yet).
- **Registry box (I4):** the submit-step box starts from `consent_status`; submit sends only a change (give or withdraw).
- Small: `retention_dispatch` raises a warning when a Vault secret is missing (`20261017000800`); witness screen hides the policy link without a url and resolves `<PORTAL>`; `EXPO_PUBLIC_PORTAL_URL` in `mobile/.env.example` and `write-env.sh`.
- Before the first real retention run, preview what would be removed: `select * from retention_due_files();` (SQL editor, or as the service role).

## Open items

### (a) Lawyer / owner
- Spec §8: retention periods (defaults 12/6/12 months, 90 days); whether consent covers transfer to Stripe and Resend; standard contractual clauses for EU users; whether the "name hidden" entry suffices when `public_registry` is declined or withdrawn; the policy texts.
- `audit_log` `old_value` / `new_value` snapshots keep personal data of anonymised rows. Owner/lawyer decision: scrub PII keys under the retention bypass, or document it in the policy.
- An appeal has no deadline, while `rejected_months` starts the clock at the last update: a late appeal on an already cleaned case finds nothing. Needs a policy decision.
- The `application_withdrawn` e-mail `reason` is staff free text and goes into the applicant e-mail (may contain names): tell the policy owner / staff.

### (b) Before launch
- The privacy-policy text is a placeholder (`privacy.placeholder`, version `2026-10-17-draft`, url `<PORTAL>/privacy`, sha256 `draft`). Publish the lawyer's text with `policy_version_publish`.
- `EXPO_PUBLIC_PORTAL_URL` must be set in the release build; the default `https://portal.gbr.example` is a placeholder (now in `mobile/.env.example`).
- Staging: `retention_url` in Vault (see `docs/staging.md`). `scripts/staging-smoke.ts` needs no change; it does not exercise consent or retention (optional: add a check for the `retention` function returning 401 without a bearer).
- A staff invitee whose `/welcome` failed before the C2 fix has `password_set` but no name: they can sign in and consent, but the portal has no screen to edit `full_name`, so a super admin must set the name (SQL) for such staff on staging.
- Preview before the first real retention run: `select * from retention_due_files();` as service role / in the SQL editor.

### (c) Deferred minors
- T1: no unique index on active consents (concurrent `consent_give` can double-insert; consider partial unique `(user_id, purpose, policy_version) where withdrawn_at is null`); `has_current_consent(uid)` is granted to authenticated (consent oracle by uid); `subject_kind` not tied to the populated column; `policy_versions` truncate/references privileges; `policy_version_publish` accepts empty strings; possible double audit row; missing tests (non-admin publish, super admin read, `public_registry` give, ip/user_agent stamp).
- T2: `requireConsent` adds one RPC per request; commit 54dab3c not bisect-clean.
- T3: inlined consent logic can drift (now: `public_registry` ignores the version, see RULING I6); no organization-applicant test.
- T4: stale-policy 403 on the witness screen shows "tick the box" and retry resends the stale version (should refetch); no mobile test for the 403 path; witness copy mentions the payment provider.
- T5: bypass flag wider than needed (could allow only UPDATE; for `audit_log` only `ip`); partial removal failure leaves earlier chunks' objects gone with rows intact; overlapping runs double-count; witness-statement insert race on drafts; prefix listing limit 1000 without pagination (same in account-delete); `retention_closed_ok` does not re-check age (service role only); `retention_dispatch` pg_net timeout ~5 s; draft FK-skip count not in the audit row; the Deno retention test runs the real `retention_apply` on the shared local DB (`db:test` passes only right after `db:reset`).
- T6: `notify` still fetches `record_title` for all kinds; payments test does not assert metadata holds only `application_id`.
- T7: signed-in unconsented users are bounced from public verify/records/witness screens; `consent_status` failure fails open silently on mobile (no retry); staff tab visibility after consent may need a roles refetch; no render tests for layout redirect / consent screen / profile switch; `web/src/router.tsx` children not re-indented; a policy bump mid-session is noticed only on next start.

### (d) Plan text
The plan text for Task 5 describes the old `retention_due_files()` / `retention_apply()` signatures. Actual: `retention_due_files()` returns `(application_id, path)` and `retention_apply(p_application_ids uuid[])`.

## Full gate

Run from a clean database on 2026-10-17 after the final review fixes: `npm run db:reset && npm run db:lint && npm run db:test && npm run fn:check && npm run fn:test && npm run scripts:test && npm --prefix web run typecheck && npm --prefix web test && npm --prefix web run build && (cd mobile && npx tsc --noEmit -p . && npm test)`, exit 0:

- db:lint: `No schema errors found`
- db:test: `Files=33, Tests=653 ... Result: PASS`
- fn:check: clean; fn:test: `185 passed | 0 failed`
- scripts:test: `23 passed | 0 failed`
- web typecheck: clean; web test: `Test Files 57 passed (57), Tests 216 passed (216)`; web build: ok
- mobile `tsc --noEmit`: clean; mobile jest: `Test Suites: 36 passed, Tests: 170 passed`
