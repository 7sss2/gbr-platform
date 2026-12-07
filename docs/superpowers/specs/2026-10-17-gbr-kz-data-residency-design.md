# GBR — Kazakhstan data residency (design)

Date: 2026-10-17. Builds on everything merged up to the staging/CI work (`docs/superpowers/specs/2026-10-15-gbr-staging-ci-design.md`, handoff `docs/superpowers/notes/2026-10-16-staging-ci-handoff.md`). Decisions were agreed in the session of 2026-10-17. This is not legal advice: the points marked **lawyer** must be confirmed before launch.

## 1. Why

The Law of the Republic of Kazakhstan "On personal data and their protection" requires personal data of Kazakhstan citizens to be stored in a database located in Kazakhstan. GBR will have both Kazakhstan and foreign users, and stores names, phones, e-mails, witness statements, evidence files (photos, video, documents), IP addresses and a public registry of record holders. Supabase Cloud has no Kazakhstan region (staging today runs in Frankfurt), so production cannot run there.

Personal data in the current schema:

| Where | What |
|---|---|
| `auth.users` | e-mail, password hash, sign-in metadata |
| `profiles` | `full_name`, `phone`, `country_code` |
| `organizations` | name, registration number |
| `witnesses`, `witness_statements` | third parties: name, e-mail, phone, statement text, IP |
| `evidence_*` + Storage bucket `evidence` | uploaded files, which may show people |
| `records`, `certificates` | holder name; public through the `verify` function (`holder_name`) |
| `messages`, `notifications` | correspondence with the applicant |
| `audit_log` | `ip` |

## 2. Goals, non-goals, anti-goals

Goals:

- All personal data at rest (database, files, backups) is physically in Kazakhstan, for every user, Kazakh or foreign.
- Consent to processing is recorded per person and per policy version, and can be withdrawn.
- Personal data is not kept longer than its purpose needs; cleanup is automatic.
- What leaves Kazakhstan (Stripe, Resend) is the minimum needed, and the user is told about it.
- Staging runs the same stack as production, so a deploy that works on staging works on production.

Non-goals: two data regions; leaving Supabase; local acquiring (Kaspi, Halyk); Kubernetes; database replicas or high availability; GDPR work beyond what the consent log and retention give for free.

Anti-goals (a failure even if everything runs):

- Personal data readable outside Kazakhstan in transit or at rest: a TLS-terminating proxy abroad, backups or logs shipped to a foreign service, error trackers receiving request bodies.
- A database port, SSH or Supabase Studio reachable from the internet.
- Backups that were never restored.

## 3. Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Data location | One Supabase instance in Kazakhstan serves all users |
| 2 | Current state | No real data anywhere; production is built from scratch, nothing is migrated |
| 3 | Staging | Moves to the same self-hosted stack in Kazakhstan; the Frankfurt project keeps running until the switch, then is deleted |
| 4 | Stack | Self-hosted Supabase from the official `docker compose` on a Linux VPS |
| 5 | Files | Supabase Storage with the S3 backend, on S3-compatible object storage of the Kazakhstan provider |
| 6 | Backups | Continuous WAL archiving + daily base backup (pgBackRest or WAL-G) to S3 in Kazakhstan, point-in-time recovery |
| 7 | Deploy | A self-hosted GitHub Actions runner inside the provider's private network; test jobs stay on GitHub-hosted runners |
| 8 | Portal and API | Portal stays on Cloudflare Pages (static, no personal data). The API domain is DNS-only, TLS terminates on the VPS in Kazakhstan |
| 9 | Stripe, Resend | Kept. Cross-border transfer is named in the consent and the privacy policy; e-mails carry the minimum (5.3) |
| 10 | Consent | A consent log with policy versions (5.1) |
| 11 | Retention | By outcome of the application, enforced by `pg_cron` (5.2) |
| 12 | Operations | Run by the owner: one production VPS, one smaller staging VPS, written restore runbook, uptime alerts |
| 13 | Provider | Chosen from a comparison of PS Cloud, Yandex Cloud (Kazakhstan region), Kazteleport, Hoster.kz (separate document) |
| 14 | Order | Next stage of work. Part A (code, provider-independent) starts now; Part B (infrastructure) after the provider is chosen |
| 15 | Public registry consent | Optional at submission; without it the record is public with "name hidden" (5.1) |

