# GBR — Staging environment and CI (design)

Date: 2026-10-15. Builds on everything merged up to PR #8 (`109cb0f`). Scope was agreed in the brainstorming session of 2026-10-15. Production and a custom domain are out of scope; this design must not block adding them later (a second GitHub Environment and Supabase project, same workflows).

## 1. Goal and scope

Every pull request is checked automatically, and every merge to `main` that passes the checks is deployed to a hosted staging environment: Supabase project + Edge Functions + the web portal on Cloudflare Pages. Staging is where the pilot flows are tried for real, starting with a live Stripe test-mode refund (the open follow-up from 2b-2b).

Today: no `.github/`, no hosted Supabase project, no web hosting; all four test suites (pgTAP, Deno, web Vitest, mobile Jest) run only on a laptop.

Decisions:

- **Free tiers only.** Supabase Free (project pauses after 7 days without activity, no backups), Cloudflare Pages Free (commercial use allowed, unlimited bandwidth), GitHub Actions for a private repo (2000 min/month).
- **Supabase region:** Frankfurt (`eu-central-1`).
- **Web host:** Cloudflare Pages, deployed from GitHub Actions (not Cloudflare's Git integration), so the portal is deployed only after the tests pass and the migrations are applied.
- **No custom domain yet:** the portal lives at a `*.pages.dev` address (`https://gbr-staging.pages.dev` unless Cloudflare adds a suffix), kept in the GitHub Environment variable `PORTAL_URL`.
- **No PR preview deployments:** a preview would talk to the staging database, which does not have the PR's migrations yet.
- **Staging data:** reference data from `supabase/seed.sql` and one real super admin. No demo data and no `demo:staff` accounts (their passwords are well known).
- **Function secrets live only in Supabase**, set once by a bootstrap script from a git-ignored file. CI holds only what it needs to deploy.

**Out of scope:** production; a custom domain; PR previews; uptime monitoring and alerting beyond a red workflow; Playwright E2E; mobile builds (EAS, plan 3d); database backups; automated rollback.

## 2. Architecture

```
pull request ──► ci.yml: db ─┐
                         web ─┼─ all green
                      mobile ─┘
push to main ──► ci.yml: db, web, mobile ──► deploy-staging (environment "staging", concurrency "staging")
                                               1. supabase db push
                                               2. supabase functions deploy
                                               3. vite build + wrangler pages deploy ──► gbr-staging.pages.dev
                                               4. smoke checks
schedule (every 3 days) ──► keepalive.yml ──► one REST read on staging (keeps the Free project awake)
once, by hand ──► scripts/staging-bootstrap.ts (link, push, seed, Vault, function secrets, first deploy, Pages project, super admin)
```

## 3. `.github/workflows/ci.yml` — checks

Triggers: `pull_request` to `main`, `push` to `main`, `workflow_dispatch`.

Pinned tool versions (bumped deliberately, in their own commit): Node 24 LTS (vitest 5 and jsdom 30 need ≥ 22.12; react-native 0.86 lists 24), Deno 2.9.x, Supabase CLI 2.119.x. npm caches keyed on each `package-lock.json`; Deno cache keyed on `supabase/functions/deno.lock`. Supabase Docker images are not cached.

Three jobs, in parallel:

| Job | Steps |
|---|---|
| `db` | install Supabase CLI and Deno → `supabase start` (migrations + seed) → `npm run db:lint` → `npm run db:test` (pgTAP, on the fresh database) → types check: `supabase gen types typescript --local --schema public` must equal `shared/database.types.ts` and `supabase/functions/_shared/database.types.ts` → `npm run fn:check` → `npm run fn:test` → `npm run scripts:test` |
| `web` | `npm ci` (in `web/`) → `npm run typecheck` → `npm test` → `npm run build` (with placeholder `VITE_` values) |
| `mobile` | `npm ci` (in `mobile/`) → `npx tsc --noEmit` → `npm test` (`expo lint` was never configured; ESLint setup is a separate task) |

- pgTAP runs before the Deno tests: `db:test` passes only on a clean database, and the Deno tests leave users and rows behind.
- Path filters on `pull_request` only: `db` runs on changes under `supabase/`, `scripts/`, `shared/`, root `package.json`, the workflow; `web` on `web/`, `shared/`, the workflow; `mobile` on `mobile/`, `shared/`, the workflow. A skipped job must still report success, so that it can be a required check (job-level `if` on a paths-filter output, not workflow-level `paths:`). On `push` and `workflow_dispatch` every job runs.
- No secrets: Stripe is faked in tests, e-mail is off with an empty `RESEND_API_KEY`.
- Branch protection on `main` (set by the user in GitHub settings, steps in `docs/staging.md`): `changes`, `db`, `web`, `mobile` required (`changes` too, so a failed path filter cannot turn the test jobs into passing skips).

Budget: about 10 billed minutes per full run, about 150 full runs a month inside the free 2000.

## 4. Deploy job `deploy-staging` (in `ci.yml`)

Runs on `push` to `main` and `workflow_dispatch`, `needs: [db, web, mobile]`, `environment: staging`, `concurrency: { group: staging, cancel-in-progress: false }`. Steps, each stopping the job on failure:

1. **Database:** `supabase link --project-ref $SUPABASE_PROJECT_REF` → `supabase db push` (only new files in `supabase/migrations/`; the seed is never applied by CI).
2. **Edge Functions:** `supabase functions deploy` — all functions, with `verify_jwt` and the import map from `config.toml`.
3. **Web:** `npm ci` + `vite build` in `web/` with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` of staging → `wrangler pages deploy web/dist --project-name gbr-staging --branch main` (pinned `wrangler` version via `npx`).
4. **Smoke checks** (`scripts/staging-smoke.ts <portal-url> <supabase-url> <anon-key>`, Deno, checks in `scripts/lib/smoke.ts`; 6 attempts 10 s apart because Cloudflare serves a new deployment a few seconds after the upload; also `npm run staging:smoke`):
   - `GET /` → 200;
   - `GET /admin/records` → 200 with the same `index.html` (SPA fallback);
   - response headers contain `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`;
   - `GET <supabase-url>/functions/v1/verify?q=GBR-SMOKE-NOT-A-RECORD` → 404 with `RECORD_NOT_FOUND` (function deployed, database reachable).

Order database → functions → web means the portal never runs ahead of the schema. Migrations are forward-only; a failed staging migration is fixed by a new migration.

New files in `web/public/` (copied to `dist/` by Vite):

- `_redirects`: `/* /index.html 200`.
- `_headers`: for `/*` — `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`.

GitHub Environment `staging` secrets:

| Secret | Used for |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | Supabase CLI login |
| `SUPABASE_PROJECT_REF` | `link` |
| `SUPABASE_DB_PASSWORD` | `db push` |
| `CLOUDFLARE_API_TOKEN` | `wrangler` (scope: Cloudflare Pages — Edit only) |
| `CLOUDFLARE_ACCOUNT_ID` | `wrangler` |
| `VITE_SUPABASE_URL` | web build, smoke, keepalive |
| `VITE_SUPABASE_ANON_KEY` | web build, smoke, keepalive (public, kept here so all staging values sit together) |
| `PORTAL_URL` (variable, not secret) | environment URL, smoke |

## 5. `.github/workflows/keepalive.yml`

`schedule: cron '0 6 */3 * *'` and `workflow_dispatch`, `environment: staging`. One request: `GET $VITE_SUPABASE_URL/rest/v1/record_categories?select=id&limit=1` with the anon key; fails on a non-2xx status (a paused project shows up as a red run).

GitHub disables scheduled workflows after 60 days without commits. If the project pauses anyway: Supabase dashboard → Restore, then re-run the deploy with `workflow_dispatch`. Written down in `docs/staging.md`.

## 6. First-time setup

### 6.1 By the user (accounts, passwords and keys are never entered by Claude)

1. Supabase: account → organization (Free) → project `gbr-staging`, region Frankfurt; store the database password in a password manager; create a personal access token; Settings → API Keys: legacy `anon`/`service_role` keys enabled.
2. Cloudflare: account; API token with "Cloudflare Pages — Edit" only; note the account ID.
3. Stripe test mode: secret key `sk_test_…`; webhook endpoint `https://<ref>.supabase.co/functions/v1/stripe-webhook` with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `refund.failed`; its signing secret `whsec_…`.
4. Fill `supabase/functions/.env.staging` from `.env.staging.example` (git-ignored). New Ed25519 signing keys for staging from `npm run cert:keys` — not the local ones.
5. Supabase dashboard → Authentication: Site URL `https://gbr-staging.pages.dev`; Redirect URLs `https://gbr-staging.pages.dev/**`, `gbr://**`; Confirm email ON; e-mail OTP expiry 86400 s.
6. GitHub: Environment `staging`, the variable `PORTAL_URL` and its seven secrets via `gh secret set <NAME> --env staging` (commands listed in `docs/staging.md`; the user pastes the values); branch protection on `main`.

### 6.2 `scripts/staging-bootstrap.ts` (`npm run staging:bootstrap`; run once by the user, idempotent)

Reads `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, `CLOUDFLARE_ACCOUNT_ID` from the environment and function secrets from `supabase/functions/.env.staging`; refuses to run if that file is missing or has an empty required value (`APP_LINK_BASE`, `PORTAL_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `CHECKOUT_SUCCESS_URL`, `CHECKOUT_CANCEL_URL`, `CERT_SIGNING_KEY`). Steps:

