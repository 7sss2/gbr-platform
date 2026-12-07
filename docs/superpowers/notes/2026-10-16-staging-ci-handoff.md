# GBR handoff: Staging environment and CI

Branch `feat/staging-ci`, merged as PR #9 (`8e7d541`). Spec: `docs/superpowers/specs/2026-10-15-gbr-staging-ci-design.md`; plan: `docs/superpowers/plans/2026-10-15-gbr-staging-ci.md`; runbook: `docs/staging.md`.

## What was built

- `.github/workflows/ci.yml`: jobs `changes`, `db`, `web`, `mobile` on every pull request and push to `main`; `deploy-staging` on `main` only (migrations, functions, portal build, Cloudflare Pages, smoke checks).
- `.github/workflows/keepalive.yml`: a REST read on staging every 3 days so the Supabase Free project is not paused.
- `scripts/staging-bootstrap.ts` (one-time setup), `scripts/staging-smoke.ts` (post-deploy checks), helpers and Deno tests in `scripts/lib/`.
- `web/public/_redirects` and `_headers` for the SPA fallback and security headers on Cloudflare Pages.
- `docs/staging.md` and the README section "CI and staging".

## Staging

| What | Value |
|---|---|
| Portal | https://gbr-staging.pages.dev (Cloudflare Pages project `gbr-staging`) |
| Supabase | project `gbr-staging`, ref `xqbvgfircvcnkxhirpww`, Free plan, Frankfurt (`eu-central-1`), legacy `anon`/`service_role` keys |
| Stripe | test mode; webhook destination `gbr-staging` (snapshot payloads) to `.../functions/v1/stripe-webhook`, 6 events |
| GitHub | environment `staging`: 7 secrets and the variable `PORTAL_URL` |
| Data | reference data from `supabase/seed.sql` and one super admin; no demo data |

## Result of the first run (2026-10-16)

- `npm run staging:bootstrap` completed: 28 migrations and the seed, Vault secrets, 14 Edge Functions, Pages project, super admin created.
- First merge to `main`: `changes`, `db`, `web`, `mobile` and `deploy-staging` green; smoke checks passed on attempt 2 of 6 (Cloudflare serves a new deployment a few seconds late, as designed).
- Keepalive run by hand (Actions run 38945951047): green, the read returned one category row.
- Bug found at the first real run and fixed in `908e855`: `run()` in the bootstrap decoded `stdout` of commands that inherit it, so the script crashed after `supabase link`. Neither the unit tests nor the type check could see it because the script drives external CLIs.

## Rulings made during the work

- The `mobile` job runs `npx tsc --noEmit -p .` instead of `npm run lint`: `expo lint` was never configured (no ESLint config) and fails on the runner. ESLint setup is a separate follow-up.
- The DB password reaches the CLI through `SUPABASE_DB_PASSWORD`, not `--password`, so it never appears in `ps`.
- Empty template values (for example `RESEND_API_KEY=`) are not sent to `supabase secrets set`.
- `changes` is a required check: if it fails, the other three jobs are skipped and a skipped job counts as passed.
- Node 24 LTS, Deno 2.9, Supabase CLI 2.119.0, `wrangler@4.145.0`, `postgres@3.4.9` pinned.

## Known gaps and open items

- Branch protection on `main` is not enabled yet (Settings → Branches: require `changes`, `db`, `web`, `mobile`).
- The test secrets were shown in a chat transcript during setup: rotate them (Supabase access token and DB password, Cloudflare API token, Stripe secret key and webhook signing secret). After rotating, update the GitHub secrets and re-run `npm run staging:bootstrap`.
- Acceptance not done yet: sign in to the portal as the super admin and enrol MFA; submit an application in the mobile app pointed at staging; pay with the Stripe test card `4242 4242 4242 4242`; refund it in `/admin/payments`; check `withdrawn` and the refund in the Stripe test dashboard.
- No production environment, no backups, no uptime alerting beyond a red workflow, no PR previews, no E2E tests.
- The scheduled keepalive stops after 60 days without commits (GitHub disables schedules); re-enable it in Actions.
- `.wrangler/` (Cloudflare CLI cache) is not in `.gitignore`.
- Deferred minors from the final review: Vault delete and create are not in one transaction; the hidden password prompt mangles non-ASCII input and ignores 0x08 backspace; the docs do not say to re-run the bootstrap if Cloudflare assigns a different `pages.dev` name; the docs say Session pooler while `link` may write the transaction pooler (works with `prepare: false`); environment `staging` has no deployment-branch restriction; Cloudflare may warn about `/* /index.html 200` in `_redirects`.
