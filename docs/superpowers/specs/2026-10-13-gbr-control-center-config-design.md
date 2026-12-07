# GBR Sub-project 2b-1 — Control Center: configuration (design)

Date: 2026-10-13. Parent spec: `2026-10-04-gbr-mobile-design.md` §2 (sub-project 2). Builds on 2a — Expert Portal (`2026-10-08-gbr-expert-portal-design.md`, handoff `docs/superpowers/notes/2026-10-08-expert-portal-handoff.md`). Source requirements: TZ v1.0 §3 (roles), §19 (Control Center), §22 (Audit Log), §32 (MVP acceptance).

2b is split in two: **2b-1 — configuration** (this spec) and **2b-2 — operations and reporting** (dashboard, payments and refunds, records and certificate reissue, Audit Log viewer, reports and exports, `finance` and `country_officer` screens, extra services and surcharges from TZ §18).

## 1. Goal and scope

Let the GBR super admin manage the platform's configuration in the web portal instead of Supabase Studio. Closes the last open MVP acceptance criterion (TZ §32): *the administrator manages categories and requirements without changing code*.

Super admin can:

1. **Categories** — create and edit (name and description per language, fees for individuals and organizations, currency, minimum witnesses), switch on/off. Never delete.
2. **Evidence matrix** — per category: evidence type (each at most once), minimum count, required/optional, description per language.
3. **Rules** — versions go draft → published. A published version is immutable; corrections are a new version.
4. **Staff** — list with roles; invite by e-mail with roles; change and remove roles; resend an invitation.
5. **Countries** — add a country, rename it per language. Never delete.
6. **Settings** — support e-mail; Record ID and certificate number formats (locked once the first record exists).

Also fixes: a draft whose category is switched off loses the category name for its owner (RLS hides inactive categories).

**Effects on applications in progress:**

- Fee change applies at the next checkout; a `pending` or `paid` payment keeps its amount.
- Evidence matrix and minimum-witness changes apply to drafts at precheck; submitted applications are not re-evaluated.
- A newly published rules version makes every draft that accepted an older one re-accept (precheck already requires the latest version).
- A switched-off category disappears from the wizard; drafts on it fail precheck (`CATEGORY_INACTIVE`, existing behaviour) but still show its name.

**Out of scope:** everything in 2b-2; a rich-text rules editor (rules stay plain text, as the app renders them); deleting categories or countries; editing languages; MFA recovery codes; hosting.

Languages: EN and RU are required for every translatable field; KK and TR are optional (stored when filled).

## 2. Architecture

Control Center is a section of the existing `web/` app, visible only to `super_admin`. Same sign-in, MFA gate, Mantine components, i18n, error mapping and `useLoad` pattern as 2a.

```
supabase/migrations/20261013000100_control_center.sql   NEW — policies, RPCs, audit trigger on countries
supabase/functions/staff-invite/                         NEW — handler.ts, index.ts
supabase/functions/_shared/email-templates.ts            + staff_invite, staff_roles_granted
supabase/tests/database/control_center.test.sql          NEW — pgTAP
supabase/functions/tests/staff-invite.test.ts            NEW
web/src/lib/admin/                                       NEW — categories, rules, staff, settings data + pure helpers
web/src/pages/admin/                                     NEW — Categories, Category, Rules, RuleVersion, Staff, Settings
web/src/pages/WelcomePage.tsx                            NEW — invited staff set password, name, language
web/src/components/admin/                                NEW — forms, matrix editor, invite modal, staff drawer
web/src/components/AppLayout.tsx                         + Queue | Control Center switch, admin side menu
```

Countries are written directly to the table through new RLS policies for `super_admin`. Everything else goes through `security definer` RPCs, because it needs a concurrency check or an invariant: category save, evidence matrix replace, rules save/publish, staff roles, settings. Existing audit triggers record every change. Creating an auth user needs the service key, so invitations go through the `staff-invite` Edge Function.

## 3. Database (`20261013000100_control_center.sql`)

All write paths require `public.has_role('super_admin')`, which already requires `aal2`.

### 3.1 Policies and grants

- `grant insert, update on countries to authenticated`; RLS decides. Other configuration tables stay closed to direct writes.
- `record_categories`: `select` for super admin on all rows (adds to the existing `active` policy); `select` for the owner of an application on that category (`exists (select 1 from applications a where a.category_id = id and a.applicant_id = auth.uid())`), so a switched-off category keeps its name in the owner's draft. Writes only through `category_save`.
- `category_requirements`: `select` for super admin on all rows and for the owner of an application on that category; writes only through `category_requirements_replace`.
- `countries`: `insert`/`update` for super admin. New audit trigger `countries_audit` (the table had none).
- `rule_versions`: `select` for super admin on all rows (drafts included); writes only through RPCs.
- `slug` and country `code` cannot change after insert (`before update` trigger raises `IMMUTABLE_FIELD`).

