# GBR — simple record submission (design)

Date: 2026-10-21. Decisions were agreed with the owner in the session of 2026-10-21; points marked **my call** are the builder's choice and can be overruled.

## 1. What and why

The 13-step submission wizard (evidence photos and videos, witnesses, payment, expert and committee review) is too heavy for how GBR actually works. GBR first talks to a person, decides whether the attempt can count as a record at all, and only then organises the attempt itself, offline. The app therefore needs a contact request, not a case file.

New flow: a signed-in user taps **«Подать рекорд»**, fills six fields and sends. GBR staff get an e-mail and a push, see the request in an admin area, and move it through four statuses (§4). The user gets an e-mail and a push when the status changes. Everything after that (calls, organising the attempt, the official record and certificate) happens outside this feature.

### Goals
- A person can send a request in under a minute from the app.
- GBR never misses a request: every new one reaches a fixed inbox by e-mail and the admins by push.
- Staff can triage requests from the phone (admin area of the same app) and from the web portal.
- The old wizard is gone from the product entirely.

### Non-goals
- Creating a registry record or certificate from a request. «Принято» means "we are ready to hold this attempt and will contact you", nothing more.
- Any in-app way to add a new official record. For now new records are added by the developer (Claude) on the owner's instruction, the way the IRWR import was done. A proper way is to be discussed later.
- Messaging between staff and the applicant inside the app. Staff contact people by phone or e-mail themselves.
- Payment. Stripe stays as unfinished code elsewhere; it is not part of this flow.
- Changes to the public registry, Verify, certificates or the IRWR import.

### Anti-goals (would be a failure even if it technically works)
- Status labels that suggest the record is officially registered.
- A request that is saved but nobody is told about it (e-mail silently not sent).
- Any leftover path into the old wizard (a button, a deep link, a "continue draft" screen).

## 2. Accounts and roles

