# GBR Plan 3c — Staff mode in the mobile app (design)

Date: 2026-10-08. Parent spec: `2026-10-04-gbr-mobile-design.md` §6.4 (interim staff mode until sub-project 2, the web Expert Portal). Builds on Plan 3b (`docs/superpowers/notes/2026-10-05-applicant-app-handoff.md`).

Mockups (iPhone, 390×844): `docs/design/mockup/Staff.html` (screens 1–8) and `docs/design/mockup/StaffActions.html` (screens 9–14).

## 1. Goal and scope

GBR experts and super admins work on submitted applications from the mobile app:

- **Expert:** queue of cases assigned to them, case view (fields, evidence, witnesses), in-app evidence viewer, accept/reject evidence with comments, request additional evidence, submit an expert review (approve / reject / committee).
- **Super admin:** all cases, assign or change the expert, final approve/reject through the `decide` Edge Function.
- Applicants see the evidence assessment (status + comments) signed "GBR".
- The dev-only demo approval (`demo_decide`, `EXPO_PUBLIC_DEMO_TOOLS`) is removed.

**Approach:** everything in `mobile/` on top of the existing backend. No migration or Edge Function changes: RLS, `assign_expert`, `request_additional_evidence`, `submit_expert_review`, `evidence_comments`, `witness_statement_audit` and `decide` already cover the flows. One new dependency: `expo-video`.

**Out of scope** (Known gaps for sub-project 2 / Plan 3d): committee voting UI; country officer and finance roles; appeals UI; notifying an expert about an assignment and queue SLAs (backend only creates notifications on status changes); evidence version history (only the current version is shown); MFA recovery codes (only an experimental Supabase feature behind `auth.experimental.recoveryCodes`; a super admin resets a lost factor in Studio instead); native in-app PDF rendering (PDFs open in the in-app browser); deleting orphaned draft files (from 3b).

## 2. Entry and MFA

- `useStaffRoles()` (`lib/staff/roles.ts`) reads the user's own `staff_roles` rows (readable at aal1). Users with `expert` or `super_admin` get a fifth tab **Work** (`app/(tabs)/work.tsx`); other users never see it. Roles reload when the session changes.
- `components/staff/MfaGate.tsx` picks one of three states from `mfaStep(aal, factors)` (`lib/staff/mfa.ts`, pure, tested):
  1. **enroll** — no verified TOTP factor: `supabase.auth.mfa.enroll({ factorType: 'totp' })`, show the QR (`totp.qr_code` SVG via `react-native-svg` `SvgXml`) and the secret as text, then a 6-digit code → `mfa.challengeAndVerify`. An unverified factor left from an abandoned attempt is removed (`mfa.unenroll`) before enrolling again.
  2. **verify** — verified factor, session at aal1: code entry → `challengeAndVerify`.
  3. **ready** — aal2: render the queue.
- Step-up only on the Work tab: the applicant part keeps working at aal1. aal2 lasts for the session (survives token refresh); after sign-out the code is needed again.
- Errors (`mfa_verification_failed`, expired code) are mapped to `MFA_CODE_INVALID` / `MFA_CODE_EXPIRED` and shown through `errorMessage`. If a role is revoked mid-session, RLS returns empty lists and actions fail with a translated `FORBIDDEN`; the tab disappears on the next role reload (session change).
- Lost authenticator: a super admin deletes the factor in Studio (Authentication → Users). Verifying a new factor signs the user out of every other session (Supabase behaviour). Both documented in `mobile/README.md`.
- Staff accounts: normal sign-up in the app, then the role is granted with SQL documented in the README (`insert into public.staff_roles (user_id, role) select id, 'expert' from auth.users where email = '…'`).

Mockups: screens 1–2.

## 3. Queue and assignment

- `lib/staff/queue.ts` loads applications (never drafts) with nested `expert_reviews(recommendation, created_at)`, category name and assigned expert id; limit 200, oldest `submitted_at` first; reload on tab focus and pull-to-refresh. RLS limits experts to their assigned cases.
- `bucketOf(app, roles, userId)` (pure, tested) puts each case in one chip:

| Chip | Expert | Super admin | Rule |
|---|---|---|---|
| To do | ✓ (default) | — | `under_review`, assigned to me |
| Unassigned | — | ✓ (default) | `under_review` or `additional_evidence`, no expert |
| Awaiting decision | — | ✓ | `committee_review`, or `under_review` whose latest expert review is approve/reject |
| In review | — | ✓ | other `under_review` with an expert |
| Waiting for applicant | ✓ | ✓ | `additional_evidence` |
| Finished | ✓ | ✓ | `approved` / `rejected` / `certified`, latest 50 |

  A user with both roles sees the super-admin chips plus "To do".
- Card (`components/staff/QueueCard.tsx`): application number, title, category · country · holder, status badge, "in review N days" (from `submitted_at`); super admin also sees the expert name and the recommendation badge; expert sees "evidence assessed X of Y".
- Assignment (super admin, on the case screen): `components/staff/ExpertPicker.tsx` bottom sheet lists `staff_roles` with role `expert` joined with `profiles.full_name` (super admins may read them), each with its open-case count computed from the loaded queue. `assignExpert(appId, expertId)` (`lib/staff/experts.ts`) calls `assign_expert`; `NOT_AN_EXPERT` / `FORBIDDEN` (own case) are translated.

Mockups: screens 3–5.

## 4. Case view and evidence

