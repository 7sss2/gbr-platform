# CI and staging

Design: `docs/superpowers/specs/2026-10-15-gbr-staging-ci-design.md`.

## 1. What runs where

| When | Workflow / job | What it does |
|---|---|---|
| Pull request to `main` | `CI` → `db`, `web`, `mobile` | Tests. A job whose files did not change is skipped (counts as passed). |
| Push to `main` | `CI` → `db`, `web`, `mobile` | Tests only. Nothing is deployed. |
| Actions → CI → Run workflow on `main` | `CI` → `db`, `web`, `mobile`, then `deploy-staging` | Tests, then `supabase db push` → `supabase functions deploy` → portal build + Cloudflare Pages → smoke checks. |
| Every 3 days, or Run workflow | `Keep staging awake` | One read from staging so Supabase Free does not pause the project. |

- `deploy-staging` runs only through Run workflow: staging is the temporary production source, so a merge to `main` does not change it. Deploy by hand when the change is ready.
- `db`: `supabase start` → `db:lint` → `db:test` (pgTAP) → generated types are up to date → `fn:check` → `fn:test` → `scripts:test`.
- `web`: typecheck → Vitest → build. `mobile`: `tsc --noEmit` → Jest.
- Staging: portal at the GitHub variable `PORTAL_URL` (e.g. `https://gbr-staging.pages.dev`), API at `https://<ref>.supabase.co`. Supabase project `gbr-staging`, Free plan, Frankfurt.
- CI only holds what it needs to deploy (section 2, step 6). Function secrets (Resend, signing key, optional Stripe) live only in Supabase.

## 2. First-time setup — by you

Claude never types these passwords, tokens or keys; keep each in your password manager.

1. **Supabase.** Create an account and a Free organization → New project `gbr-staging`, region **Central EU (Frankfurt)**; save the database password. Settings → API Keys: make sure the **legacy** `anon` and `service_role` keys are enabled (GBR uses them, as locally). Account → Access Tokens → new token for the CLI.
2. **Cloudflare.** Create an account. My Profile → API Tokens → Create Token → custom: permission **Account · Cloudflare Pages · Edit**, nothing else. Note the **Account ID** (Workers & Pages → right column).
3. **Stripe (test mode) — unfinished, optional.** The Stripe functions are kept for later and nothing in the app calls them yet; you may skip this step. Developers → API keys: the secret key `sk_test_…`. Developers → Webhooks → Add endpoint `https://<ref>.supabase.co/functions/v1/stripe-webhook` with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `refund.failed`; copy its signing secret `whsec_…`.
4. **Function secrets file.**
   ```bash
   cp supabase/functions/.env.staging.example supabase/functions/.env.staging
   ```
   ```bash
   npm run cert:keys
   ```
   Fill `supabase/functions/.env.staging`: `APP_LINK_BASE` and `PORTAL_URL` = the portal origin (no trailing slash); Stripe values from step 3 and `CHECKOUT_SUCCESS_URL`/`CHECKOUT_CANCEL_URL` only if you did that step (optional); `REQUESTS_INBOX_EMAIL` = the staff inbox that receives new record requests (empty = the inbox e-mail is skipped and logged); the new `CERT_SIGNING_KEY`/`CERT_PUBLIC_KEY` pair (not the local one); `RESEND_API_KEY` and `EMAIL_FROM` are required for request e-mails to be sent (with `RESEND_API_KEY` empty nothing is sent and e-mails are only logged; without a verified domain Resend only delivers to the Resend account owner); if you set the key, `EMAIL_FROM` is required.
5. **Supabase → Authentication.** URL Configuration: Site URL = the portal origin; Redirect URLs: `<portal>/**` and `gbr://**`. Sign In / Providers → Email: **Confirm email ON**; e-mail OTP expiration **86400** seconds (staff invitations live 24 h).
6. **GitHub environment `staging`.** Each `gh secret set` asks for the value and does not echo it:
   ```bash
   gh api -X PUT repos/7sss2/GBR/environments/staging
   ```
   ```bash
   gh secret set SUPABASE_ACCESS_TOKEN --env staging
   ```
   ```bash
   gh secret set SUPABASE_PROJECT_REF --env staging
   ```
   ```bash
   gh secret set SUPABASE_DB_PASSWORD --env staging
   ```
   ```bash
   gh secret set CLOUDFLARE_API_TOKEN --env staging
   ```
   ```bash
   gh secret set CLOUDFLARE_ACCOUNT_ID --env staging
   ```
   ```bash
   gh secret set VITE_SUPABASE_URL --env staging
   ```
   ```bash
   gh secret set VITE_SUPABASE_ANON_KEY --env staging
   ```
   ```bash
   gh variable set PORTAL_URL --env staging --body https://gbr-staging.pages.dev
   ```
   `VITE_SUPABASE_URL` = `https://<ref>.supabase.co`, `VITE_SUPABASE_ANON_KEY` = the legacy `anon` key. If Cloudflare gives the project a different `*.pages.dev` address (step 3 below prints it), set `PORTAL_URL` and the portal values of steps 4–5 to that address.