One app, two kinds of accounts:
- **User** — a regular account. Must be signed in to submit. «Подать рекорд» for a signed-out person goes to sign-in / sign-up and returns to the form afterwards.
- **Admin** — a staff account. Sees the admin area (today's «Работа» tab, reworked). **My call:** admin = the existing `super_admin` staff role, with the existing MFA requirement (`aal2`). No new role.

Constraint: sign-up needs a working confirmation e-mail. On staging no mail provider is connected today, so Resend (or SMTP) must be connected before this feature can be tested end-to-end (§7).

## 3. The form

Fields (all required):

| Field | Notes |
|---|---|
| Имя | prefilled from the profile when known |
| Фамилия | prefilled when known |
| Возраст | whole number; **my call:** 1–120 |
| Телефон | prefilled from `profiles.phone`; free text with a light format check, international numbers allowed |
| Почта | prefilled from the account e-mail; editable (the person may want replies elsewhere) |
| Описание рекорда | multi-line, **my call:** 20–2000 characters |

After sending: a confirmation screen "Заявка отправлена. Мы свяжемся с вами по почте или телефону." **My call:** the applicant also gets a short "request received" e-mail.

**My call:** at most 5 requests per user per 24 hours (server-side), to stop spam to the inbox.

**My call:** the profile is not updated from the form; the form values are stored on the request only.

## 4. Statuses

| Status | Meaning (owner's words) | Applicant sees |
|---|---|---|
| Не просмотрена | just sent, nobody at GBR has opened it yet; the person can see GBR has not noticed it yet | «Не просмотрена» |
| На рассмотрении | the request was seen and is being discussed: can this count as a record | «На рассмотрении» |
| Принято | GBR is ready to hold this attempt and will contact the person about organising it; **not** an official record | «Принято — мы свяжемся с вами» |
| Отказано | GBR does not accept this record | «Отказано» |

A new request starts as «Не просмотрена». **My call:** the first time an admin opens it (app or portal), it moves to «На рассмотрении» automatically and the applicant is notified; the admin can still set any status by hand. The admin list shows «Не просмотрена» requests first and counts them on the tab.

After that, any status can be changed to any other by an admin (decisions can be revisited). Every change is written to the existing audit log with who and when. **My call:** an optional internal note per change, visible to staff only.

## 5. Notifications

**New request → staff**
- E-mail to one fixed inbox, set by configuration (`REQUESTS_INBOX_EMAIL`). The owner will supply the address; until then it is a placeholder. The e-mail contains all six fields and a link to the request in the portal.
- Push to every admin account's devices.

**Status change → applicant**
- E-mail and push: "Статус вашей заявки изменился: …". Information only; GBR contacts the person itself.

**Push is new work.** The app has no remote push today (only an in-app notifications list and e-mail). This needs Expo push notifications: storing each device's push token per account, asking for permission, and sending from the server. Push to iOS needs a development or store build, not Expo Go.

**My call:** both e-mails and pushes go through the existing `notifications` table and `notify` function, so a notification is recorded once and e-mailed once. A failed e-mail must be visible (logged and retried), never silently dropped.

Language: Russian and English, like the rest of the app; e-mails in the recipient's profile language. The staff inbox e-mail is in Russian (**my call**).

## 6. Where requests are seen

- **Applicant, app:** «Мои заявки» in the cabinet — list of own requests with date and status. **My call** (the owner did not object; it is the natural target of the push).
- **Admin, app:** the reworked «Работа» tab — list of all requests, newest first, filter by status; a request card with the six fields, tap-to-call and tap-to-mail, and the status buttons.
- **Admin, web portal:** the same list and card in the portal, replacing the old case queue.

## 7. Dependencies

- Mail provider (Resend) connected on staging, and later production. Without it neither sign-up confirmation nor request e-mails work. This is a prerequisite, not optional.
- The inbox address from the owner (placeholder until then).
- Expo / Apple / Google push credentials for real pushes.

## 8. Removing the old wizard

The owner wants the 13-step submission removed completely.

- Remove from the app: the wizard screens, evidence upload, witness screens and witness deep links, payment in submission, application message threads, drafts, and every entry point to them.
- Remove from the portal: the old case queue and case pages (expert/committee review, evidence, witnesses).
- Remove the Edge Functions that serve only that flow (`precheck`, `evidence-finalize`, `witness-invite`, `witness-confirm`, `payment-create-checkout`, `payment-refund`, `stripe-webhook`, `decide`), and their tests, docs and CI steps.
- **Keep:** the public registry, Verify, records and certificates (`record-manage`, `certificate-url`, `verify`), the IRWR import, accounts, consents, retention and account deletion.
- **My call:** database tables of the old flow stay for now. `records.application_id` points at `applications`, and staging holds test data, so dropping tables is a separate, later step once nothing reads them.

## 9. Staff roles

The owner does not want expert, committee or similar roles at all: GBR staff is three people (the owner, the owner's father, and the developer), and all of them are admins. The app is simple: a consumer sees the records and can submit a request; staff triage requests.

- Remove the `expert`, `committee`, `country_officer` and `finance` roles completely: from the role type, policies, helper functions, portal and app code, staff invite screen and tests. One staff role remains: admin (`super_admin`).
- Only admins see requests and get the "new request" push.
- Portal admin pages not tied to the old review (Records, Categories, Staff, Audit, Settings, Rules) stay, admin-only. **My call:** the Payments page goes with the finance role; Stripe code stays in the repo unfinished but has no screen.
- `decide` (the only in-app path that creates a record and certificate) is removed as part of §8. `record-manage` (correct, cancel, regenerate an existing record) stays.

## 10. Retention and account deletion

**My call, pending the lawyer's decision on retention periods:** requests follow the same retention setting as rejected applications: an «Отказано» request is deleted after that period; «Принято» and «На рассмотрении» are kept. When an applicant deletes their account, their requests are anonymised (name, phone, e-mail, age cleared; description and status kept for GBR's history). The privacy-policy note is updated to say so.

## 11. Left to the builder

- Table and column names, migration layout, RLS details (applicants read only their own requests; admins read all; nobody writes `status` directly except through a server function that also writes the audit log).
- Exact screen layout within the existing brand (light theme, navy #233C59, Montserrat).
- How the «Работа» tab and portal pages are restructured, as long as §6 holds.
- Order of work, as long as §7 is in place before the end-to-end check.
