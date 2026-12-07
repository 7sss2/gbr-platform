# Applicant app — handoff notes for Plan 3c (staff mode)

The applicant side of `mobile/` runs on the real backend (Plan 3b). Library layer: `mobile/src/lib/` — `callFunction`/`FunctionError`, `errorMessage` (codes → i18n), `i18n` (en/ru, `formatDate`), `DraftSaver`, `precheck`, `upload/*` (TUS + SHA-256 + `evidence-finalize`), `payments`, `witnesses`, `cases`, `messages`, `notifications`, `account`.

## Plan 3c must

- Done in Plan 3c — see `2026-10-08-staff-mode-handoff.md`.
- Staff features require MFA (aal2): enrol and verify TOTP with `supabase.auth.mfa` before showing staff screens; `has_role()` is false at aal1.
- Messages from staff appear to applicants as "GBR" (no profile joins). Staff UI may show staff names only to super admins.
- Evidence viewing for staff: signed URLs from Storage (`evidence` bucket) — RLS already lets reviewers read objects of cases they can review. Witness statements: select explicit columns, use `witness_statement_audit(witness_id)` for IP/user agent.
- Reuse `EvidenceUploader` read-only (`editable={false}`) for the file list, and `buildTimeline` for the case timeline.

## Working on the app

- Jest compiles with React Compiler (`supportsReactCompiler` in the `jest.transform` caller of `mobile/package.json`), exactly like Metro. The compiler caches argument-free calls for a whole mount: derive render values from props, state or hook results (e.g. `i18n.language`), not from module-level getters such as `currentLang()`.
- `npx tsc --noEmit` checks routes against `mobile/.expo/types/router.d.ts`, which only `expo start` regenerates (not `expo export`). After adding a screen, start the dev server once before running `tsc`.
- Auth uses PKCE (`flowType: 'pkce'`). The local auth redirect allow-list (`supabase/config.toml`) has `gbr://**`, `exp://**` and `http://localhost:8090/**` — run Expo web on port 8090 to test e-mail links in a browser.

## Known gaps (for 3c/3d)

- Deleting a draft from the cabinet removes the `applications` row (evidence rows cascade) but not its objects in the `evidence` bucket: clients have no delete policy on `storage.objects`, and only `account-delete` cleans draft files. The confirmation text therefore promises only the draft. Needs a server-side draft-delete function or a cleanup job for orphaned objects.
- True background uploads (app killed) are not supported; an interrupted upload resumes when the user taps "Try again" with the same file (fingerprint = app + size + SHA-256).
- Password reset links from the local stack point at `127.0.0.1` and only work on the Mac (Expo web); real domains come with Plan 3d.
- Only `status_changed` and `payment_received` notifications have texts.
- The measurement unit is stored as display text in the language the applicant used in step 5 (e.g. "times"), so the registry shows it untranslated in other languages. A unit code translated at display time would fix it.
- After account deletion the app lands on the signed-out cabinet rather than Home (the profile screen's "no session" redirect wins the race with `router.replace('/')`).
- App name, icons, bundle ids, universal links, dark mode and Sign in with Apple are Plan 3d.
