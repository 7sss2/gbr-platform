# GBR Sub-project 2a — Web Expert Portal (design)

Date: 2026-10-08. Parent spec: `2026-10-04-gbr-mobile-design.md` §2 (sub-project 2: Expert Portal + GBR Control Center). Builds on Plan 3c staff mode (`docs/superpowers/specs/2026-10-08-gbr-staff-mode-design.md`, handoff `docs/superpowers/notes/2026-10-08-staff-mode-handoff.md`).

Sub-project 2 is split in two: **2a — Expert Portal** (this spec: casework) and **2b — Control Center** (categories, fees, evidence matrix, rules, staff and roles, reports). Until 2b, configuration stays in Supabase Studio.

## 1. Goal and scope

A desktop web app where GBR staff work on submitted applications:

- **Expert:** queue of assigned cases, case view, evidence viewer with version history, accept/reject evidence with comments, request additional evidence, expert review (approve / reject / committee).
- **Committee member:** cases in `committee_review`, one vote per case (`approve` / `reject` / `abstain`) with a comment. Votes are **advisory**: the backend already allows only the super admin to move a case out of `committee_review`.
- **Super admin:** all cases, assign or change the expert, see the committee vote summary, final approve/reject through `decide`.

Closes these gaps from the 3c handoff:

1. Server-side paged queue with filters (mobile loads at most 200 cases).
2. Notification to an expert when a case is assigned.
3. Evidence version history.
4. Queue SLAs: days in review, nearest open evidence-request deadline, overdue highlight.
5. Notification to committee members when a case enters `committee_review`.

**Out of scope:** Control Center (2b); `country_officer` and `finance` roles; appeals; reports; Playwright E2E; MFA recovery codes; hosting choice (the build is a static folder, host picked later together with the store decision).

## 2. Architecture

```
shared/
  database.types.ts          (exists)
  staff/                     NEW — pure rules, no Supabase/React imports
    roles.ts                 staffKind(roles) → { isAdmin, isExpert, isCommittee }
    permissions.ts           availableActions (+ vote), canAssess
    format.ts                formatBytes, daysInReview, dueAt, viewerKind
    mfa.ts                   mfaStep
mobile/                      imports the rules from shared/staff (tests move along)
web/                         NEW — Vite + React + TypeScript + Mantine + React Router + i18next
  src/lib/                   supabase client, queue, case, evidence, actions, notifications, errors
  src/pages/                 Login, Mfa, NoAccess, Queue, Case, Evidence
  src/components/
  src/locales/ru.json, en.json
supabase/migrations/         + one migration (queue RPCs, notifications)
```

- Only pure functions are shared. Data access is per client: Supabase clients differ (AsyncStorage vs localStorage) and the queries are short.
- `mobile/src/lib/staff/{roles,permissions,mfa}.ts` keep their hooks and Supabase calls and re-export the moved pure functions, so mobile screens do not change. `staffKind` gains `isCommittee`; mobile keeps showing the Work tab only for `isAdmin || isExpert`.
- The web portal has its own `ru.json` / `en.json`. Backend error codes (`INCOMPLETE`, `CONFLICT`, `FORBIDDEN`, …) are copied from mobile, not shared, so the two translation sets evolve independently.
- No new Edge Functions. Existing ones used: `decide`, `certificate-url`; `notify` gets two templates.

### Access

Portal access requires a `staff_roles` row with `expert`, `committee` or `super_admin` **and** an aal2 session. Signed-in users without such a role see **NoAccess** (with sign-out). Sign-up does not exist in the portal; staff accounts are created as today (app sign-up + SQL role grant, documented in `mobile/README.md`).

## 3. Screens

**Header (all screens):** logo, notifications bell with unread count, RU/EN switch, user menu (roles, sign out).

### 3.1 Login and MFA

- E-mail + password (`signInWithPassword`). No Sign in with Apple, no sign-up.
- MFA gate, same three states as mobile (`mfaStep`): **enroll** (QR from `mfa.enroll`, shown as `<img>` of the data URL, plus the secret as text; an abandoned unverified factor is unenrolled first), **verify** (6-digit code → `challengeAndVerify`), **ready**.
- After MFA the user returns to the URL they originally opened (`?next=`).

### 3.2 Queue `/queue`

Tabs = buckets with counts from `staff_queue_counts()`:

| Role | Buckets (in order) |
|---|---|
| Expert | `todo` Mine · `waiting` Waiting for applicant · `finished` Finished |
| Committee | `vote` Awaiting my vote · `voted` I voted |
| Super admin | (`todo` if also expert) · `unassigned` · `decision` · `review` · `waiting` · `finished` |

Multiple roles → union of buckets in the order expert, admin, committee, without duplicates. The first non-empty bucket is opened by default.

- **Table columns:** application number, title, category, country, expert (name), status, days in review, nearest due date (red when past), evidence assessed `n/m`, latest recommendation (admin only).
- **Filters:** text search (application number or title), category, country, expert (admin only), submitted from/to. Bucket, filters and page live in the URL query string.
- **Paging:** 50 rows per page, page numbers from `total_count`. Sort: `submitted_at` ascending (oldest first).
- Row click → case view.

### 3.3 Case `/case/:id`

Two columns.

- **Left:** header (number, title, status badge, category, applicant/holder), fields (measurement value + unit, record date, city/venue/country, previous record), witnesses with the statement audit (`witness_statement_audit`), status timeline (web port of mobile `buildTimeline` from `lib/cases.ts`; it uses i18n, so it is reimplemented in `web/src/lib/`, not shared).
- **Right, tabs:** Evidence (list with type, status, version count, comment count) · Expert reviews · Committee votes (member, vote, comment, date) · Messages (thread with the applicant; staff `markMessagesRead` marks only the applicant's messages).
- **Action bar** (buttons from `availableActions`):
  - Expert: *Request evidence* (message + due in N days), *Expert review* (assessment + recommendation).
  - Committee: *Vote* (approve / reject / abstain + comment). Votes are final → confirmation modal.
  - Super admin: *Assign expert* (list of experts with open-case counts), *Approve*, *Reject* (reason required). Next to the decision buttons: vote summary "3 approve · 1 reject · 0 abstain". Approve/reject → confirmation modal naming the case.

### 3.4 Evidence `/case/:id/evidence/:fileId`

- Image and video inline (`<img>`, `<video controls>`), PDF in the browser's viewer (`<iframe>`), other types as a download link. Signed URLs live 10 minutes and are re-requested silently on expiry (media `error` event).
- **Version history:** all `evidence_versions` of the file (version, date, file name, size, SHA-256); any version can be opened. The current version is preselected.
- Accept / Reject (when `canAssess`), comments list + add comment.
- Previous / next file of the case.

### 3.5 Notifications

Dropdown from the bell: latest 30 `notifications` of the user, unread first marked. Click → marks read and opens `/case/:id` from `payload.application_id`. Unread count refreshes on window focus and every 60 s.

## 4. Backend — one migration

### 4.1 `staff_bucket(app applications, uid uuid, latest_rec review_recommendation) returns text`

Internal helper (not granted to clients), SQL port of `bucketOf` plus committee buckets. Hidden statuses (`draft`, `submitted`, `pre_check`) → null. For a user with several roles a case belongs to the first matching bucket in the order expert → admin → committee:

- expert: assigned to uid and `under_review` → `todo`;
- finished statuses (`approved`, `rejected`, `certified`) → `finished`;
- admin: `under_review`/`additional_evidence` without expert → `unassigned`; `committee_review` → `decision`; `under_review` with latest recommendation `approve`/`reject` → `decision`; `additional_evidence` → `waiting`; else `review`;
- committee: `committee_review` and no own vote → `vote`; with own vote → `voted`;
- expert fallback: `additional_evidence` → `waiting`; anything else → `finished` (the expert's part is done).

The committee bucket is only reached when the user is neither admin nor the assigned expert of that case.

### 4.2 `staff_queue(p_bucket text, p_filters jsonb default '{}', p_limit int default 50, p_offset int default 0)`

- `security invoker`, `stable`. Raises `FORBIDDEN` unless `auth.jwt()->>'aal' = 'aal2'` and the caller has `expert`, `committee` or `super_admin`. RLS on `applications` limits rows as for any query.
- Filters (all optional): `q` (`application_number ilike` or `title ilike`, `%`/`_` escaped), `category_id`, `country_code`, `expert_id`, `submitted_from`, `submitted_to` (dates, inclusive).
- Returns: `id, application_number, status, title, holder_name, country_code, category_name jsonb, assigned_expert_id, expert_name, submitted_at, updated_at, latest_recommendation, evidence_total, evidence_assessed, next_due_at, days_in_review, total_count`.
  - `latest_recommendation`: newest `expert_reviews` row (lateral).
  - `evidence_total` / `evidence_assessed`: non-superseded files; assessed = `accepted` or `rejected`.
  - `next_due_at`: earliest `due_at` of unresolved `evidence_requests`.
  - `total_count`: `count(*) over ()` after bucket and filter.
- `p_limit` clamped to 1..100.
- Order: `submitted_at asc nulls last, id`.
- New index: `applications (status, submitted_at)`. Existing ones cover `assigned_expert_id`, `country_code`; `committee_reviews (application_id, member_id)` is already unique.

### 4.3 `staff_queue_counts() returns table (bucket text, count bigint)`

Same guard and same `staff_bucket`, grouped. Returns only buckets that exist for the caller's roles (zero counts included, so tabs render).

### 4.4 Notifications

- Trigger `after update of assigned_expert_id on applications` when the new value is not null and differs from the old one: notification `case_assigned` to the new expert, payload `{application_id, application_number}`.
- `applications_status_effects`: on transition to `committee_review`, additionally insert `committee_review` notifications for every `committee` user (except the applicant), payload as above.
- `notify`: both types are e-mailed; templates RU/EN in `_shared/email-templates.ts`. New optional env `PORTAL_URL`; e-mails link `${PORTAL_URL}/case/${application_id}`; empty → no link line (same pattern as `APP_LINK_BASE`). Added to `supabase/functions/.env.example`.
- Mobile inbox (`mobile/src/lib/notifications.ts`): `notificationTarget` sends every type except `message_received` to the applicant status screen, which a staff user cannot open for someone else's case. Both new types route to `/staff/case/[id]` and get their own texts (`notifications.case_assigned`, `notifications.committee_review`, RU/EN). Committee members without the expert/admin role have no Work tab in mobile, so for them the target is null (the row only marks read).

## 5. Error handling

- `errorMessage(e)` (web) maps backend codes, Postgres RLS errors (`42501`), auth errors and network failures to translated text, shown as Mantine notifications.
- Action buttons are disabled while a request is in flight (no double submit). A `CONFLICT` / `INVALID_TRANSITION` from an action shows "The case has changed, data reloaded" and refetches the case.
- Session: a 401 or an aal drop sends the user to the MFA gate with `?next=` preserving the location.
- Votes and decisions are irreversible → confirmation modal every time.
- Expired signed URL → silent re-request once, then an error message with a retry button.

## 6. Testing

- **pgTAP** (`supabase/tests/database/`): every bucket for every role (expert, committee, admin, admin+expert); an expert cannot see others' cases via `staff_queue`; aal1 and non-staff → `FORBIDDEN`; each filter; paging and `total_count`; `p_limit` clamp; `case_assigned` created once on assignment and on reassignment, not on unchanged value; `committee_review` notification to every committee member, not to the applicant.
- **Vitest:** `shared/staff/*` (moved tests; mobile Jest keeps running them through re-exports), `web/src/lib/*` (queue row mapping, filters ↔ URL query, `errorMessage`).
- **React Testing Library:** action bar per role and status, vote confirmation, MFA gate states, NoAccess.
- **Deno:** `notify` with `case_assigned` and `committee_review`, link with and without `PORTAL_URL`.
- **Manual run** on the local stack at the end of the plan: expert reviews with "committee" → two committee members vote → super admin approves → certificate issued; plus queue filters and version history.

## 7. Local run and deployment

- `npm run web:dev` → `http://localhost:5173` against the local Supabase. `web/.env.example`: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (no secrets; the service-role key never goes into the portal).
- Demo data (`supabase/demo/`): expert, two committee members and a super admin with fixed TOTP secrets, plus a one-liner to print the current code (as in `mobile/README.md`).
- `npm run web:build` → static `web/dist/`. `web/README.md` documents: SPA fallback to `index.html`, adding the portal URL to Supabase Auth redirect URLs, setting `PORTAL_URL` for `notify`.
- Root `README.md` gets a short "Web portal" section pointing to `web/README.md`.

## 8. Design

Same palette as mobile (navy `#0B1F3A`, white, steel grey `#7A8899`, GBR red `#C8102E` accent) as a Mantine theme; light and dark color schemes. Desktop-first (≥ 1280 px), usable down to 1024 px; no phone layout (staff use the mobile app on phones). Keyboard: `/` focuses search, `j`/`k` move between queue rows, `Enter` opens.
