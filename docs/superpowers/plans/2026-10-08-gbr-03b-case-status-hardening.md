# GBR Plan 3b+ — Case Status Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the server-side gaps behind the applicant's case screen (chat in drafts, empty resubmissions) and finish the notification loop (expert messages, evidence due reminders, deep links, unread badges, pre-check failure).

**Architecture:** Rules live in Postgres (RLS + triggers + `SECURITY DEFINER` helpers), verified by pgTAP in `supabase/tests/database/`. E-mail goes through the existing `notifications` → `notifications_dispatch` → `notify` Edge Function chain, so every new event is just a new `notifications.type`. The mobile app re-fetches on focus and pull-to-refresh; no Realtime, no push.

**Tech Stack:** Supabase (Postgres 17, pgTAP, pg_cron, pg_net), Deno Edge Functions, Expo / React Native, Jest, i18next.

**Spec:** decisions from the 2026-10-07 grilling session, recorded below (no separate spec file). Background: `docs/superpowers/notes/2026-10-05-applicant-app-handoff.md`.

## Decisions (source of truth for this plan)

| # | Decision |
|---|----------|
| D1 | Demo tools stay dev-only (`__DEV__ && EXPO_PUBLIC_DEMO_TOOLS === '1'`, already done in `93bf94f`); `supabase/demo/*.sql` is never applied to production. |
| D2 | Delivery: e-mail (existing) + re-fetch on focus / pull-to-refresh. No Realtime, no push in this plan. |
| D3 | Notification events: status change (exists), payment received (exists, `stripe-webhook`), **message from GBR** (new), **evidence due soon** (new). |
| D4 | `due_at` is informational: past due → shown as overdue, the applicant can still respond, nothing is automated. |
| D5 | Resubmit (`additional_evidence → under_review` by the applicant) requires at least one new evidence version **or** one applicant message since the open evidence request. Enforced on the server. |
| D6 | The applicant can write messages in every status except `draft`. |
| D7 | Read state: opening the notifications screen / the chat marks everything visible as read; unread badges on the bell and on the Messages button. |
| D8 | Tapping a notification opens the case (message notifications open the chat); e-mails carry a link to the same place. |
| D9 | Appeals are a separate feature; the timeline only displays the `appeal` status. |
| D10 | Pre-check failure (`pre_check → draft`): banner with reasons, payment stays counted, resubmission needs no new payment. |

## Global Constraints

- Error codes are `UPPER_SNAKE` raised with `errcode = 'P0001'`; the client maps them via `errors.<CODE>` in `mobile/src/locales/{en,ru}.json` (both files must have the same keys — `locales.test.ts`).
- Staff appear to applicants as "GBR"; never join staff profiles into applicant queries.
- New migrations: `supabase/migrations/20261008NNNNNN_<name>.sql`; new pgTAP files continue the numbering in `supabase/tests/database/`.
- After any schema change: `npm run db:types` (regenerates `shared/database.types.ts` and the Edge Functions copy).
- Run DB tests with `npm run db:test` (local stack must be up: `supabase start`).

## File Structure

```
supabase/migrations/
  20261008000100_messages_after_submit.sql   # Task 1: no chat in drafts
  20261008000200_resubmit_guard.sql          # Task 2: resubmit needs a response
  20261008000300_message_notifications.sql   # Task 3: notify applicant on staff message
  20261008000400_evidence_due_reminders.sql  # Task 4: pg_cron reminder 48h before due_at
supabase/tests/database/
  14_messages_after_submit.test.sql
  15_resubmit_guard.test.sql
  16_message_notifications.test.sql
  17_evidence_due_reminders.test.sql
supabase/functions/notify/handler.ts         # Tasks 3, 4: e-mail new types
supabase/functions/_shared/email-templates.ts# Tasks 3, 4, 5: templates + case link
mobile/src/lib/notifications.ts              # Tasks 3, 4, 5: texts, target route
mobile/src/lib/messages.ts                   # Task 6: unread count
mobile/src/lib/cases.ts                      # Task 7: pre-check failure info
mobile/src/app/application/[id]/status.tsx   # Tasks 6, 7
mobile/src/locales/{en,ru}.json              # all client tasks
```

---

### Task 1: No chat in drafts

**Files:**
- Create: `supabase/migrations/20261008000100_messages_after_submit.sql`
- Test: `supabase/tests/database/14_messages_after_submit.test.sql`