## 4. Architecture

```
browser / mobile app
   │  static portal                         API (DNS-only, TLS in KZ)
   ▼                                         ▼
Cloudflare Pages (gbr portal)      api.<domain> ──► VPS (KZ): Caddy :443
                                                       └─► Kong ─► Auth, REST, Storage, Realtime, Edge Runtime
                                                                     │            │
                                                                  Postgres     S3 (KZ): bucket evidence
                                                                     │
                                                       WAL + base backups ──► S3 (KZ): bucket backups
outbound only: Stripe API, Resend API/SMTP
```

- One VPS per environment, same compose files, different `.env`. Staging may be smaller.
- Only 443 (and 80 for the ACME challenge) is open to the internet. Postgres, Studio, the Kong admin API and SSH are reachable only from the private network (runner) or through an SSH tunnel/VPN by the owner.
- Local development is unchanged: `supabase start` and the existing tests.

## 5. Part A — code changes (provider-independent, start now)

### 5.1 Consent log

New tables (migration, RLS on):

- `policy_versions(version text pk, published_at, url, sha256)`: versions of the privacy policy only. A new version is a new row; texts live at a public URL on the portal. The competition rules keep their existing mechanism (`rule_versions`, `rules_accepted_at`); there is no separate "terms" consent. *My call.*
- `consents(id, subject_kind 'user'|'witness', user_id, witness_id, purpose, policy_version, granted_at, ip, user_agent, withdrawn_at)`. Written only through RPCs (`consent_give`, `consent_withdraw`) and `witness-confirm`; `granted_at` and `ip` come from the server (`now()`, `request_ip()`), never from the client.

Purposes: `pd_processing` (includes the cross-border transfer to Stripe and Resend, named in the text), `public_registry` (holder name shown publicly).

How sign-up works with consent (*my call*, follows from how profiles are created today: the `handle_new_user()` trigger inserts the `profiles` row inside GoTrue at `signUp`, and `staff-invite` creates staff users server-side, so neither can be blocked or see the client IP):

- `signUp` sends no personal data except the e-mail Auth needs: `full_name` is no longer passed in user metadata, the trigger creates an empty profile as before.
- Right after the first sign-in the app and the portal show the consent screen and call `consent_give('pd_processing', <current version>)`. `request_ip()` works there because the call goes through PostgREST.
- The database refuses, until a current `pd_processing` consent exists: updates of `full_name`/`phone`/`country_code` in `profiles`, insert into `organizations`, insert of an application, and every applicant write RPC. Staff decisions (`decide`, `record-manage`, staff RPCs) need the staff member's own current consent the same way. A shared helper `has_current_consent(uid)` is used by RLS policies and RPCs.
- **Witness:** on the witness screen, before the statement is sent; replaces the information line `witnessScreen.privacy`. `witness-confirm` writes the consent row (IP from the request it already records) and refuses without it.
- **Public registry:** asked at submission, together with the existing rules/declaration acceptance, and **optional**. Declining does not block the submission.
- **New policy version:** "current" means the latest `policy_versions` row. With an older version the user can sign in and read, but every write above is refused by the database (not only hidden in the UI) until they accept again.

Public registry without consent (decided by the owner): the record is public and verifiable by number, but `verify`, the public record page and the registry search show "name hidden" instead of `holder_name`, and the search no longer matches on `holder_name` for such records (today it does, `20261004000900_records.sql:279`). The PDF certificate given to the holder keeps the name. The same applies when the consent is withdrawn later. The consent belongs to the applicant who submitted; when `holder_name` is an organization (snapshot on submit), the organization owner's consent counts.

