# Control Center 2b-1 (configuration) — handoff notes for 2b-2

Built: Control Center section in `web/` (super admin only): categories with fees and the evidence matrix, rule versions (draft → publish, immutable after), staff (directory, invite by e-mail, guarded role changes), countries and settings. Migrations `20261013000100_cc_categories.sql`, `…0200_cc_rules_settings.sql`, `…0300_cc_staff.sql`; Edge Function `staff-invite`; `/welcome` page. Spec: `docs/superpowers/specs/2026-10-13-gbr-control-center-config-design.md`.

## Decisions worth knowing

- `staff_roles` is no longer writable by clients: use `staff_set_roles` (UI) or `staff_apply_roles` (service role). Both refuse self-demotion and removing the last super admin.
- Published `rule_versions` rows are protected by a trigger — Studio cannot edit them either.
- Invite links are `PORTAL_URL/welcome?token_hash=…&type=invite`, verified with `verifyOtp`; Auth OTP expiry is 24 h.
- An invitee who opened the link but never finished `/welcome` gets `type=recovery` on a re-invite (status `reinvited`). GoTrue stores a random password hash when an invite link is verified, so "has a password" means: not invited, or `user_metadata.password_set` (set by `/welcome` with the password) — see `public.auth_user_has_password`.
- Supabase Auth → Confirm email must be ON: `staff-invite` gives roles to an existing confirmed account with the invited e-mail. The portal shows that result (`roles_granted`) in yellow.
- Staff (aal2) read all categories and requirements, so a switched-off category stays visible on its cases.
- `countries_name_required` is `NOT VALID`: new and updated rows are checked, existing hosted rows are not.
- `admin_settings()` / `settings_update()` own the settings table; only `support_email` and the two number formats are editable.

## Known gaps (for 2b-2 and later)

- Country officers and finance staff can be invited but have no screens ("No access" in the portal).
- No Audit Log viewer; changes are visible only in `audit_log`.
- Extra services and surcharges (TZ §18), dashboard, payments and refunds, records and certificate reissue, reports and exports.
- Rules are plain text; no rich formatting.
- Languages list is fixed (EN, RU, KK, TR) in the UI.
- Carried over: MFA recovery codes, Realtime notifications, mobile staff mode on `staff_queue`, Playwright E2E.

## End-to-end check

2026-10-13, web portal in the in-app browser (local stack, demo data):

- Passed: admin invites `new.expert@demo.gbr.test` (RU e-mail with the `/welcome` link) → invitee sets name and password → TOTP enrolment → expert queue without the Control Center switch; the staff list shows the invitee with "Not set up" MFA before sign-in.
- Passed: new category with EN+RU names, fee `150,50` stored as 15050, Video ×1 requirement; a concurrent DB edit makes the next save show the conflict notice and reload the server values.
- Passed: publishing draft rules 1.1 shows the confirmation with the drafts count, then the read-only view; own super admin row cannot be demoted (RU text); settings show the format preview; RU and light/dark themes.
- Not as planned, then fixed: reopening the used invite link while signed in as the finished invitee showed the welcome form instead of "link expired". `/welcome` now falls back to the form only for a signed-in invitee (`invited_at`) without `password_set` (`hasUnfinishedWelcome` in `web/src/lib/welcome.ts`).
- Not run in the mobile app: steps 5–8 (wizard and precheck reacting to matrix/rules/switch-off). Covered by pgTAP (`20_cc_categories`, `21_cc_rules_settings`) and precheck tests instead.