**Interfaces:**
- Produces: `public.application_accepts_messages(p_app uuid) returns boolean` (true when the application exists and is not `draft`).

- [ ] **Step 1: Write the failing test**

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(3);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@test.local');
insert into public.applications (id, applicant_id, category_id, title, country_code, status)
values ('31000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Draft case', 'KZ', 'draft'),
       ('31000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Submitted case', 'KZ', 'under_review');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ insert into public.messages (application_id, body)
  values ('31000000-0000-0000-0000-000000000001', 'hello?') $$,
  '42501', null, 'no messages on a draft');
select lives_ok($$ insert into public.messages (application_id, body)
  values ('31000000-0000-0000-0000-000000000002', 'question') $$,
  'messages on a submitted case');
reset role;
select is(public.application_accepts_messages('31000000-0000-0000-0000-000000000001'), false, 'helper: draft closed');

select * from finish();
rollback;
```

- [ ] **Step 2: Run it to verify it fails**

Run: `supabase test db supabase/tests/database/14_messages_after_submit.test.sql`
Expected: FAIL — test 1 inserts successfully (no throw), test 3 errors with `function public.application_accepts_messages(unknown) does not exist`.

- [ ] **Step 3: Write the migration**

```sql
-- Applicants write to GBR only after submitting (decision D6); a draft has nobody to answer.
create or replace function public.application_accepts_messages(p_app uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.applications a where a.id = p_app and a.status <> 'draft');
$$;
revoke execute on function public.application_accepts_messages(uuid) from public, anon;
grant execute on function public.application_accepts_messages(uuid) to authenticated;

drop policy "post messages on readable cases" on public.messages;
create policy "post messages on submitted cases" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.can_read_application(application_id)
              and public.application_accepts_messages(application_id));
```

- [ ] **Step 4: Run the test and the whole suite**

Run: `npm run db:test`
Expected: all files PASS (10_review.test.sql writes messages on an `additional_evidence` case, still allowed).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261008000100_messages_after_submit.sql supabase/tests/database/14_messages_after_submit.test.sql
git commit -m "fix(db): applicants cannot message GBR from a draft"
```

---

### Task 2: Resubmit requires a response

**Files:**
- Create: `supabase/migrations/20261008000200_resubmit_guard.sql`
- Test: `supabase/tests/database/15_resubmit_guard.test.sql`
- Modify: `mobile/src/locales/en.json`, `mobile/src/locales/ru.json` (`errors.RESPONSE_REQUIRED`)

**Interfaces:**
- Produces: error `RESPONSE_REQUIRED` (P0001) from `transition_application(app, 'under_review')` when the applicant resubmits without a response. `service_role` and `super_admin` bypass the check.
- "Response" = an `evidence_versions` row of the case, or a `messages` row sent by the applicant, with `created_at >=` the newest unresolved `evidence_requests.created_at`. (`>=` because tests run in one transaction where `now()` is constant.)

- [ ] **Step 1: Write the failing test**

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local');
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000e', 'expert');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, assigned_expert_id)
values ('32000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Message answer', 'KZ', 'under_review',
        '00000000-0000-0000-0000-00000000000e'),
       ('32000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'File answer', 'KZ', 'under_review',
        '00000000-0000-0000-0000-00000000000e');

select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select public.request_additional_evidence('32000000-0000-0000-0000-000000000001', 'Explain the timing', null);
select public.request_additional_evidence('32000000-0000-0000-0000-000000000002', 'Upload the uncut video', null);
reset role;

-- no response yet
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.transition_application('32000000-0000-0000-0000-000000000001', 'under_review') $$,
  'P0001', 'RESPONSE_REQUIRED', 'empty resubmission is refused');

-- answering with a message is enough
insert into public.messages (application_id, body)
  values ('32000000-0000-0000-0000-000000000001', 'The clock was started by the referee.');
select lives_ok($$ select public.transition_application('32000000-0000-0000-0000-000000000001', 'under_review') $$,
  'resubmission after a message');
reset role;

-- answering with a new evidence version is enough
insert into public.evidence_files (id, application_id, evidence_type, created_by)
  values ('42000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000002', 'video',
          '00000000-0000-0000-0000-00000000000a');
