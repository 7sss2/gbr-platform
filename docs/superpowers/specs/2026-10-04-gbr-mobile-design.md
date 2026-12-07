# GBR Mobile + Backend — Design Spec (Sub-project 1)

**Date:** 2026-10-04
**Source:** `GBR_Digital_Record_Platform_Technical_Specification_RU_EN-1.docx` (TZ v1.0)
**Status:** Approved design, pending spec review

## 1. Goal

Ship an official GBR app to the **App Store** and **Google Play** that lets an applicant submit a world-record application end to end (account → 13-step wizard → evidence → witnesses → payment → status tracking → certificate) and lets anyone verify a record without signing in. The backend built here is the single API that the later web platform (sub-project 2) reuses.

## 2. Decomposition of the whole TZ

| # | Sub-project | Scope | When |
|---|---|---|---|
| **1** | **Backend + Mobile app** (this spec) | Supabase backend, Expo app for iOS/Android: public registry/verify + applicant portal | Now |
| 2 | Web: Expert Portal + GBR Control Center | Expert queue, case view, decisions, committee, categories/fees/rules admin, reports | Next |
| 3 | Public website | Home, Records, Verify, Categories, Countries, How It Works, Rules, News, About, Contact (SEO) | After 2 |
| 4 | Phase 2 | AI expert assistant, push/SMS, KK/TR full content, appeals UI, advanced verification | Later |

Until sub-project 2 exists, GBR staff perform expert actions through a **minimal staff mode** in the mobile app (see §6.4) plus Supabase Studio for configuration.

## 3. Stack

| Layer | Choice |
|---|---|
| Mobile | Expo SDK (latest stable), React Native, TypeScript, Expo Router, TanStack Query, react-hook-form + zod |
| i18n | i18next + expo-localization. Locales: `en`, `ru` (complete at launch); `kk`, `tr` scaffolded with fallback to `en`. Language stored in `profiles.locale`. |
| Backend | Supabase: Postgres, Auth, Storage, Edge Functions (Deno), pg_cron |
| Auth | Email + password (email confirmation), Sign in with Apple (iOS). MFA (TOTP) required for staff roles. |
| Uploads | Supabase Storage resumable (TUS) via `tus-js-client`, 6 MB chunks, progress UI |
| Payments | Stripe Checkout (hosted, opened in in-app browser) + webhook Edge Function |
| Email | Resend (via Edge Function) |
| PDF | `pdf-lib` in Edge Function; QR via `qrcode` |
| Builds | EAS Build + EAS Submit; environments `development` / `staging` / `production` (separate Supabase projects) |
| Testing | Jest + React Native Testing Library (app), pgTAP (RLS/DB), Deno test (Edge Functions), Maestro (E2E on simulator) |

## 4. Data model (Postgres)

All tables have `id uuid pk`, `created_at`, `updated_at`, and RLS enabled. Anonymous users have no grants on core tables; public registry data is exposed only through the `public_records` view (published records, public fields only).