### 3.2 RPCs

| Function | Behaviour | Errors |
|---|---|---|
| `category_save(p_id uuid, p_row jsonb, p_expected_updated_at timestamptz)` | Insert (`p_id` null) or update a category; checks `updated_at` for concurrent edits; requires `name.en`, `name.ru`. Returns the row. | `CONFLICT`, `SLUG_TAKEN`, `TRANSLATION_MISSING`, `BAD_REQUEST` |
| `category_requirements_replace(p_category uuid, p_rows jsonb, p_expected_updated_at timestamptz)` | Replace the whole matrix in one transaction and touch the category's `updated_at`. | `CONFLICT`, `DUPLICATE_EVIDENCE_TYPE`, `BAD_REQUEST` |
| `category_drafts_count(p_category uuid)` | Drafts using the category (for the switch-off warning). | — |
| `rule_version_save(p_id uuid, p_version text, p_body jsonb)` | Create or update a draft version. | `IMMUTABLE_ROW` (published), `VERSION_TAKEN` |
| `rule_version_publish(p_id uuid)` | Set `published_at = now()`; requires `body.en` and `body.ru`. Returns the number of drafts that must re-accept. | `RULES_TEXT_MISSING`, `IMMUTABLE_ROW` |
| `rule_drafts_affected()` | Drafts whose `rules_version_id` is not the latest published (shown before publishing). | — |
| `staff_directory()` | `user_id, email, full_name, roles[], country_code, last_sign_in_at, mfa_enabled, open_cases`. Reads `auth.users` and `auth.mfa_factors` (verified TOTP). | `FORBIDDEN` |
| `staff_set_roles(p_user uuid, p_roles staff_role[], p_country char(2))` | Replace a user's roles in one transaction. Empty array removes all. | `SELF_DEMOTION`, `LAST_SUPER_ADMIN`, `COUNTRY_REQUIRED`, `FORBIDDEN` |
| `settings_update(p_key text, p_value jsonb)` | Whitelist: `support_email` (valid e-mail), `record_id_format` and `certificate_number_format` (must contain `{SEQn}`; locked once `records` has a row). | `SETTING_UNKNOWN`, `FORMAT_LOCKED`, `BAD_FORMAT` |

All RPCs: `security definer`, `set search_path = ''`, `revoke execute from public, anon`, raise `FORBIDDEN` unless super admin. Error codes are raised as the exception message, as in existing RPCs, so `web/src/lib/errors.ts` maps them.

Audit: existing triggers record every change to categories, requirements, rules, staff roles, settings; `countries_audit` is added.

## 4. `staff-invite` Edge Function

Request `POST { email, roles, country_code?, locale }`, caller must be super admin with `aal2` (checked through the user client calling `has_role`).

1. Validate input (`roles` non-empty, `country_code` when `country_officer`, `locale` in enabled languages). Rate limit per caller (existing `ratelimit.ts`).
2. Look up the user by e-mail (service client).
3. **New e-mail:** `auth.admin.generateLink({ type: 'invite', email, options: { redirectTo: PORTAL_URL + '/welcome' } })`; set `profiles.locale`; insert roles; send `staff_invite` (link, roles, inviter name) through `mailerFromEnv()` in `locale`.
4. **Existing user, never signed in** (`last_sign_in_at` null): resend — new invite link, the given roles added to the existing ones, `staff_invite` again.
5. **Existing user who has signed in:** the given roles are added to the existing ones (never removed — removal is done in the staff drawer through `staff_set_roles`); send `staff_roles_granted` with a link to the portal.
6. Response `{ user_id, status: 'invited' | 'reinvited' | 'roles_granted' }`.

Errors: `FORBIDDEN` (403), `BAD_REQUEST`, `COUNTRY_REQUIRED` (400), `RATE_LIMITED` (429), `MAIL_FAILED` (502 — roles are kept; the admin can resend).

`PORTAL_URL` already exists as an Edge Function secret; `PORTAL_URL/welcome` must be added to Supabase Auth Redirect URLs.

## 5. Web

### 5.1 Navigation

The header gets a `Queue | Control Center` switch; Control Center is shown only to super admin. `/admin/*` routes sit under a `RequireSuperAdmin` guard (renders the existing no-access page otherwise). Admin pages share a left menu: Categories, Rules, Staff, Countries & settings.

### 5.2 Categories — `/admin/categories`, `/admin/categories/:id`, `/admin/categories/new`