insert into public.evidence_versions (evidence_file_id, version, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
  values ('42000000-0000-0000-0000-000000000001', 1, 'a/32000000/uncut.mp4', 'uncut.mp4', 'video/mp4', 1024,
          repeat('a', 64), '00000000-0000-0000-0000-00000000000a');
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ select public.transition_application('32000000-0000-0000-0000-000000000002', 'under_review') $$,
  'resubmission after a new file');
reset role;

select is((select count(*)::int from public.applications
           where id in ('32000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000002')
             and status = 'under_review'), 2, 'both cases back in review');
select is((select count(*)::int from public.evidence_requests where resolved_at is null), 0, 'requests resolved');

select * from finish();
rollback;
```

(If `evidence_type` has no `'video'` value or the evidence triggers reject direct inserts, adjust the fixture to the enum / insert path in `20261004000600_evidence.sql`; the behaviour under test does not change.)

- [ ] **Step 2: Run it to verify it fails**

Run: `supabase test db supabase/tests/database/15_resubmit_guard.test.sql`
Expected: FAIL on test 1 — the transition succeeds instead of raising `RESPONSE_REQUIRED`.

- [ ] **Step 3: Write the migration**

```sql
-- Decision D5: the applicant returns a case only after answering the open evidence request
-- with a new evidence version or a message. Staff and system transitions are not checked.
create or replace function public.applications_resubmit_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_since timestamptz;
begin
  if auth.role() = 'service_role' or public.has_role('super_admin') then
    return new;
  end if;
  select max(r.created_at) into v_since from public.evidence_requests r
  where r.application_id = new.id and r.resolved_at is null;
  if v_since is null then
    return new;
  end if;
  if not exists (
       select 1 from public.evidence_versions v
       join public.evidence_files f on f.id = v.evidence_file_id
       where f.application_id = new.id and v.created_at >= v_since)
     and not exists (
       select 1 from public.messages m
       where m.application_id = new.id and m.sender_id = new.applicant_id and m.created_at >= v_since) then
    raise exception 'RESPONSE_REQUIRED' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger applications_resubmit_guard before update of status on public.applications
  for each row when (old.status = 'additional_evidence' and new.status = 'under_review')
  execute function public.applications_resubmit_guard();
```

- [ ] **Step 4: Run the whole DB suite**

Run: `npm run db:test`
Expected: all PASS. `10_review.test.sql` sends "Uploading now" after the request before resubmitting, so it keeps passing.

- [ ] **Step 5: Client error text**

Add to the `errors` object in `mobile/src/locales/en.json`:

```json
"RESPONSE_REQUIRED": "Add evidence or write a message to the expert before sending the application back."
```

and in `mobile/src/locales/ru.json`:

```json
"RESPONSE_REQUIRED": "Перед повторной отправкой добавьте доказательство или напишите эксперту сообщение."
```

Run: `cd mobile && npx jest src/lib/__tests__/locales.test.ts src/lib/__tests__/errors.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261008000200_resubmit_guard.sql supabase/tests/database/15_resubmit_guard.test.sql mobile/src/locales/en.json mobile/src/locales/ru.json
git commit -m "fix(db): resubmitting after an evidence request needs a file or a message"
```

---

### Task 3: Notify the applicant about messages from GBR

**Files:**
- Create: `supabase/migrations/20261008000300_message_notifications.sql`
- Test: `supabase/tests/database/16_message_notifications.test.sql`
- Modify: `supabase/functions/notify/handler.ts`, `supabase/functions/_shared/email-templates.ts`, `supabase/functions/tests/notify.test.ts`
- Modify: `mobile/src/lib/notifications.ts`, `mobile/src/lib/__tests__/notifications.test.ts`, locales

**Interfaces:**
- Produces: notification `type = 'message_received'`, `payload = {application_id, message_id}`; at most one **unread** `message_received` per application (a burst of staff messages yields one notification and one e-mail).

- [ ] **Step 1: Failing pgTAP test** — staff message on the applicant's case creates one `message_received`; a second staff message while the first is unread creates none; the applicant's own message creates none.
- [ ] **Step 2: Run** `supabase test db supabase/tests/database/16_message_notifications.test.sql` → FAIL (0 notifications).
- [ ] **Step 3: Migration**

```sql
create or replace function public.messages_notify_applicant() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_applicant uuid;
begin
  select a.applicant_id into v_applicant from public.applications a where a.id = new.application_id;
  if v_applicant is null or new.sender_id = v_applicant then
    return null;
  end if;
  if exists (select 1 from public.notifications n
             where n.user_id = v_applicant and n.type = 'message_received' and n.read_at is null
               and n.payload ->> 'application_id' = new.application_id::text) then
    return null;
  end if;
  insert into public.notifications (user_id, type, payload)
  values (v_applicant, 'message_received',
          jsonb_build_object('application_id', new.application_id, 'message_id', new.id));
  return null;
