> **Public showcase snapshot.** Source of the GBR (Global Best of Records) platform — Supabase backend, Expo mobile app and web expert portal — published with the company's permission. Production infrastructure, deploy scripts and service configs are removed; history is squashed.

# GBR — Digital Record Registration Platform

Backend (Supabase) and mobile app (Expo) for Global Best of Records (GBR) — a records registry for Asia and Africa.

- Spec: `docs/superpowers/specs/2026-10-04-gbr-mobile-design.md`
- Plans: `docs/superpowers/plans/`
- Mobile app: see `mobile/README.md`.
- Web Expert Portal: see `web/README.md`.

## Local backend

Requires OrbStack (or Docker Desktop) running.

```bash
supabase start      # boots local Postgres, Auth, Storage, Studio
supabase db reset   # applies migrations + seed.sql
supabase test db    # runs pgTAP tests in supabase/tests/database
```

Studio: http://127.0.0.1:54323

## Generated types

After any migration change:

```bash
npm run db:types
```

This rewrites `shared/database.types.ts`, used by Edge Functions and the mobile app.

## Database rules worth knowing

- Clients never change `applications.status`; call `transition_application(app, to, reason)`.
- `audit_log`, `evidence_versions`, `witness_statements`, `record_history`, `expert_reviews`, `committee_reviews` are insert-only.
- Staff roles only work with MFA (`aal2`).
- Placeholder categories, fees and rules are in `supabase/seed.sql` — replace with GBR's official data before launch.

## Edge Functions

Deno functions in `supabase/functions/<name>/` (`handler.ts` = logic with injected deps, `index.ts` = wiring). Shared code: `supabase/functions/_shared/`.

| Function | Caller | Purpose |
|---|---|---|
| `payment-create-checkout` | applicant | unfinished (Stripe, optional): Stripe Checkout session for the server-side fee |
| `stripe-webhook` | Stripe | unfinished (Stripe, optional): signature-checked, idempotent payment updates |
| `record-manage` | super admin (MFA) | correct a record (new certificate number and signed PDF, the old one revoked), cancel it, or generate a missing PDF |
| `certificate-url` | public | short-lived download URL of a published certificate |
| `verify` | public | registry lookup by Record ID, certificate number or holder name |
| `notify` | database trigger | e-mails new notifications once, in the user's language; also sends request e-mails and pushes |
| `account-delete` | applicant | self-service account deletion (see below) |

### Local setup

```bash
cp supabase/functions/.env.example supabase/functions/.env   # fill in test values
npm run cert:keys        # paste CERT_SIGNING_KEY / CERT_PUBLIC_KEY into .env
npm run fn:serve         # serves all functions on http://127.0.0.1:54321/functions/v1/<name>
npm run db:secrets       # optional: lets the notifications trigger call the local notify function
```

Stripe webhooks locally: `stripe listen --forward-to http://127.0.0.1:54321/functions/v1/stripe-webhook` and put the printed `whsec_…` into `STRIPE_WEBHOOK_SECRET`.

### Tests

```bash
supabase start && npm run db:reset
npm run fn:test          # unit + integration tests against the local stack (Stripe and e-mail are faked)
npm run fn:check         # type check
npm run db:reset && npm run db:test   # pgTAP; reset first, function tests leave rows behind
```

### CI and staging

GitHub Actions (`.github/workflows/ci.yml`) runs the database, function, web and mobile checks on every pull request and deploys every green `main` to staging (Supabase Free in Frankfurt + Cloudflare Pages). Setup, secrets and recovery: [docs/staging.md](docs/staging.md).

### Production