- List: name (current language), slug, fees (individual / organization, with currency), min witnesses, requirement count, active/off. Toggle "show switched off", button "New category".
- Edit page, one Save for both blocks (category first, then matrix; each with its own `expected_updated_at`):
  - **Basics:** name and description in language tabs (EN, RU required; KK, TR optional), slug (read-only after creation), fees entered in major units and stored in cents, currency, min witnesses, Active switch. Switching off asks for confirmation with the drafts count.
  - **Evidence requirements:** rows of type / min count / required / description per language; add and remove rows; a type can be picked once. Note under the block: changes apply to drafts and new applications only.
- Leaving with unsaved changes asks for confirmation.

### 5.3 Rules — `/admin/rules`, `/admin/rules/:id`

- List: version, status (draft / published with date), "current" badge on the latest published.
- Draft editor: version, plain-text body per language tab, preview as rendered in the app. Publish asks for confirmation with the count of drafts that must re-accept.
- A published version is read-only with "New version from this one".

### 5.4 Staff — `/admin/staff`

- Table: name, e-mail, role badges, country (country officer), MFA on/off, last sign-in or "invited, not signed in yet", open cases. Role filter, search by name or e-mail.
- "Invite" modal: e-mail, role checkboxes, country (shown for country officer), e-mail language. The new row appears immediately.
- Row drawer: edit roles, "Resend invitation" (never signed in only), "Remove all roles" with confirmation. Own `super_admin` and the last super admin are disabled with an explanation. Removing `expert` from someone with open cases warns with the count and points to reassignment in the queue.

### 5.5 Countries & settings — `/admin/settings`

- Countries table: ISO code, names per language, inline editing, "Add country". Code read-only after creation.
- Settings: support e-mail; the two number formats with placeholder help (`{YYYY}`, `{CC}`, `{SEQn}`) and a live example; locked with an explanation once a record exists.

### 5.6 Welcome — `/welcome`

Invite link signs the user in. Steps: set password (min length as in Auth config), full name, language → existing MFA enrolment → queue. Expired or used link: "The link has expired, ask the administrator to send the invitation again" (`INVITE_EXPIRED`).

### 5.7 Code layout

Pure logic (cents conversion, translation completeness, matrix validation, format preview, role rules for the UI) in `web/src/lib/admin/*.ts` with unit tests. Data functions call the RPCs or tables and throw the server error code.

## 6. Errors

Server returns a code; `web/src/lib/errors.ts` maps it to EN/RU text. New codes: `RULES_TEXT_MISSING`, `VERSION_TAKEN`, `SLUG_TAKEN`, `TRANSLATION_MISSING`, `DUPLICATE_EVIDENCE_TYPE`, `IMMUTABLE_FIELD`, `COUNTRY_REQUIRED`, `LAST_SUPER_ADMIN`, `SELF_DEMOTION`, `FORMAT_LOCKED`, `BAD_FORMAT`, `SETTING_UNKNOWN`, `INVITE_EXPIRED`, `MAIL_FAILED`. Reused: `IMMUTABLE_ROW`, `CONFLICT` (reload the record, as in 2a), `RATE_LIMITED`, `FORBIDDEN`.

## 7. Testing

- **pgTAP** (`supabase/tests/database/control_center.test.sql`): super admin writes categories and countries, others (expert, committee, applicant, anon) are refused; no write without `aal2`; matrix replace is atomic and rejects duplicate types; `CONFLICT` on stale `updated_at`; published rules immutable, publish requires EN+RU; self-demotion and last-super-admin guards; country officer requires a country; formats lock after the first record; draft owner sees a switched-off category, another user does not; `staff_directory` refused to non-admins; audit rows written for each change, including countries.
- **Deno** (`supabase/functions/tests/staff-invite.test.ts`, existing fakes): new e-mail → invite link, roles, e-mail in the chosen language; never-signed-in user → reinvite; signed-in user → roles granted and notification e-mail; non-admin and `aal1` → 403; rate limit; mail failure keeps the roles and returns `MAIL_FAILED`.
- **Vitest** (`web`): pure helpers in `lib/admin`; category form and matrix editor validation; invite modal shows country for country officer; admin menu and routes hidden for non-admins; publish confirmation shows the drafts count; format preview.
- **Manual E2E** (as Task 15 in 2a): invite an expert → `/welcome` and MFA → create a category with a matrix → mobile draft on it → change the matrix and see it in precheck → publish new rules and see re-acceptance → switch the category off and see the draft keep its name; RU and both themes.

## 8. Demo and documentation

- `npm run demo:staff` adds a switched-off category and a draft rules version `1.1`.
- `web/README.md`: Control Center section; `PORTAL_URL/welcome` in Auth Redirect URLs.
- Handoff note for 2b-2: `docs/superpowers/notes/2026-10-13-control-center-config-handoff.md`.
