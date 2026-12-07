# Staff mode — handoff notes for sub-project 2 (web Expert Portal) and Plan 3d

Plan 3c added an interim staff mode to `mobile/`: Work tab (`app/(tabs)/work.tsx`) behind TOTP MFA (`lib/staff/mfa.ts`, `components/staff/MfaGate.tsx`), queue (`lib/staff/queue.ts`), case view (`app/staff/case/[id].tsx`), evidence viewer (`app/staff/evidence/[fileId].tsx`), actions (`lib/staff/actions.ts`). No backend changes. The pure rules worth porting to the web portal: `bucketOf`, `availableActions`, `canAssess`, staff `markMessagesRead` (mark only the applicant's messages — `read_at` is shared).

## Known gaps

- No notification to an expert when a case is assigned, no SLA or deadline view in the queue — `notifications` are only created on status changes.
- The queue loads at most 200 non-draft cases ordered by submission date; a large backlog needs server-side paging and filters.
- Only the current version of an evidence file is shown; version history needs a viewer.
- PDFs open in the in-app browser, not a native viewer.
- Committee voting, country officer and finance roles, appeals — sub-project 2.
- MFA recovery codes are not used (experimental in Supabase); a super admin resets a lost factor in Studio.
- Deleting a draft still leaves its Storage objects (from 3b).
- Measurement units are stored as display text in the applicant's language (from 3b).
- `applications` has no measurement-method field, so the case view shows no "How it was measured" row (the spec lists one); adding it needs a migration and a wizard field.
- `('pre_check','draft','system')` exists in `status_transitions` but nothing performs it: `precheck` rejects incomplete drafts with `INCOMPLETE` before any transition. The pre-check failure banner (decision D10 of the case-status hardening plan) waits for a server path to that transition.