end $$;

create trigger messages_notify_applicant after insert on public.messages
  for each row execute function public.messages_notify_applicant();
```

- [ ] **Step 4:** `npm run db:test` → PASS.
- [ ] **Step 5: E-mail.** In `notify/handler.ts` extend `emailed` with `n.type === "message_received"`; in `email-templates.ts` add `message_received` to `EmailType` with en/ru subject "GBR: new message about your application" / "GBR: новое сообщение по заявке" (body must not include the message text — it may be long or sensitive; it says "Open the app to read it"). Add a case to `supabase/functions/tests/notify.test.ts` mirroring the `payment_received` test. Run `npm run fn:test` → PASS.
- [ ] **Step 6: Client text.** Test first in `notifications.test.ts`:

```ts
test('message from GBR', () => {
  expect(notificationText(n('message_received', { application_id: 'a1' }))).toBe(i18n.t('notifications.message_received'));
});
```

then in `notificationText`: `if (n.type === 'message_received') return t('notifications.message_received');` and locale keys `"message_received": "New message from GBR"` / `"Новое сообщение от GBR"`. Run `cd mobile && npx jest notifications` → PASS.
- [ ] **Step 7: Commit** `feat: notify applicants about messages from GBR`.

---

### Task 4: Evidence due reminder

**Files:**
- Create: `supabase/migrations/20261008000400_evidence_due_reminders.sql`
- Test: `supabase/tests/database/17_evidence_due_reminders.test.sql`
- Modify: notify handler + templates + test, client `notifications.ts` + test, locales

**Interfaces:**
- Produces: `evidence_requests.reminded_at timestamptz`; `public.send_evidence_due_reminders() returns integer` (count sent); cron job `evidence-due-reminders` hourly; notification `type = 'evidence_due'`, `payload = {application_id, due_at}`.

- [ ] **Step 1: Failing pgTAP test** — three open requests: due in 24h (reminded), due in 5 days (not), due in 24h but `reminded_at` set (not); a resolved request due in 24h (not). Calling `send_evidence_due_reminders()` returns 1 and sets `reminded_at`; a second call returns 0.
- [ ] **Step 2: Run** → FAIL (function missing).
- [ ] **Step 3: Migration**

```sql
alter table public.evidence_requests add column reminded_at timestamptz;

-- Decision D4: the deadline is informational; one reminder 48h before it, never an automatic decision.
create or replace function public.send_evidence_due_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  with due as (
    update public.evidence_requests r set reminded_at = now()
    from public.applications a
    where a.id = r.application_id and a.status = 'additional_evidence'
      and r.resolved_at is null and r.reminded_at is null
      and r.due_at is not null and r.due_at > now() and r.due_at <= now() + interval '48 hours'
    returning a.applicant_id, r.application_id, r.due_at
  )
  insert into public.notifications (user_id, type, payload)
  select applicant_id, 'evidence_due', jsonb_build_object('application_id', application_id, 'due_at', due_at)
  from due;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke execute on function public.send_evidence_due_reminders() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.schedule('evidence-due-reminders', '0 * * * *', $$select public.send_evidence_due_reminders()$$);