- `profiles` — 1:1 with `auth.users`: `full_name`, `country_code`, `locale`, `phone`, `applicant_type` (`individual` | `organization`), `deleted_at`.
- `organizations` — `name`, `registration_number`, `country_code`, `owner_id`.
- `staff_roles` — `user_id`, `role` (`expert` | `committee` | `country_officer` | `finance` | `super_admin`), `country_code` (for country_officer).
- `countries` — ISO code, names (jsonb per locale).
- `record_categories` — `slug`, `name` (jsonb i18n), `description` (jsonb), `fee_individual`, `fee_organization`, `currency`, `min_witnesses`, `active`.
- `category_requirements` — `category_id`, `evidence_type` (`video` | `photo` | `document` | `protocol` | `other`), `min_count`, `description` (jsonb), `required` bool. → the configurable evidence matrix.
- `rule_versions` — `version`, `body` (jsonb i18n), `published_at`. Applicants accept a specific version.
- `applications` — `application_number` (e.g. `APP-2026-000123`, assigned on submit), `applicant_id`, `organization_id?`, `category_id`, `status`, `title`, `description`, `measurement_value`, `measurement_unit`, `record_date`, `city`, `country_code`, `venue`, `previous_record_id?`, `previous_record_note`, `current_step`, `rules_version_id?`, `rules_accepted_at`, `declaration_accepted_at`, `precheck_result` jsonb, `assigned_expert_id?`, `submitted_at`.
- `evidence_files` — `evidence_number` (`EV-…`), `application_id`, `evidence_type`, `status` (`uploaded` | `processing` | `accepted` | `rejected` | `superseded`), `current_version_id`.
- `evidence_versions` — `evidence_file_id`, `version` int, `storage_path`, `file_name`, `mime_type`, `size_bytes`, `sha256`, `uploaded_by`, `created_at`. Insert-only.
- `evidence_comments` — `evidence_file_id`, `author_id`, `body`.
- `witnesses` — `application_id`, `full_name`, `email`, `phone?`, `status` (`pending` | `verified` | `declined`), `invite_token_hash`, `invite_expires_at`.
- `witness_statements` — `witness_id`, `statement`, `confirmed_presence` bool, `id_last4?`, `ip`, `user_agent`, `signed_at`.
- `expert_reviews` — `application_id`, `expert_id`, `assessment`, `recommendation` (`approve` | `reject` | `committee`).
- `evidence_requests` — `application_id`, `requested_by`, `message`, `due_at`, `resolved_at`.
- `committee_reviews` — `application_id`, `member_id`, `vote`, `comment`.
- `payments` — `application_id` **unique where status in ('pending','paid')**, `amount`, `currency`, `status` (`pending` | `paid` | `failed` | `refunded`), `stripe_session_id`, `stripe_payment_intent`, `receipt_url`.
- `records` — `record_id` (configurable format, default `GBR-WR-{YYYY}-{CC}-{SEQ6}`), `application_id` unique, `status` (`verified` | `active` | `updated` | `superseded` | `cancelled`), `status_changed_at`, `public_title` (jsonb i18n), `public_summary` (jsonb), `holder_name`, `published` bool.
- `record_history` — snapshot of public fields on each change. Insert-only.
- `certificates` — `certificate_number`, `record_id`, `pdf_path`, `signature` (Ed25519 over canonical payload), `issued_at`, `revoked_at?`.
- `messages` — `application_id`, `sender_id`, `body`, `read_at`.
- `notifications` — `user_id`, `type`, `payload` jsonb, `read_at`.
- `appeals` — `application_id`, `reason`, `status` (table only; UI in phase 2).
- `audit_log` — `actor_id`, `action`, `entity`, `entity_id`, `old_value` jsonb, `new_value` jsonb, `reason`, `ip`, `request_id`, `created_at`. **Insert-only**: no UPDATE/DELETE grants to any role, enforced by trigger; populated by triggers on all core tables plus explicit calls from Edge Functions.
- `settings` — key/value (record ID format, sequence counters, support email).

### Application status machine

```
DRAFT → SUBMITTED → PRE_CHECK → UNDER_REVIEW ⇄ ADDITIONAL_EVIDENCE
                       ↓ (incomplete)          ↓
                     DRAFT              COMMITTEE_REVIEW
                                               ↓
                                  APPROVED / REJECTED → (APPEAL)
                                      ↓
                                  CERTIFIED
```

Transitions are performed **only** by the `transition_application(app_id, to_status, reason)` Postgres function (SECURITY DEFINER), which checks the actor's role against an allowed-transition table and writes the audit log. Clients cannot update `status` directly.

## 5. Security (RLS / RBAC)

- Applicant: CRUD own applications while `DRAFT`; read own afterwards; insert evidence versions / messages on own applications while in `DRAFT` or `ADDITIONAL_EVIDENCE`.
- Expert: read applications where `assigned_expert_id = auth.uid()` and their evidence/witnesses/messages.
- Country officer: read applications where `country_code` matches their role.
- Committee: read applications in `COMMITTEE_REVIEW`.
- Super admin: everything except audit-log mutation.
- Anonymous: only `public_records` view, `record_categories`, `countries`, `rule_versions`, and the `verify` Edge Function.
- Storage bucket `evidence` is private; paths `{application_id}/{evidence_id}/{version}`; access via RLS on `storage.objects` mirroring application access; reviewed files cannot be overwritten (new version instead). Bucket `certificates` private; public download via short-lived signed URL only when record is published.
- Staff accounts require MFA (AAL2 checked in RLS via `auth.jwt()->>'aal'`).
- Rate limiting on Edge Functions (verify, witness confirm) via per-IP counters.
- Secrets (Stripe, Resend, signing key) only in Edge Function env; never in the app bundle.

## 6. Mobile app

### 6.1 Navigation

```
(public)  Home · Records · Verify · Scan QR · Categories · How It Works · Rules
(auth)    Sign in · Sign up · Forgot password · Verify email
(my)      Dashboard · Applications · Application detail · Wizard · Evidence Center
          · Witnesses · Payments · Certificates · Messages · Notifications · Profile & Security
(staff)   Assigned queue · Case view · Decision   (minimal, until sub-project 2)
witness   Deep link /witness/{token} → confirm screen (works without account)
```

Deep links: `https://<domain>/r/{record_id}` and `/witness/{token}` via universal links / app links; QR codes on certificates encode the `/r/{record_id}` URL so they open the app or the web fallback.

### 6.2 Wizard (13 steps)

Applicant → Record Type → Title → Description → Measurement → Date & Location → Previous Record → Evidence → Witnesses → Review (Pre-Check) → Rules & Declaration → Payment → Submit.