1. `supabase link` → `supabase db push`.
2. Seed once: `supabase db push --include-seed` (the CLI records applied seed files and does not apply them twice).
3. Vault: replace `notify_url` (`https://<ref>.supabase.co/functions/v1/notify`) and `service_role_key` (read with `supabase projects api-keys`) — the same SQL as `scripts/local-secrets.sh`, sent with `npm:postgres` over the session pooler URL written by `supabase link` (override: `SUPABASE_DB_URL`). The project must have the legacy JWT `anon`/`service_role` keys enabled.
4. `supabase secrets set --env-file supabase/functions/.env.staging` → `supabase functions deploy`.
5. `wrangler pages project create gbr-staging --production-branch main` (skipped if it exists).
6. Super admin: asks for an e-mail and a password (typed by the user, `read -s`), creates a confirmed auth user through the Admin API (or reuses an existing one), grants `super_admin` in `staff_roles`. MFA is enrolled at the first portal sign-in.

The first web deploy comes from CI (`workflow_dispatch` or the next merge).

**E-mail on staging:** `RESEND_API_KEY` may stay empty (no mail is sent; notifications still appear in the app). Without a verified domain Resend delivers only to the Resend account owner's address; that is enough to read the e-mails on staging. The choice is made during setup and does not change the design.