Withdrawal of `pd_processing` → the existing `account-delete` flow (anonymise and lock).

### 5.2 Retention

Periods live in the existing `settings` table so they can be changed without a migration. Defaults are my call, **lawyer** to confirm:

| Data | Rule | Default |
|---|---|---|
| Approved / certified applications, their evidence and witnesses | Kept while the record exists in the registry; this includes approved-but-not-yet-certified and revoked records (revocation is part of the public history, the certificate check shows it). *My call.* | — |
| Open applications (`submitted` … `committee_review`, `appeal`) | Not cleaned automatically: they are active cases; a case stuck for long is a staff matter, not retention. *My call.* | — |
| Rejected or withdrawn applications | After the period, counted from the final status and only if no appeal is open: evidence files deleted from Storage, witnesses anonymised (name, e-mail, phone, statement text), messages deleted; the application row, payments and audit rows stay | 12 months |
| Drafts not touched | Deleted with their files (same code path as in `account-delete`) | 6 months |
| `audit_log.ip`, `consents.ip`, witness statement IP | Set to null | 12 months |
| `notifications` | Deleted | 90 days |

One `pg_cron` job, daily, calling a `security definer` function per rule. File deletion goes through the existing Edge Function path (Storage API), not by deleting rows in `storage.objects`. Every run writes one `audit_log` row with counts. Payments and audit rows are never deleted: they are the registry's legal trail (same reasoning as `account-delete`).

### 5.3 E-mail minimisation

In `supabase/functions/_shared/email-templates.ts`:

- Applicant e-mails (status, payment, message, evidence due, refund): only the application number and a link to the app; `record_title` removed (titles often contain names).
- Witness invite keeps `applicant_name` and `record_title`: without them the witness cannot decide. *My call.*
- Staff e-mails unchanged (staff are inside the operator).
- Stripe Checkout keeps `customerEmail` (needed for receipts); no names or titles in Stripe metadata or descriptions.

### 5.4 Privacy policy pages

Portal routes for the privacy policy and terms, in every language the app supports, showing the version from `policy_versions`. The text itself comes from the lawyer; the build ships a placeholder marked as such, and launch is blocked until it is replaced.

## 6. Part B — infrastructure in Kazakhstan (after the provider is chosen)

### 6.1 Provider requirements

VPS and S3-compatible object storage in a Kazakhstan data centre from one provider; isolated private networks per environment (one for staging, one for production); daily VPS snapshots (extra safety, not the backup); a data processing agreement; payment possible from the owner's entity. Compared in a separate document; the result is recorded here.

### 6.2 Server layout