## 3. Bootstrap

Export the five values in the current terminal only (`read -s` does not echo):

```bash
read -s SUPABASE_ACCESS_TOKEN && export SUPABASE_ACCESS_TOKEN
```
```bash
read -s SUPABASE_DB_PASSWORD && export SUPABASE_DB_PASSWORD
```
```bash
read -s CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
```
```bash
export SUPABASE_PROJECT_REF=<ref> CLOUDFLARE_ACCOUNT_ID=<account id>
```
```bash
npm run staging:bootstrap
```

It checks `.env.staging` first and stops before changing anything if a value is missing or wrong. Then: `supabase link` → `db push --include-seed` (reference data, once) → Vault `notify_url`/`retention_url`/`service_role_key` → `supabase secrets set` → `functions deploy` → Cloudflare Pages project `gbr-staging` → asks for the super admin e-mail and password (typed by you, not shown) and grants `super_admin`. Re-running is safe.

**Retention and consent (KZ part A).** The bootstrap also stores the Vault secret `retention_url` (`https://<ref>.supabase.co/functions/v1/retention`; locally `scripts/local-secrets.sh` does the same) and deploys the `retention` function with the others; the daily cron `retention_dispatch` does nothing but log a warning (`retention_dispatch skipped: Vault secret … is missing`) while `retention_url` or `service_role_key` is missing. Before the first real run, preview what it would remove with `select * from retention_due_files();` in the SQL editor (or as the service role). A staging project created before this work needs `retention_url` added: re-run the bootstrap, or insert it in Studio → Vault. `db push --include-seed` seeds the `retention` settings row and a **placeholder** policy version `2026-10-17-draft` (url `<PORTAL>/privacy`, sha256 `draft`), so consent can be accepted right after the first bootstrap. The seed runs only once, so a project bootstrapped earlier had no `policy_versions` row; migration `20261017000700_policy_placeholder.sql` inserts the same placeholder when the table is empty, so `db push` alone fixes it (without any version nobody could consent, and `policy_version_publish` could not work either: it needs a super admin, and `has_role` needs a current consent). Replace the placeholder with the lawyer's text before launch: the super admin first accepts the placeholder on the portal's consent screen, then calls `select public.policy_version_publish('<version>', '<url>', '<sha256>')` in a session with their JWT; everyone, the super admin included, then accepts the new version. The smoke checks (portal routing, anonymous `verify`) do not touch consent or retention and still apply unchanged. If it cannot find the database URL, set `SUPABASE_DB_URL` to the **Session pooler** URI from Dashboard → Connect.

Then deploy the portal: GitHub → Actions → CI → Run workflow → `main`. Sign in to the portal as the super admin and enrol MFA.

## 4. Branch protection

GitHub → Settings → Branches → Add rule for `main`: Require status checks to pass → `changes`, `db`, `web`, `mobile` (`changes` too: if it fails, the other three are skipped, and a skipped job counts as passed); Require branches to be up to date.

## 5. Mobile app against staging

In `mobile/.env.local` (git-ignored, overrides `mobile/.env`):

```
EXPO_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<legacy anon key>
EXPO_PUBLIC_LINK_BASE=<portal origin>
```

Then `cd mobile && npx expo start`. Remove the file to go back to the local stack.

## 6. When things go wrong

| Symptom | Cause | What to do |
|---|---|---|
| A test job is red | a real failure | fix in the PR; nothing was deployed |
| `deploy-staging` red at "Check the staging environment" | a secret or `PORTAL_URL` missing | add it (section 2, step 6), re-run |
| Red at "Database migrations" | migration fails on staging | fix with a new migration; functions and portal stay on the previous version |
| Red at "Edge Functions" after migrations | new schema, old functions | fix and re-run the workflow |
| Red at "Deploy portal" or "Smoke checks" | backend new, portal old or broken | read the smoke output, fix, re-run |
| `Keep staging awake` red / portal shows network errors | the Free project was paused | Supabase Dashboard → project → **Restore**, then Actions → CI → Run workflow on `main` |
| Scheduled keepalive stopped running | GitHub disables schedules after 60 days without commits | Actions → Keep staging awake → Enable workflow |