```

- [ ] **Step 4:** `npm run db:test` → PASS.
- [ ] **Step 5:** E-mail `evidence_due` (subject en "GBR: evidence is due soon", ru "GBR: скоро срок ответа по заявке"; body names `{due_date}` as `YYYY-MM-DD HH:MM UTC`), notify test; client text `notifications.evidence_due` "Additional evidence is due by {{date}}" / "Дополнительные доказательства нужно добавить до {{date}}" via `formatDate`; jest test first. `npm run fn:test`, `cd mobile && npx jest notifications` → PASS.
- [ ] **Step 6: Commit** `feat: remind applicants 48h before an evidence request is due`.

---

### Task 5: Notification target and e-mail deep link

**Files:**
- Modify: `mobile/src/lib/notifications.ts` (+ test), `mobile/src/app/notifications.tsx`, `mobile/src/lib/links.ts` (+ test), `supabase/functions/_shared/email-templates.ts` (+ `email.test.ts`)
- Create: `mobile/src/app/a/[id].tsx` (redirect route)

**Interfaces:**
- Produces: `notificationTarget(n: AppNotification): { pathname: '/application/[id]/status' | '/application/[id]/messages'; params: { id: string } } | null`; `applicationUrl(appId: string): string` = `${LINK_BASE}/a/${id}`.

- [ ] **Step 1:** jest tests: `message_received` → messages route; `status_changed` / `evidence_due` / `payment_received` → status route; no `application_id` → `null`. `applicationUrl('x')` ends with `/a/x`.
- [ ] **Step 2:** implement; `notifications.tsx` uses `notificationTarget` instead of its inline `router.push`.
- [ ] **Step 3:** `a/[id].tsx` → `<Redirect href={{ pathname: '/application/[id]/status', params: { id } }} />`.
- [ ] **Step 4:** case e-mails get a `{case_url}` line (`${APP_LINK_BASE}/a/${application_id}`; reuses the existing `APP_LINK_BASE`, read optionally in `notify/index.ts`, empty → no link line; anchored in HTML like `{link}`). Universal-link hosting itself is Plan 3d.
- [ ] **Step 5:** `cd mobile && npx jest && npx tsc --noEmit`, `npm run fn:test` → PASS. Commit `feat: notifications and e-mails open the case`.

---

### Task 6: Unread badge on Messages

**Files:**
- Modify: `mobile/src/lib/messages.ts`, `mobile/src/app/application/[id]/status.tsx`

**Interfaces:**
- Produces: `unreadMessageCount(appId: string, userId: string): Promise<number>` (rows with `sender_id <> userId` and `read_at is null`).

- [ ] **Step 1:** implement with `select('id', { count: 'exact', head: true })` like `unreadNotificationCount` (jest test of the filters in `messages.test.ts`); `loadCase` uses it for `CaseInfo.unreadMessages`, which the status screen already loads on focus and shows on the Messages button (since `8b21f45`).
- [ ] **Step 2:** check the bell badge in `(tabs)/cabinet.tsx` refreshes on focus (D2); fix if it only loads on mount.
- [ ] **Step 3:** verify in the app (`npm run demo:start`): staff message via SQL → badge appears; open chat → back → badge gone. Commit `feat: unread badge on case messages`.

---

### Task 7: Pre-check failure banner and timeline coverage

**Files:**
- Modify: `mobile/src/lib/cases.ts`, `mobile/src/lib/__tests__/cases.test.ts`, `mobile/src/app/application/[id]/status.tsx`, locales

**Interfaces:**
- Consumes: the reason of the latest `pre_check → draft` transition (audit/transition row written by `transition_application`; locate it in `20261004000300_audit.sql` / `precheck` function before coding).
- Produces: `CaseInfo.precheckFailure: string[] | null`; `buildTimeline` for `draft` with `paidAt` set → `draft:current, payment:done, …`.

- [ ] **Step 1:** failing jest tests for `buildTimeline`: `approved` (decision:done, certificate:current with note `afterApproval`), `committee_review` (review:current, note `committee`), `appeal` (decision:current, note `appeal`), `draft` + `paidAt` (draft:current, payment:done).
- [ ] **Step 2:** fix `buildTimeline` until they pass.
- [ ] **Step 3:** `loadCase` fills `precheckFailure`; status screen shows a warning banner listing the reasons with the "Fix and resubmit" path through the wizard (no payment step because the payment is `paid`).
  - **Not done (2026-10-08):** nothing produces `pre_check → draft`. The `precheck` function evaluates the draft *before* any transition and answers 422 `INCOMPLETE` while the application stays `draft`; the wizard already lists the reasons (`submitPrecheck` in `lib/precheck.ts`). The `('pre_check','draft','system')` row in `status_transitions` is unused. Revisit D10 (banner, `CaseInfo.precheckFailure`) only if a server-side path to that transition is added. `buildTimeline` still handles a paid `draft` (Step 1).
- [ ] **Step 4:** `cd mobile && npx jest && npx tsc --noEmit` → PASS. Commit `feat: pre-check failure banner, timeline for every status`.

---

## Out of scope

- Appeal form (D9), push notifications and Realtime (D2), automatic decisions on overdue requests (D4), staff screens (Plan 3c).