- One screen per step; Back / Save / Continue; progress bar + readiness %.
- Autosave: debounced 2 s after change and on step change; offline edits queued and retried.
- Step 2 shows the category's requirement matrix pulled from `category_requirements`.
- Review step calls `precheck` Edge Function and lists each failure with a "Fix" link to the step.
- Submit is disabled until precheck = READY and payment = paid.

### 6.3 Evidence upload

Multi-select from camera/library/files; TUS resumable upload with per-file progress, pause/resume, survives app backgrounding; SHA-256 computed on device and re-verified server-side by `evidence-finalize`.

### 6.4 Staff mode (interim)

Visible only to users with a staff role + MFA. Expert: assigned queue with filters, case view (fields, video/photo/PDF viewer, witnesses), comment on evidence, request additional evidence, recommendation (approve / reject / committee). Super admin: assign expert, final approve/reject. Category/fee/rules editing is done in Supabase Studio until sub-project 2.

### 6.5 Design

Premium minimal: deep navy `#0B1F3A`, white, steel grey `#7A8899`, GBR red `#C8102E` accent. Dark mode supported. Dynamic type and screen-reader labels (WCAG basics).

## 7. Edge Functions

| Function | Purpose |
|---|---|
| `precheck` | Required fields, evidence matrix, witness count, file integrity, rules accepted, payment, duplicate detection (same applicant + category + date + similar title). Two modes: `dry_run` (Review step, returns checklist only, no status change) and `submit` (moves `DRAFT` → `SUBMITTED` → `PRE_CHECK`, then `UNDER_REVIEW` if READY, or back to `DRAFT` with the checklist if INCOMPLETE). Witness status is checked but `pending` witnesses do not block submit; experts see their state. |
| `evidence-finalize` | After upload: verify size/mime/hash, create `evidence_versions` row, mark previous version `superseded`. |
| `payment-create-checkout` | Compute fee from category × applicant type, reject if a pending/paid payment exists, create Stripe Checkout session. |
| `stripe-webhook` | Verify signature, update `payments`, notify, audit. Idempotent by event id. |
| `witness-invite` / `witness-confirm` | Generate token (stored hashed, 14-day expiry), email link; confirm with name + statement + presence, record IP/UA. |
| `decide` | Final approve/reject (super admin, or committee outcome). On approve: status `APPROVED`, allocate Record ID (row-locked sequence per year+country), create record, call `certificate-generate`, then status `CERTIFIED`. |
| `certificate-generate` | PDF with logo, fields, QR, certificate number, Ed25519 signature; store and link. |
| `verify` | Public lookup by record ID, certificate number, or holder name; returns status or `RECORD_NOT_FOUND`; includes cancellation date. |
| `notify` | Email templates (11 events from TZ §25) in user's locale + in-app `notifications` row. |
| `account-delete` | App Store–required self-service deletion: anonymise profile, keep records/audit as legally required. |

## 8. Store compliance

- **Apple 4.2 (minimum functionality):** native app with camera upload, QR scanning, offline drafts, notifications inbox — not a web wrapper.
- **Payments:** Stripe for a real-world expert review service (Guideline 3.1.3(e)-style justification). Review notes will explain that the fee pays for human expert adjudication, not digital content. Fallback if rejected: switch iOS to "pay on website" link-out (feature-flagged, no app rebuild needed).
- **Sign in with Apple** offered on iOS alongside email.
- **Account deletion** in Profile & Security.
- **Privacy:** privacy policy URL, App Privacy labels, Google Data Safety form; camera/photo permission strings in RU/EN.
- **Review access:** demo applicant + demo expert accounts seeded in production for reviewers.
- **Owner prerequisites (user):** Apple Developer Program (organization, D-U-N-S), Google Play Console (organization), domain for universal links & privacy policy, Stripe account, Resend domain.

## 9. Testing

- pgTAP: every RLS policy (applicant can't read others' cases, expert sees only assigned, anon sees only published records), audit log immutability, status-transition table, unique-payment constraint, Record ID uniqueness under concurrency.
- Deno tests: precheck rules, webhook idempotency, certificate signature verification, verify responses.
- Jest/RNTL: wizard validation schemas, autosave, upload queue logic.
- Maestro E2E on iOS simulator: sign up → draft → upload → precheck → (Stripe test) pay → submit; verify by ID and QR.

## 10. MVP acceptance (from TZ §32, mobile scope)

All TZ §32 criteria apply; "administrator manages categories without code" is satisfied by Supabase Studio in this sub-project and by the Control Center in sub-project 2.

## 11. Out of scope (this sub-project)

Web expert portal & Control Center, public website, AI module, push/SMS, appeals UI, committee voting UI (table exists; super admin decides), full KK/TR translations, financial reports.

## 12. Open questions for GBR (do not block development; seeded with placeholders marked in `settings`/seed data)

1. Initial category list and evidence matrix per category.
2. Fees per category for individual / organization, and currency.
3. Final Record ID format and certificate number format.
4. GBR rules text (RU/EN) and privacy policy.
5. Legal entity that will own the store developer accounts.