Check by hand at any time:

```bash
npm run staging:smoke -- <portal-url> https://<ref>.supabase.co <anon-key>
```

## Site rebuild and content backup

- **`CERT_LINK_BASE`** is only for the QR code on certificates: `{CERT_LINK_BASE}/r/{record_id}`. It falls back to `APP_LINK_BASE`, which still builds applicant links. Set it to the public site origin, then rebuild the PDFs of the imported records so their QR codes point there: `npm run irwr:certificates -- --force` (same numbers and signature, new QR). A secret set on Supabase does not reach this script: pass `CERT_LINK_BASE` in its environment.

- **Site deploy path.** GitHub Actions is the only builder of the public site: the workflow `deploy.yml` in the site repository runs on Run workflow, on push to `main` and daily, then tests, then `wrangler pages deploy`. There are no Cloudflare deploy hooks. A failed test keeps the live site as it is, and GitHub e-mails the failure.
- **`SITE_GITHUB_REPO` and `SITE_DISPATCH_TOKEN`** are function secrets. The `site-rebuild` function (super admin with MFA, 30 calls an hour) POSTs `{"ref":"main"}` to `https://api.github.com/repos/{SITE_GITHUB_REPO}/actions/workflows/deploy.yml/dispatches` after the panel saves news, a record or a category. `SITE_GITHUB_REPO` is `owner/name`. `SITE_DISPATCH_TOKEN` is a fine-grained token with one permission, **Actions: write**, on the site repository only. Set them in `.env.staging`, or with `supabase secrets set SITE_GITHUB_REPO=<owner/name> SITE_DISPATCH_TOKEN=<token> --project-ref "$SUPABASE_PROJECT_REF"`. With either one empty, the function answers 503 `SITE_HOOK_NOT_CONFIGURED` and the panel shows nothing. GitHub's 204 means a build was **queued**, so the panel says "update queued", not "updated"; a failed dispatch shows a warning and keeps the save. Saves in a burst coalesce: a new run cancels the run in progress (concurrency group `site-deploy`).
- **Consent withdrawal reaches the site on the next build.** A holder who withdraws consent to the public registry leaves `public_records` at once, but the static pages keep the name until the next build: at the latest the daily run of `deploy.yml`, or sooner through Run workflow. For an urgent removal, run it by hand.
- **`Content backup`** (`.github/workflows/content-backup.yml`) runs daily and keeps `content-backup.sql.age` as an artifact for 30 days. It is a `pg_dump` of the data of the `public` schema, encrypted with `age` before upload, so GitHub holds only ciphertext. The private key stays with the owner, outside GitHub.
  - Setup: run `age-keygen -o gbr-backup.key` once and keep the file in the password manager. Put its public key (`age1…`) in the secret `BACKUP_AGE_RECIPIENT` of the GitHub environment `staging`, beside `SUPABASE_DB_URL` (a connection string reachable from GitHub runners). The workflow fails if either is empty.
  - Scope: the `public` schema only. `auth.users` and Storage files are not in it, so accounts must exist or be recreated, and files must be restored from Supabase.
  - Restore into an empty database that has the migrations applied. Download the artifact, then:

    ```bash
    age -d -i gbr-backup.key content-backup.sql.age > content-backup.sql
    TRUNCATE=$(psql "$DB_URL" -At -c "select 'truncate ' || string_agg(format('%I.%I', schemaname, tablename), ', ') from pg_tables where schemaname = 'public'")
    psql "$DB_URL" -v ON_ERROR_STOP=1 --single-transaction -c "set session_replication_role = replica" -c "$TRUNCATE" -f content-backup.sql
    ```

    All of it is one transaction, so a failure changes nothing. The truncate removes the rows the migrations seed, so the dump can load them. `session_replication_role = replica` turns triggers and foreign key checks off, which lets the truncate pass the tables that refuse changes and lets the load ignore the table order and the missing `auth.users` rows. Delete the decrypted file afterwards.

## After merge: delete the removed functions on staging

The submission, witness and decision functions no longer exist in the code, but they stay deployed on staging until deleted. Run once after the merge (do not run before):

```bash
supabase functions delete precheck --project-ref "$SUPABASE_PROJECT_REF"
supabase functions delete evidence-finalize --project-ref "$SUPABASE_PROJECT_REF"
supabase functions delete witness-invite --project-ref "$SUPABASE_PROJECT_REF"
supabase functions delete witness-confirm --project-ref "$SUPABASE_PROJECT_REF"
supabase functions delete decide --project-ref "$SUPABASE_PROJECT_REF"
```