- Ubuntu LTS, unattended security updates, firewall (only 80/443 public), SSH by key only and only from the private network.
- `/opt/gbr/` holds the Supabase compose files pinned to a release, our `docker-compose.override.yml`, `.env` (secrets, root-only), `volumes/functions/` (our Edge Functions).
- Caddy in front of Kong for TLS (Let's Encrypt) on `api.<domain>`; Studio bound to localhost only.
- Configuration that `config.toml` gives the CLI locally is set through compose environment instead: Auth site URL and redirect URLs (portal URL, `gbr://**`), confirm e-mail ON, OTP expiry 86400 s, MFA, JWT expiry; SMTP for Auth e-mails through Resend SMTP (decision 9); Storage `STORAGE_BACKEND=s3` with the provider endpoint.
- Vault secrets: `notify_url` points inside the compose network (`http://kong:8000/functions/v1/notify`), `service_role_key` from `.env`.
- New JWT secret and `anon`/`service_role` keys per environment; new certificate signing keys per environment (`npm run cert:keys`).

### 6.3 Backups and restore

- WAL archiving to the backups bucket continuously; full base backup daily; retention 30 days (builder's call). Storage bucket `evidence` gets object versioning or a nightly copy to the backups bucket, whichever the provider supports.
- Backups are encrypted before upload (tool's built-in encryption); the key is kept outside the server, in the owner's password manager.
- `docs/kz-infra.md` contains the restore runbook. A restore to a fresh VPS (staging) is done once before launch and then quarterly; the date of the last successful drill is written in the runbook.
- Alert if no successful base backup in 26 hours or WAL archiving lags.

### 6.4 CI and deploy

Changes to `.github/workflows/ci.yml` and the scripts from the staging work:

- Test jobs (`changes`, `db`, `web`, `mobile`) unchanged.
- `deploy-staging` runs on the self-hosted runner (label `kz`), environment `staging`. Steps: `supabase db push --db-url` against Postgres over the private network → sync `supabase/functions/` to `/opt/gbr/volumes/functions/` and restart the functions container → web build + Cloudflare Pages deploy (unchanged, new `VITE_SUPABASE_URL`) → smoke checks (unchanged, new URL).
- A `deploy-production` job, same steps, environment `production` with required reviewer (the owner), triggered by `workflow_dispatch` or a tag. *My call: production is never deployed on every merge.*
- **One runner per environment** (*my call*): the staging runner lives on the staging VPS with label `kz-staging`, the production runner on the production VPS with label `kz-production`. Staging and production are in separate private networks with no route between them, so a compromised staging server or runner cannot reach the production database. The production runner accepts only jobs of environment `production` (required reviewer).
- Each runner is used only by deploy jobs, only for this private repository, runs as an unprivileged user (with access to the Docker socket only through a narrow deploy script via `sudo`), and holds no secrets on disk beyond the runner token.
- Migrations run from the runner against Postgres on `localhost` of its own VPS, so the database port is never exposed even inside the private network.
- `keepalive.yml` is deleted (self-hosted does not pause).
- `scripts/staging-bootstrap.ts` is replaced by a bootstrap for a self-hosted environment (seed, Vault, super admin), reused for production.

### 6.5 Monitoring

An external uptime check on `GET /` of the portal and on the `verify` smoke URL (no personal data in the request or response), alerts by e-mail/Telegram. Disk usage, backup age and container restarts reported by a small cron script on the VPS to the same channel. Logs stay on the VPS, rotated; nothing is shipped to a foreign log or error service.

### 6.6 Switch-over

1. Staging in Kazakhstan up, CI deploying to it, smoke green, staging acceptance from the staging handoff re-run (super admin MFA, application from the mobile app, Stripe test payment and refund).
2. Restore drill passed on staging.
3. Frankfurt staging project, its keepalive and its GitHub secrets deleted.
4. Production VPS built from the same runbook, production deploy, acceptance repeated with Stripe live mode.

## 7. Testing

- Part A: pgTAP for the consent constraints (sign-up and `staff-invite` still create a profile; profile PII update, organization insert, application insert and staff decisions fail without a current consent and pass after `consent_give`; an older policy version blocks writes again; server-set timestamps and IP; `verify` and search hide the holder name without `public_registry`), Deno tests for witness statement without consent failing and for every retention rule (rows before/after the period, open appeal blocks cleanup, payments and audit rows untouched); Deno tests for `witness-confirm` refusing without consent and for the trimmed e-mail templates; web/mobile tests for the re-consent gate.
- Part B: verified by real runs: CI deploy to Kazakhstan staging green, smoke green, restore drill on a fresh VPS, external port scan shows only 80/443.

## 8. Open items

**Lawyer:** retention periods in 5.2; whether consent covers the transfer to Stripe and Resend; standard contractual clauses for EU users; whether the "name hidden" registry entry is enough when `public_registry` is declined or withdrawn; the policy texts.

**Owner:** the provider (decision 13); the production domain; the alert channel.

## 9. Documentation

- `docs/kz-infra.md`: servers, what runs where, setup from zero, deploy, restore runbook, rotation of keys.
- `docs/staging.md` updated for the Kazakhstan staging; README "CI and staging" section updated.
- Handoff notes per part in `docs/superpowers/notes/`; copies of `docs/kz-infra.md` and the env templates (no values) to `~/Desktop/VSC Settings/GBR/`; `PROJECTS.md` updated.
