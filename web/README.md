# Global Best of Records · Expert Portal (web)

Desktop web app for GBR staff: experts, committee members and super admins work on submitted applications. Static Vite + React SPA on top of the Supabase backend (RLS, RPCs, Edge Functions). Spec: `docs/superpowers/specs/2026-10-08-gbr-expert-portal-design.md`.

## Run locally

```bash
supabase start && npm run db:reset
npm run fn:serve          # in another terminal: decide, certificate-url, staff-invite
npm run demo:staff        # demo staff with TOTP + three demo cases
npm run web:env           # writes web/.env.local from `supabase status`
npm run web:dev           # http://localhost:5173
```

Set PORTAL_URL=http://localhost:5173 in supabase/functions/.env first: staff-invite builds the /welcome link from it.

Sign in as `admin@demo.gbr.test`, `expert@demo.gbr.test`, `committee1@demo.gbr.test` or `committee2@demo.gbr.test` (password `gbr-demo-staff`); the code: `npm run demo:totp -- <email>`.

## Who sees what

| Role | Queue tabs | Case actions |
|---|---|---|
| Expert | Mine · Waiting for applicant · Finished (assigned cases only) | assess and comment evidence, request evidence, expert review |
| Committee | Awaiting my vote · I voted (cases in committee review) | one final vote: approve / reject / abstain with a comment |
| Super admin | Unassigned · Awaiting decision · In review · Waiting for applicant · Finished | assign expert, assess evidence, request evidence, approve / reject (`decide`) |

Committee votes are advisory: only the super admin decides. Every staff action needs an aal2 session (TOTP). Staff accounts are granted as in `mobile/README.md` → Staff mode; committee members only use the portal.

## Control Center (super admin)

`Cases | Control Center` in the header. Everything is audited (`audit_log`).

| Section | What it does |
|---|---|
| Categories | Name and description per language (EN and RU required), fees for individuals and organizations, currency, minimum witnesses, on/off, evidence matrix. Never deleted. The matrix is live: precheck uses the current matrix for drafts, and staff case views show the current matrix. |
| Rules | Versions are drafts until published; a published version is immutable. Publishing makes every draft that accepted an older version accept again. |
| Staff | Invite by e-mail with roles (new accounts get a one-time `/welcome` link valid 24 h; existing accounts get the roles and a sign-in link). Change or remove roles; your own super admin role and the last super admin are protected. |
| Countries & settings | Add or rename countries (codes are fixed). Support e-mail. Record ID and certificate number formats — locked after the first record. |

Invited people set a name and password on `/welcome`, then enrol TOTP as usual. Someone who opened the link but did not finish shows as "Invited, not signed in yet"; "Send the invitation again" mails a fresh link (`type=recovery`). Country officers can be invited, but the portal has no screens for them yet: they see "No access". Finance staff see Payments (below).

## Payments and Audit Log

`Control Center` menu: **Payments** and **Audit Log** (`/admin/payments`, `/admin/audit`).

- Who sees what: `finance` sees Payments only (any other URL, such as `/queue`, redirects to Payments); `super_admin` sees Payments and Audit Log in the Control Center. The Audit Log is super admin only. Both need an aal2 session (TOTP).
- Payments: filter by status, currency, dates and search; the row opens a drawer (`?open=<payment id>`) with the application link, Stripe references and a "History" link to the Audit Log.
- Refunds: full only. Allowed before a decision (draft up to committee review); reason required (5-500 characters). The payment becomes `refunded` and the application `withdrawn` (final). The applicant gets an e-mail and an in-app notification with the amount and reason. A second refund is refused (`ALREADY_REFUNDED`). A refund made in the Stripe dashboard has the same effect through the webhook; after a decision the application keeps its status and finance is notified.
- CSV export: the current filters, at most 10 000 rows (otherwise narrow the filter); UTF-8 with BOM so Excel reads Cyrillic.
- Stripe: the webhook endpoint must subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded` **and `refund.failed`**. `payment-refund` uses `STRIPE_SECRET_KEY` (already set for checkout).
- Local testing: `stripe listen --forward-to localhost:54321/functions/v1/stripe-webhook`.
- Demo: `npm run demo:staff` adds `finance@demo.gbr.test` (code: `npm run demo:totp -- finance@demo.gbr.test`) and demo payments APP-2026-900004 (paid), 900005 (failed), 900006 (pending), 900007 (refunded, case withdrawn).

## Records

`Control Center` → **Records** (`/admin/records`), super admin only (aal2).

- List: search by Record ID, certificate number (current or revoked) or holder name (3+ characters); filters by status, country, category and registration date. A row opens the record card (`?open=<record id>`); the case page links to it ("Record GBR-WR-…").
- Card: public data, every certificate (current with a download link; revoked ones with the date, who, why and the replacement number), the change history, links to the application and the Audit Log.
- Correct data: holder name, title EN/RU, record date, place, result, summary EN/RU, with a required reason (5–500 characters). The record becomes `updated`, a new certificate number is issued and signed, the old certificate is revoked as "replaced". Category and country cannot be changed (the country is part of the Record ID): cancel the record and file a new application instead. If the PDF step fails, the correction is kept and the card offers "Generate PDF".
- Cancel: required reason and the Record ID typed out; final. The public check shows the record as cancelled and its certificate can no longer be downloaded.
- The applicant gets an e-mail and an in-app notification for both. In the app's Verify, an old certificate number finds the record with "revoked, the current certificate is No. …".
- `record-manage` uses `CERT_SIGNING_KEY`, `APP_LINK_BASE` and optional `CERT_LINK_BASE` (the QR target on certificates only).
- Demo: `npm run demo:staff` adds APP-2026-900008, a certified record whose certificate has no PDF yet; "Generate PDF" on its card signs it.

## Tests

```bash
npm run web:test                    # Vitest: web/src and shared/staff
npm --prefix web run typecheck
npm --prefix web run build          # static files in web/dist
```

## Production

- Build with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` of the project (see `.env.example`). Never the service-role key.
- Host `web/dist/` on any static host with an SPA fallback: every unknown path serves `index.html` (React Router).
- Supabase Auth → e-mail OTP expiry 86400 s (24 h): invitation links live that long.
- Supabase Auth → Confirm email must be ON: `staff-invite` gives roles to an existing confirmed account with the invited e-mail.
- Edge Function secret `PORTAL_URL=<portal origin>`: assignment and committee e-mails link to `/case/<id>`, invitations to `/welcome`.
- Send `X-Frame-Options: DENY` (or `frame-ancestors 'none'`) and `Referrer-Policy: no-referrer` from the host.