- Route `app/staff/case/[id].tsx`; data from `loadStaffCase(appId)` (`lib/staff/case.ts`) in parallel: the application, category requirements, `evidence_files` with the current version (file name, MIME, size, SHA-256, version, storage path), `evidence_comments`, `witnesses` and statements (explicit columns, never `select('*')` on `witness_statements`), `evidence_requests`, `expert_reviews`, the paid payment.
- Layout, top to bottom: header (number, status badge, title, holder, expert; super admin: assign/change expert) → details (category, result, date and place, description, measurement method, previous record, payment) and the `buildTimeline` timeline → evidence (requirement counters; per file: type, `EVD-…` number, name, size, version, assessment badge Accepted / Rejected / Not assessed, comment count) → witnesses (`components/staff/WitnessCard.tsx`: name, e-mail, status (`pending` / `verified` / `declined`), statement and signing time; "Details" calls `witness_statement_audit(witness_id)` on demand to show IP, user agent, ID last 4) → history (evidence requests, expert reviews) → actions (§5) → messages link.
- Evidence viewer `app/staff/evidence/[fileId].tsx` (`components/staff/EvidenceViewer.tsx`, `lib/staff/evidence.ts`): signed URL `storage.from('evidence').createSignedUrl(path, 600)`. Photo: full screen, pinch zoom on iOS (`ScrollView maximumZoomScale`), fit-to-width elsewhere. Video: `expo-video` player. PDF and other documents: "Open" in `expo-web-browser`. Below: metadata with the full SHA-256, Accept / Reject (`update evidence_files set status`), comments list and a new-comment field (`insert into evidence_comments (evidence_file_id, body)`).
- Read-only when the user cannot assess (`can_assess_application` is false: case closed, or the expert was replaced): the assess buttons and comment field are hidden; the server enforces it anyway.
- Applicant side: `EvidenceUploader` shows each file's assessment badge and its comments signed "GBR" (no author names, no `profiles` joins).

Mockups: screens 6–8.

## 5. Actions

`availableActions(roles, status, isAssignedToMe)` (pure, tested) drives `components/staff/ActionsPanel.tsx`:

- **Expert, assigned, `under_review`:**
  - *Request evidence* (`RequestEvidenceForm`): message (required, ≤ 5000), due date chips 7 / 14 / 30 days / none → `request_additional_evidence(p_app, p_message, p_due_at)`; status becomes `additional_evidence`, the applicant is notified and sees the request (3b).
  - *Submit review* (`ReviewForm`): assessment (required) + recommendation approve / reject / committee → `submit_expert_review`. Committee moves the case to `committee_review`; approve/reject keep `under_review` and surface it in the super admin's "Awaiting decision".
- **Super admin, `under_review` or `committee_review`:** the latest expert review on top; *Approve* — system confirmation ("A Record ID and a signed certificate will be issued. This can't be undone.") → `decide({ application_id, decision: 'approve' })`; *Reject* — required reason, confirmation → `decide({ …, decision: 'reject', reason })`, then **send the reason to the applicant as a message** (`decide` only writes it to the audit log, and the applicant's case screen points to the messages); *Request evidence* as above, only in `under_review` (`status_transitions` has no `committee_review → additional_evidence`).
- `lib/staff/actions.ts`: `requestEvidence`, `submitReview`, `decideApprove`, `decideReject` (decide first, message only on success). Buttons show a loading state; any error is translated and the case reloads (the status may have changed elsewhere).
- **Messages:** the existing `application/[id]/messages` screen gets staff labels from `senderLabel(senderId, me, applicantId)`: "You", the applicant's name, "GBR" for other staff. In staff mode `markMessagesRead` marks **only the applicant's messages** (`sender_id = applicant_id`): `messages.read_at` is shared, so marking other staff messages read would hide the applicant's unread badge.

Mockups: screens 9–14.

## 6. Demo removal and docs

- Delete `mobile/src/lib/demo.ts`, the "Demo: approve" button, `EXPO_PUBLIC_DEMO_TOOLS` (`write-env.sh`, `.env.example`, README).
- `supabase/demo/02_demo_flow.sql` shrinks to `drop function if exists` for `demo_decide`, `demo__as_admin`, `demo__as_system` (and the 3b-dropped `demo_pay` / `demo_submit`), so `npm run demo:setup` cleans existing local databases. `01_demo_data.sql` (registry demo records) stays.
- `mobile/README.md`: a "Staff mode" section (granting roles, resetting MFA, what each role sees, the TOTP one-liner for testing). Handoff note for sub-project 2 and Plan 3d.

## 7. Testing

- **Unit (Jest with React Compiler, no network):** `bucketOf`, `mfaStep` (including stale unverified factor), `availableActions`, `decideReject` ordering (no message when `decide` fails), staff `markMessagesRead` filter, `senderLabel`; existing locale-parity and no-Cyrillic tests cover new strings (en + ru).
- **End-to-end (Playwright on Expo web, port 8090, local stack + `fn:serve`):** applicant, expert and super admin (roles granted by SQL, MFA enrolled through the UI, codes from a Python standard-library TOTP one-liner documented in the README, checked against the RFC 6238 vector):
  1. applicant submits a case (as in the 3b E2E);
  2. super admin enrols MFA, finds it under "Unassigned", assigns the expert;
  3. expert enrols MFA, sees it under "To do" and does **not** see another unassigned case; plays the video, rejects a photo with a comment, requests evidence with a due date;
  4. applicant sees "Rejected" + the GBR comment, uploads a photo, resubmits;
  5. expert accepts the files and submits review "approve";
  6. super admin finds it under "Awaiting decision", approves → `certified`, the PDF certificate downloads (real `decide`), the record is in the registry;
  7. a second case is rejected with a reason → the applicant gets it as a message with the unread badge.
- `npm test`, `npx tsc --noEmit` (after `expo start` regenerated route types), `npx expo export --platform web` pass at the end of every task.
