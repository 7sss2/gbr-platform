# Database layer — handoff notes for Plans 2–4

Plan 1 (database) is complete on branch `feat/database`: 11 migrations, 11 pgTAP files, 215 tests passing, `supabase db lint` clean, types in `shared/database.types.ts`.

## Decisions made during execution (beyond the plan text)

- Evidence integrity: non-draft applications, evidence files and records can never be deleted (BEFORE DELETE guards); every insert-only table also blocks TRUNCATE; evidence versions are registered only by `register_evidence_version` (service_role), which locks the case and checks that the storage object exists in that case's folder.
- Witnesses: invite secrets live in the service-only `witness_invites` table. An invited witness's identity is frozen. Statements snapshot `witness_name`/`witness_email`. Clients never see `ip`/`user_agent`/`id_last4`; staff read them via `witness_statement_audit(witness_id)`. Statements can't be collected on closed cases.
- Audit log: `audit_row()` strips secret columns (`invite_token_hash`, `token_hash`).
- Decision authority: only `super_admin` approves or rejects. Committee votes are advisory. An expert refers a case to the committee only through `submit_expert_review(..., 'committee')`.
- Registry: Record ID and certificate formats must contain their scope tokens (`INVALID_ID_FORMAT`). Numbers never truncate. `create_record` and `issue_certificate` are idempotent (one active certificate per record). `holder_name` is snapshotted on the application at submit. Organizations used by a submitted case are frozen. `public_title` is keyed by the applicant's locale. `public_records` exposes `id` (for the "previous record" step).
- Who can assess evidence: `can_assess_application`, meaning super_admin, or the assigned expert while the case is `under_review`/`additional_evidence`. Country officers and committee members are read-only.
- Staff can read only the profiles and organizations of applicants on cases they can review (super_admin reads all).
- Grants: anon can read only languages, countries, active categories and their requirements, published rules, and `public_records`. Authenticated users have no TRUNCATE/REFERENCES/TRIGGER. Default privileges are fixed for new tables.
- Applicants may send messages in any case status (more lenient than spec §5).

## Plan 2 (Edge Functions) must

- `decide`: call `transition_application(app, 'approved'|'rejected')` with the super_admin user's JWT, then use service_role for `create_record` → `issue_certificate` → `transition_application(app, 'certified')`.
- `stripe-webhook`: call `mark_payment` first and `record_stripe_event` only after it succeeds (otherwise a failed update is skipped on Stripe's retry). Map only terminal events (`checkout.session.async_payment_failed`, `checkout.session.expired`) to `failed`.
- `precheck`: require the latest published `rule_versions` row. Compare the paid amount and currency with the current `application_fee(app)`. Detect duplicates.
- `evidence-finalize`: validate MIME type and size against the bucket limits before `register_evidence_version`.
- `account-delete`: anonymise the profile and ban or scrub the auth user. Never `auth.admin.deleteUser`, because FKs to `auth.users` have no `on delete`. Document why audit and evidence are retained.
- System transitions record `actor_id` as NULL. Pass the applicant id and a trusted IP/request id into the audit trail (extend `log_action` or add a service-only actor parameter).
- Organizations: the INSERT grant excludes `id`, so read the id from `returning`.

## Plan 3 (mobile app) must

- Never `select('*')` on `witness_statements`; list columns explicitly.
- Don't build author names by joining `profiles`. Non-super_admin staff can't read other staff profiles.
- Show a clear error when deleting a draft is blocked (payment row exists or a witness has signed).
- Before launch: pin the timezone used for the record year to UTC, and require a reason when cancelling a record (Control Center).

## Still deferred (low risk, revisit before launch)

- Records, record history and certificates are readable by any aal2 staff member (`is_staff()`).
- Search: no indexes; `%`/`_` aren't escaped in holder search.
- There is no latest-wins rule for multiple expert reviews. Appeals are unlimited and have no appellant column (appeals UI is phase 2).
- Various test-coverage gaps listed during review (negative paths for officers, committee, refunds).