## 7. Errors and failure modes

| Failure | Effect | Recovery |
|---|---|---|
| Test job red | no deploy | fix in a PR |
| `db push` fails | functions and web stay on the previous version | new migration |
| Functions deploy fails after `db push` | new schema, old functions | fix and re-run the deploy |
| Pages deploy or smoke fails | backend new, portal old or broken | fix and re-run |
| Project paused | keepalive red, portal shows network errors | Restore in dashboard, re-run deploy |
| Missing secret | job fails at the first step that needs it, with the secret name | add the secret |

## 8. Testing

- Smoke checks (`scripts/lib/smoke.ts`), the `.env.staging` checks (`scripts/lib/staging-env.ts`) and the super admin helper (`scripts/lib/super-admin.ts`, against the local stack) have Deno tests run by `npm run scripts:test`; the bootstrap's orchestration of external CLIs is checked by running it against staging during setup.
- The workflows are verified by real runs: one PR that changes only docs (all jobs skip and report success), one PR touching `web/` (only `web` runs), the first push to `main` (all jobs + deploy + smoke green).
- Known unknowns, fixed during implementation: whether all 498 pgTAP tests and the mobile Jest suite (React Compiler) pass on a clean `ubuntu-latest` runner; whether `supabase start` fits the runner's memory with every service enabled (if not, exclude unused services such as `studio`, `inbucket`, `imgproxy` in CI with `-x`).
- Acceptance: a live Stripe test-mode payment and refund on staging, from the mobile app (pointed at staging) and the portal, recorded in the handoff note.

## 9. Documentation

- `docs/staging.md`: what runs where, first-time setup (6.1 + 6.2), `gh secret set` commands, branch protection steps, restore after a pause, how to point the mobile app at staging.
- `supabase/functions/.env.staging.example` and `.gitignore` entry for `.env.staging`.
- Root `README.md`: a short "CI and staging" section linking `docs/staging.md`; the "Production" section stays.
- Handoff note `docs/superpowers/notes/2026-10-15-staging-ci-handoff.md`; copies of `docs/staging.md` and `.env.staging.example` to `~/Desktop/VSC Settings/GBR/`; `PROJECTS.md` updated.