1. `supabase secrets set --env-file supabase/functions/.env` (live Stripe keys, Resend key, signing key, `APP_LINK_BASE`, `PORTAL_URL`).
2. `supabase functions deploy` (deploys every function with its `config.toml` settings).
3. Vault (Studio → Vault): `notify_url` = `https://<project-ref>.supabase.co/functions/v1/notify`, `retention_url` = `https://<project-ref>.supabase.co/functions/v1/retention` (daily retention job), `service_role_key` = the project's service-role key — the same value the functions receive as `SUPABASE_SERVICE_ROLE_KEY`.
4. Stripe dashboard webhook → `…/functions/v1/stripe-webhook`, events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`.
5. Publish `CERT_PUBLIC_KEY` (e.g. on the Verify page) so certificate signatures can be checked independently.

### Consent and retention (Kazakhstan, part A)

Consent is logged in `consents` against a policy version; publish a new version with the super-admin RPC `policy_version_publish(version, url, sha256)` (the newest `policy_versions` row is the current one, and a new version asks everyone to accept `pd_processing` again; a `public_registry` consent stays valid under any version until it is withdrawn). Without a current `pd_processing` consent, applicants cannot write profile data, organizations, applications, evidence, messages, witnesses, appeals or payments (database triggers plus the `requireConsent` check in the service-role functions) and staff roles stop working (`has_role`/`is_staff` are false). A witness gives consent on the invitation screen together with the statement. The holder name appears in the public registry only with an active `public_registry` consent (optional, set on submit or in the profile); otherwise the registry shows "name hidden" and the certificate PDF (which prints the name) is served by `certificate-url` only to the holder and to staff. Retention: a daily cron (02:30) calls the `retention` Edge Function, which removes the stored files and then runs `retention_apply`. Periods are the settings key `retention` (editable by a super admin; defaults `rejected_months` 12, `draft_months` 6, `ip_months` 12, `notifications_days` 90): files, messages and witness details of rejected or withdrawn cases (witness statements are anonymised), never-submitted drafts, old IP addresses and old notifications. Never deleted: certified records, certificates, payments, applications themselves, cases with an open appeal, the audit log rows. Applicant e-mails and the Stripe checkout carry the application number only, never the record title. The privacy-policy text is a placeholder (version `2026-10-17-draft`, `/privacy` page) and blocks launch until the lawyer's text replaces it; see `docs/superpowers/notes/2026-10-17-kz-part-a-handoff.md`.

### Account deletion — what is kept and why

`account-delete` removes never-submitted drafts (with their files) and the notification inbox, clears the profile (`full_name`, `phone`, `country_code`), changes the login e-mail to `deleted-<id>@deleted.invalid`, bans the auth user and signs out every session. It deliberately keeps submitted applications and their evidence, payments, witness statements, organizations, published records and certificates (account deletion withdraws all of the user's consents, so the holder name is hidden in the public registry from then on and shows as "name hidden") and the insert-only audit log, including earlier profile snapshots: they are the registry's legal and financial trail, and database foreign keys to `auth.users` prevent deleting the user row. The privacy policy must say this.

## IRWR import

Loads the 405 records of irwr-registry.com (IRWR-00001…IRWR-00413; the catalog skips some numbers) into `records`, keeping the IRWR number as `record_id`. Needs migration `20261020000100` (`photo_path`, `date_text`, bucket `record-photos`).

1. `supabase/import/irwr_records.sql` — records, categories (inactive `irwr-*`), legacy applications, certificate rows. Idempotent. Local: `npm run irwr:import`; hosted: `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/import/irwr_records.sql`.
2. `npm run irwr:photos` — copies the photos into the `record-photos` bucket (env `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`).
3. `npm run irwr:certificates` — builds and signs the certificate PDFs (env as for the `record-manage` function: `CERT_SIGNING_KEY`, `APP_LINK_BASE`, optional `CERT_LINK_BASE`, plus the Supabase keys). `npm run irwr:certificates -- --force` also rebuilds the existing PDFs under the same numbers, for example after `CERT_LINK_BASE` changes the QR target.

Data: `supabase/import/irwr_records.json`; exact dates in `irwr_dates.json` (`irwr` = stated by IRWR, `external` = checked elsewhere); records without an exact day keep IRWR's text in `date_text`. Regenerate the SQL with `node scripts/irwr-import-gen.mjs`.
