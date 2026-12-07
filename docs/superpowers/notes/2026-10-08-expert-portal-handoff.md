# Expert Portal (2a) — handoff notes for 2b (Control Center) and later work

Built: `web/` (Vite + React + Mantine), `shared/staff/` (pure rules shared with `mobile/`), migrations `20261008000500_staff_queue.sql` (server-side queue: `staff_bucket`, `staff_buckets_for`, `staff_queue`, `staff_queue_counts`) and `20261008000600_staff_notifications.sql` (`case_assigned`, `committee_review`), `notify` templates with `PORTAL_URL` links, demo staff/cases (`npm run demo:staff`).

## Known gaps

- Mobile staff mode still uses its own client-side `bucketOf` and the 200-case limit; it could switch to `staff_queue`.
- Committee members lose sight of a case once it leaves `committee_review` (RLS `can_review_application`).
- Notifications are polled every 60 s; no Realtime subscription.
- Country officer and finance roles, appeals, reports, Control Center (categories, fees, evidence matrix, rules, staff and roles) — 2b.
- No Playwright E2E; the end-to-end check is manual (plan Task 15). It passed on 2026-10-10 (assign → bell → evidence versions and assessment → evidence request with a deadline → two committee votes → approve with Record ID and certificate; RU and both themes). Fixed on the way: a session whose user was deleted now signs out instead of a dead "Try again"; PDFs get an "open in a new tab" link for browsers without a PDF viewer; the vote confirmation names the chosen vote; the queue table scrolls inside its card on narrow screens and never truncates the status; demo cases are paid and created before they are submitted.
- `fn:test` writes rows into the local database (e.g. an `under_review` case without a number); run `npm run db:reset` before a demo.
- Hosting not chosen; `web/README.md` lists what the host must do.
- Carried over from 3c: MFA recovery codes, orphaned draft files, measurement method field, pre-check failure path.
