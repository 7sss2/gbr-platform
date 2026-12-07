# GBR 2b-1 — Control Center: configuration — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the GBR super admin manage categories with fees and the evidence matrix, rule versions, staff and roles, countries and settings in the web portal instead of Supabase Studio.

**Architecture:** A super-admin-only "Control Center" section of the existing `web/` app (same sign-in, MFA gate, Mantine, i18n, `useLoad`). Countries are written directly through new RLS policies; everything that needs a concurrency check or an invariant goes through `security definer` RPCs (category save, matrix replace, rules save/publish, staff roles, settings). Invitations go through a new `staff-invite` Edge Function that creates the auth user with `auth.admin.generateLink` and mails a `/welcome` link through the existing Resend mailer. Existing audit triggers record every change.

**Tech Stack:** Postgres/Supabase (RLS, plpgsql, pgTAP), Deno Edge Functions (`@std/assert` integration tests against local Supabase), Vite + React 19 + Mantine 8 + React Router 7 + i18next, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-10-13-gbr-control-center-config-design.md`

## Global Constraints

- Every write path requires `public.has_role('super_admin')`, which already requires an `aal2` JWT. RPCs raise `FORBIDDEN` (`errcode P0001`) otherwise.
- RPCs: `language plpgsql security definer set search_path = ''`, fully qualified names, `revoke execute ... from public, anon`, then `grant execute ... to authenticated` (or `service_role` only where stated).
- Error codes are raised as the exception message (`raise exception 'CODE' using errcode = 'P0001'`, not-found codes use `P0002`), so `web/src/lib/errors.ts` → `errorCode()` reads them from `message`.
- Translatable fields are `jsonb` objects keyed by language code. EN and RU are required; KK and TR are optional and stored only when non-empty.
- Fees are stored as integer cents; the UI shows and accepts major units.
- Categories and countries are never deleted. Category `slug` and country `code` never change after creation.
- A published rules version is immutable; corrections are a new version.
- Record ID format must contain `{YYYY}`, `{CC}` and `{SEQn}`; certificate number format must contain `{YYYY}` and `{SEQn}` (same checks as `allocate_record_id` / `allocate_certificate_number`). Both lock once `public.records` has a row.
- Every new UI string exists in both `web/src/locales/en.json` and `ru.json` with the same placeholders (`locales.test.ts` enforces it).
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Run `npm run db:reset` before `npm run db:test`: `fn:test` leaves rows (records) in the local database.

Deviations from the spec, decided while planning (spec intent kept):

- Country `code` is protected by a column-level grant (`grant update (name)`) instead of a trigger; an attempt fails with `PG_42501`. No `IMMUTABLE_FIELD` code is needed.
- The invite link is built by the function (`PORTAL_URL/welcome?token_hash=…&type=invite`) and verified in the browser with `supabase.auth.verifyOtp`; it never passes through an Auth redirect, so no Redirect URL entry is needed. Auth `otp_expiry` goes to 86400 s (24 h) so the link lives a day.
- Direct writes to `staff_roles` are revoked; all role changes go through `staff_set_roles` (UI) or `staff_apply_roles` (service role, used by `staff-invite`), so the self-demotion and last-super-admin guards cannot be bypassed.
- Reading settings goes through `admin_settings()` (settings has no select policy).
- `rule_drafts_affected()` counts drafts that have accepted any rules version: every one of them must accept a newly published version, which is what the confirmation needs to say.
- `staff-invite` decides "invite again" by `email_confirmed_at` (an unconfirmed invitee can be re-invited; Auth refuses `invite` for confirmed accounts), not by `last_sign_in_at`.
- Countries are edited in a small modal per row (code + names by language) rather than inline cells: the names have four languages.

## Review Focus

- Two admins editing the same category: the second save must get `CONFLICT` and a reload, never silently overwrite → pgTAP test in Task 1, page test in Task 8.
- An invite link opened twice (React StrictMode double effect, or a second click): the single-use token must be verified once per page load → `verifyInvite` test in `welcome.test.ts`, Task 12.
- An admin types fees with a comma (`150,50`) or spaces, as RU users do → `toCents` tests in Task 5.
- Saving a category whose matrix fails (duplicate type) after the basics were saved: the page must keep the edits, show the error and use the new `updated_at` on retry → page test in Task 8.
- Removing the `expert` role from someone with open cases must warn with the count before applying → drawer test in Task 10.

---

## File map

```
supabase/migrations/20261013000100_cc_categories.sql        Task 1  categories, matrix, countries, audit_row(code)
supabase/migrations/20261013000200_cc_rules_settings.sql    Task 2  rules RPCs + immutability, settings RPCs
supabase/migrations/20261013000300_cc_staff.sql             Task 3  staff roles RPCs, directory, auth_user_by_email
supabase/tests/database/20_cc_categories.test.sql           Task 1
supabase/tests/database/21_cc_rules_settings.test.sql       Task 2
supabase/tests/database/22_cc_staff.test.sql                Task 3
shared/database.types.ts, supabase/functions/_shared/database.types.ts   regenerated in Task 3
supabase/functions/staff-invite/{handler,index}.ts          Task 4
supabase/functions/_shared/email-templates.ts               Task 4  staff_invite, staff_roles_granted
supabase/functions/_shared/http.ts                          Task 4  DB_ERRORS += COUNTRY_REQUIRED, USER_NOT_FOUND, BAD_REQUEST
supabase/functions/tests/staff-invite.test.ts               Task 4
supabase/config.toml                                        Task 4  [functions.staff-invite], otp_expiry
web/src/lib/admin/text.ts, money.ts, matrix.ts, formats.ts  Task 5  pure helpers (+ __tests__)
web/src/test/render.tsx                                     Task 6  renderRoutes (data router, needed by useBlocker)
web/src/components/admin/RequireSuperAdmin.tsx, AdminLayout.tsx    Task 6
web/src/components/AppLayout.tsx, web/src/router.tsx        Task 6
web/src/lib/admin/categories.ts                             Task 7
web/src/pages/admin/CategoriesPage.tsx                      Task 7
web/src/components/admin/TextFields.tsx, MatrixEditor.tsx, useUnsavedGuard.ts   Task 8
web/src/pages/admin/CategoryPage.tsx                        Task 8
web/src/lib/admin/rules.ts, web/src/pages/admin/RulesPage.tsx, RuleVersionPage.tsx   Task 9
web/src/lib/admin/staff.ts, web/src/pages/admin/StaffPage.tsx, components/admin/InviteModal.tsx, StaffDrawer.tsx   Task 10
web/src/lib/admin/settings.ts, web/src/pages/admin/SettingsPage.tsx   Task 11
web/src/pages/WelcomePage.tsx, web/src/lib/errors.ts        Task 12
scripts/demo-staff.ts, web/README.md, docs/superpowers/notes/2026-10-13-control-center-config-handoff.md   Task 13
```

---

### Task 1: Categories, evidence matrix and countries in the database

**Files:**
- Create: `supabase/migrations/20261013000100_cc_categories.sql`
- Test: `supabase/tests/database/20_cc_categories.test.sql`

**Interfaces:**
- Produces (SQL):
  - `public.require_super_admin() returns void` — raises `FORBIDDEN` unless `has_role('super_admin')`. Used by Tasks 2–3.
  - `public.category_save(p_id uuid, p_row jsonb, p_expected timestamptz) returns public.record_categories`. `p_row` keys: `slug` (insert only), `name`, `description`, `fee_individual`, `fee_organization`, `currency`, `min_witnesses`, `active`. Errors: `FORBIDDEN`, `TRANSLATION_MISSING`, `SLUG_TAKEN`, `BAD_REQUEST`, `CONFLICT`, `CATEGORY_NOT_FOUND` (P0002).
  - `public.category_requirements_replace(p_category uuid, p_rows jsonb, p_expected timestamptz) returns timestamptz` (the category's new `updated_at`). Rows: `{evidence_type, min_count, required, description}`. Errors: `FORBIDDEN`, `CONFLICT`, `DUPLICATE_EVIDENCE_TYPE`, `BAD_REQUEST`, `CATEGORY_NOT_FOUND`.
  - `public.category_drafts_count(p_category uuid) returns int`.
  - Policies: super admin reads all categories and requirements; an applicant reads the categories (and their requirements) of their own applications; super admin inserts countries and updates country names.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/database/20_cc_categories.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000005', 's@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local');
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000005', 'super_admin'),
  ('00000000-0000-0000-0000-00000000000e', 'expert');

-- who may write
select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select public.category_save(null,
  '{"slug":"x","name":{"en":"X","ru":"Х"},"fee_individual":1,"fee_organization":1}'::jsonb, null) $$,
  'P0001', 'FORBIDDEN', 'an expert cannot create a category');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005', 'aal1');
set local role authenticated;
select throws_ok($$ select public.category_save(null,
  '{"slug":"x","name":{"en":"X","ru":"Х"},"fee_individual":1,"fee_organization":1}'::jsonb, null) $$,
  'P0001', 'FORBIDDEN', 'a super admin without MFA cannot create a category');
reset role;

-- create and validate
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ select public.category_save(null,
  '{"slug":"cc-test","name":{"en":"Test","ru":"Тест"},"fee_individual":1000,"fee_organization":5000,"currency":"usd","min_witnesses":1}'::jsonb,
  null) $$, 'super admin creates a category');
select is((select currency::text from public.record_categories where slug = 'cc-test'), 'USD', 'currency is stored upper-case');
select throws_ok($$ select public.category_save(null,
  '{"slug":"sport","name":{"en":"Dup","ru":"Дубль"},"fee_individual":1,"fee_organization":1}'::jsonb, null) $$,
  'P0001', 'SLUG_TAKEN', 'a used slug is refused');
select throws_ok($$ select public.category_save(null,
  '{"slug":"only-en","name":{"en":"Only"},"fee_individual":1,"fee_organization":1}'::jsonb, null) $$,
  'P0001', 'TRANSLATION_MISSING', 'a name without Russian is refused');
select throws_ok($$ select public.category_save((select id from public.record_categories where slug = 'cc-test'),
  '{"name":{"en":"T2","ru":"Т2"},"fee_individual":1,"fee_organization":1}'::jsonb, '2000-01-01'::timestamptz) $$,
  'P0001', 'CONFLICT', 'a stale updated_at is a conflict');

-- evidence matrix
select throws_ok($$ select public.category_requirements_replace(id,
  '[{"evidence_type":"video","min_count":1,"required":true},{"evidence_type":"video","min_count":2,"required":false}]'::jsonb,
  updated_at) from public.record_categories where slug = 'cc-test' $$,
  'P0001', 'DUPLICATE_EVIDENCE_TYPE', 'a type may appear once');
select lives_ok($$ select public.category_requirements_replace(id,
  '[{"evidence_type":"photo","min_count":2,"required":true,"description":{"en":"Photos","ru":"Фото"}}]'::jsonb,
  updated_at) from public.record_categories where slug = 'cc-test' $$, 'matrix is replaced');
select is((select count(*)::int from public.category_requirements r
           join public.record_categories c on c.id = r.category_id where c.slug = 'cc-test'), 1,
  'the matrix holds exactly the new rows');
reset role;

-- a draft on the category, then switch it off
insert into public.applications (id, applicant_id, category_id, title, country_code, status)
values ('33000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        (select id from public.record_categories where slug = 'cc-test'), 'Draft on test', 'KZ', 'draft');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select is(public.category_drafts_count((select id from public.record_categories where slug = 'cc-test')), 1,
  'one draft uses the category');
select lives_ok($$ select public.category_save(id, jsonb_build_object(
    'name', name, 'description', description, 'fee_individual', fee_individual, 'fee_organization', fee_organization,
    'currency', currency, 'min_witnesses', min_witnesses, 'active', false), updated_at)
  from public.record_categories where slug = 'cc-test' $$, 'super admin switches the category off');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000a', 'aal1');
set local role authenticated;
select is((select name ->> 'en' from public.record_categories where slug = 'cc-test'), 'Test',
  'the draft owner still reads the switched-off category');
select is((select count(*)::int from public.category_requirements r
           join public.record_categories c on c.id = r.category_id where c.slug = 'cc-test'), 1,
  '... and its requirements');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000b', 'aal1');
set local role authenticated;
select is((select count(*)::int from public.record_categories where slug = 'cc-test'), 0,
  'another user does not see it');
reset role;

-- countries
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ insert into public.countries (code, name) values ('FR', '{"en":"France","ru":"Франция"}') $$,
  'super admin adds a country');
select throws_ok($$ update public.countries set code = 'FX' where code = 'FR' $$, '42501', null,
  'a country code cannot change');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ insert into public.countries (code, name) values ('DE', '{"en":"Germany","ru":"Германия"}') $$,
  '42501', null, 'an expert cannot add a country');
reset role;

-- audit
select is((select count(*)::int from public.audit_log
           where entity = 'countries' and entity_id = 'FR' and actor_id = '00000000-0000-0000-0000-000000000005'), 1,
  'a country insert is audited under its code');
select ok(exists (select 1 from public.audit_log where entity = 'record_categories' and action = 'insert'
                  and actor_id = '00000000-0000-0000-0000-000000000005'), 'a category insert is audited');

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run db:reset && npm run db:test`
Expected: `20_cc_categories.test.sql` fails with `function public.category_save(...) does not exist`; all other files pass.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20261013000100_cc_categories.sql`:

```sql
-- 2b-1 Control Center: categories, evidence matrix, countries.

create or replace function public.require_super_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role('super_admin') then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
end $$;

-- Reads: super admin sees everything; an applicant keeps seeing the category of their own application
-- after it is switched off (the existing "active ... readable" policies still serve everyone else).
create policy "super admin reads all categories" on public.record_categories
  for select to authenticated using (public.has_role('super_admin'));
create policy "applicant reads categories of own applications" on public.record_categories
  for select to authenticated
  using (exists (select 1 from public.applications a
                 where a.category_id = record_categories.id and a.applicant_id = auth.uid()));
create policy "super admin reads all requirements" on public.category_requirements
  for select to authenticated using (public.has_role('super_admin'));
create policy "applicant reads requirements of own applications" on public.category_requirements
  for select to authenticated
  using (exists (select 1 from public.applications a
                 where a.category_id = category_requirements.category_id and a.applicant_id = auth.uid()));

-- Countries: written directly by the super admin; the code is fixed after insert (no update grant on it).
create policy "super admin adds countries" on public.countries
  for insert to authenticated with check (public.has_role('super_admin'));
create policy "super admin renames countries" on public.countries
  for update to authenticated using (public.has_role('super_admin')) with check (public.has_role('super_admin'));
grant insert (code, name) on public.countries to authenticated;
grant update (name) on public.countries to authenticated;
alter table public.countries add constraint countries_name_required
  check (coalesce(btrim(name ->> 'en'), '') <> '' and coalesce(btrim(name ->> 'ru'), '') <> '');

-- audit_row: countries are keyed by `code`
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- Secret columns never stored in audit snapshots; add future secrets here.
  v_secret text[] := array['invite_token_hash', 'token_hash'];
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) - v_secret end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) - v_secret end;
begin
  insert into public.audit_log (actor_id, action, entity, entity_id, old_value, new_value, ip)
  values (auth.uid(), lower(tg_op), tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'user_id', v_old ->> 'user_id',
                   v_new ->> 'witness_id', v_old ->> 'witness_id', v_new ->> 'key', v_old ->> 'key',
                   v_new ->> 'code', v_old ->> 'code'),
          v_old, v_new, public.request_ip());
  return null;
end $$;

create trigger countries_audit after insert or update or delete on public.countries
  for each row execute function public.audit_row();

-- Strips empty translations; requires en and ru when p_required.
create or replace function public.clean_text(p jsonb, p_required boolean) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v jsonb := '{}'::jsonb;
  k text;
  t text;
begin
  if p is not null and jsonb_typeof(p) <> 'object' then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  for k, t in select key, btrim(value) from jsonb_each_text(coalesce(p, '{}'::jsonb)) loop
    if t <> '' then v := v || jsonb_build_object(k, t); end if;
  end loop;
  if p_required and (v ->> 'en' is null or v ->> 'ru' is null) then
    raise exception 'TRANSLATION_MISSING' using errcode = 'P0001';
  end if;
  return v;
end $$;

create or replace function public.category_save(p_id uuid, p_row jsonb, p_expected timestamptz)
returns public.record_categories
language plpgsql security definer set search_path = '' as $$
declare
  v public.record_categories;
  v_name jsonb;
  v_description jsonb;
begin
  perform public.require_super_admin();
  v_name := public.clean_text(p_row -> 'name', true);
  v_description := public.clean_text(p_row -> 'description', false);
  begin
    if p_id is null then
      if coalesce(p_row ->> 'slug', '') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
        raise exception 'BAD_REQUEST' using errcode = 'P0001';
      end if;
      insert into public.record_categories
        (slug, name, description, fee_individual, fee_organization, currency, min_witnesses, active)
      values (p_row ->> 'slug', v_name, v_description,
              (p_row ->> 'fee_individual')::integer, (p_row ->> 'fee_organization')::integer,
              upper(coalesce(p_row ->> 'currency', 'USD')), coalesce((p_row ->> 'min_witnesses')::integer, 0),
              coalesce((p_row ->> 'active')::boolean, true))
      returning * into v;
    else
      update public.record_categories set
        name = v_name,
        description = v_description,
        fee_individual = (p_row ->> 'fee_individual')::integer,
        fee_organization = (p_row ->> 'fee_organization')::integer,
        currency = upper(coalesce(p_row ->> 'currency', currency)),
        min_witnesses = coalesce((p_row ->> 'min_witnesses')::integer, min_witnesses),
        active = coalesce((p_row ->> 'active')::boolean, active)
      where id = p_id and updated_at = p_expected
      returning * into v;
      if not found then
        if exists (select 1 from public.record_categories where id = p_id) then
          raise exception 'CONFLICT' using errcode = 'P0001';
        end if;
        raise exception 'CATEGORY_NOT_FOUND' using errcode = 'P0002';
      end if;
    end if;
  exception
    when unique_violation then raise exception 'SLUG_TAKEN' using errcode = 'P0001';
    when check_violation or not_null_violation or invalid_text_representation
      or numeric_value_out_of_range or string_data_right_truncation then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end;
  return v;
end $$;

create or replace function public.category_requirements_replace(p_category uuid, p_rows jsonb, p_expected timestamptz)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_updated timestamptz;
begin
  perform public.require_super_admin();
  if jsonb_typeof(coalesce(p_rows, 'null'::jsonb)) <> 'array' then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  select updated_at into v_updated from public.record_categories where id = p_category for update;
  if not found then
    raise exception 'CATEGORY_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_updated is distinct from p_expected then
    raise exception 'CONFLICT' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e
             group by e ->> 'evidence_type' having count(*) > 1) then
    raise exception 'DUPLICATE_EVIDENCE_TYPE' using errcode = 'P0001';
  end if;
  begin
    delete from public.category_requirements where category_id = p_category;
    insert into public.category_requirements (category_id, evidence_type, min_count, required, description)
    select p_category, (e ->> 'evidence_type')::public.evidence_type, (e ->> 'min_count')::integer,
           coalesce((e ->> 'required')::boolean, true), public.clean_text(e -> 'description', false)
    from jsonb_array_elements(p_rows) e;
  exception
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end;
  update public.record_categories set updated_at = now() where id = p_category returning updated_at into v_updated;
  return v_updated;
end $$;

create or replace function public.category_drafts_count(p_category uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return (select count(*)::integer from public.applications where category_id = p_category and status = 'draft');
end $$;

revoke execute on function public.require_super_admin(), public.clean_text(jsonb, boolean),
  public.category_save(uuid, jsonb, timestamptz), public.category_requirements_replace(uuid, jsonb, timestamptz),
  public.category_drafts_count(uuid) from public, anon;
grant execute on function public.require_super_admin(), public.clean_text(jsonb, boolean),
  public.category_save(uuid, jsonb, timestamptz), public.category_requirements_replace(uuid, jsonb, timestamptz),
  public.category_drafts_count(uuid) to authenticated;
```

Note on `set_updated_at`: the trigger sets `updated_at := now()` on every update; `now()` is the transaction start, so the value returned by `category_save` and `category_requirements_replace` is exactly what the next call must pass back. The client must keep it as the string PostgREST returned (microseconds) and never round-trip it through `Date`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm run db:reset && npm run db:test`
Expected: all files pass, `20_cc_categories.test.sql .. ok`.

- [ ] **Step 5: Lint and commit**

Run: `npm run db:lint`
Expected: no warnings for the new functions.

```bash
git add supabase/migrations/20261013000100_cc_categories.sql supabase/tests/database/20_cc_categories.test.sql
git commit -m "feat(db): super admin manages categories, evidence matrix and countries

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Rule versions and settings in the database

**Files:**
- Create: `supabase/migrations/20261013000200_cc_rules_settings.sql`
- Test: `supabase/tests/database/21_cc_rules_settings.test.sql`

**Interfaces:**
- Consumes: `public.require_super_admin()`, `public.clean_text(jsonb, boolean)` (Task 1).
- Produces (SQL):
  - `public.rule_version_save(p_id uuid, p_version text, p_body jsonb) returns public.rule_versions` — draft create/update. Errors: `FORBIDDEN`, `BAD_REQUEST`, `VERSION_TAKEN`, `IMMUTABLE_ROW`, `RULES_NOT_FOUND` (P0002).
  - `public.rule_version_publish(p_id uuid) returns integer` — number of drafts that must re-accept. Errors: `FORBIDDEN`, `RULES_TEXT_MISSING`, `IMMUTABLE_ROW`, `RULES_NOT_FOUND`.
  - `public.rule_drafts_affected() returns integer` — drafts that have accepted some rules version (each must re-accept a newly published one).
  - Trigger: a published version cannot be updated or deleted by anyone (`IMMUTABLE_ROW`).
  - `public.settings_update(p_key text, p_value jsonb) returns void`. Errors: `FORBIDDEN`, `SETTING_UNKNOWN`, `BAD_FORMAT`, `FORMAT_LOCKED`.
  - `public.admin_settings() returns jsonb` → `{"support_email": text, "record_id_format": text, "certificate_number_format": text, "formats_locked": boolean}`.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/database/21_cc_rules_settings.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000005', 's@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local');
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000005', 'super_admin'),
  ('00000000-0000-0000-0000-00000000000e', 'expert');

-- rules
select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select public.rule_version_save(null, '2.0', '{"en":"Rules"}') $$,
  'P0001', 'FORBIDDEN', 'an expert cannot write rules');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ select public.rule_version_save(null, '2.0', '{"en":"Rules v2"}') $$, 'super admin creates a draft');
select throws_ok($$ select public.rule_version_save(null, '1.0', '{"en":"x"}') $$,
  'P0001', 'VERSION_TAKEN', 'a used version number is refused');
select throws_ok($$ select public.rule_version_publish((select id from public.rule_versions where version = '2.0')) $$,
  'P0001', 'RULES_TEXT_MISSING', 'publishing needs the Russian text');
select lives_ok($$ select public.rule_version_save((select id from public.rule_versions where version = '2.0'), '2.0',
  '{"en":"Rules v2","ru":"Правила v2"}') $$, 'the draft is updated');
reset role;

insert into public.applications (id, applicant_id, category_id, title, country_code, status, rules_version_id, rules_accepted_at)
values ('33000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Draft with rules', 'KZ', 'draft',
        (select id from public.rule_versions where version = '1.0'), now());

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select is(public.rule_drafts_affected(), 1, 'one draft has accepted rules');
select is(public.rule_version_publish((select id from public.rule_versions where version = '2.0')), 1,
  'publish reports the drafts that must re-accept');
select throws_ok($$ select public.rule_version_save((select id from public.rule_versions where version = '2.0'), '2.0',
  '{"en":"changed","ru":"изменено"}') $$, 'P0001', 'IMMUTABLE_ROW', 'a published version cannot be edited');
select lives_ok($$ select public.rule_version_save(null, '3.0', '{"en":"Draft three"}') $$, 'another draft');
select is((select count(*)::int from public.rule_versions where published_at is null), 1, 'super admin sees drafts');
reset role;

select throws_ok($$ update public.rule_versions set body = '{"en":"x","ru":"x"}' where version = '2.0' $$,
  'P0001', 'IMMUTABLE_ROW', 'not even the owner role can edit a published version');

select pg_temp.login('00000000-0000-0000-0000-00000000000a', 'aal1');
set local role authenticated;
select is((select count(*)::int from public.rule_versions where published_at is null), 0,
  'an applicant does not see drafts');
reset role;

-- settings
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ select public.settings_update('support_email', '"help@gbr.example"') $$, 'support e-mail is updated');
select throws_ok($$ select public.settings_update('support_email', '"not-an-email"') $$,
  'P0001', 'BAD_FORMAT', 'an invalid e-mail is refused');
select throws_ok($$ select public.settings_update('stripe_key', '"x"') $$,
  'P0001', 'SETTING_UNKNOWN', 'unknown keys are refused');
select throws_ok($$ select public.settings_update('record_id_format', '"GBR-{YYYY}-{SEQ6}"') $$,
  'P0001', 'BAD_FORMAT', 'a Record ID format needs {CC}');
select lives_ok($$ select public.settings_update('certificate_number_format', '"GBR-CERT-{YYYY}-{SEQ5}"') $$,
  'a valid certificate format is saved while no record exists');
select is((public.admin_settings() ->> 'formats_locked')::boolean, false, 'formats are open without records');
reset role;

insert into public.records (record_id, application_id, public_title, holder_name)
values ('GBR-WR-2026-KZ-000001', '33000000-0000-0000-0000-000000000002', '{"en":"x"}', 'Holder');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$ select public.settings_update('record_id_format', '"GBR-{YYYY}-{CC}-{SEQ6}"') $$,
  'P0001', 'FORMAT_LOCKED', 'formats lock once a record exists');
select is((public.admin_settings() ->> 'formats_locked')::boolean, true, 'admin_settings reports the lock');
reset role;

select is((select count(*)::int from public.audit_log where entity = 'settings' and entity_id = 'support_email'
           and actor_id = '00000000-0000-0000-0000-000000000005'), 1, 'the settings change is audited');

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run db:reset && npm run db:test`
Expected: `21_cc_rules_settings.test.sql` fails with `function public.rule_version_save(...) does not exist`.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20261013000200_cc_rules_settings.sql`:

```sql
-- 2b-1 Control Center: rule versions and settings.

create policy "super admin reads all rule versions" on public.rule_versions
  for select to authenticated using (public.has_role('super_admin'));

-- A published version is the text applicants accepted: nobody edits or deletes it, Studio included.
create trigger rule_versions_published_immutable before update or delete on public.rule_versions
  for each row when (old.published_at is not null) execute function public.forbid_mutation();

create or replace function public.rule_version_save(p_id uuid, p_version text, p_body jsonb)
returns public.rule_versions
language plpgsql security definer set search_path = '' as $$
declare
  v public.rule_versions;
  v_version text := btrim(coalesce(p_version, ''));
  v_body jsonb := public.clean_text(p_body, false);
begin
  perform public.require_super_admin();
  if v_version = '' or length(v_version) > 20 then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  begin
    if p_id is null then
      insert into public.rule_versions (version, body) values (v_version, v_body) returning * into v;
    else
      select * into v from public.rule_versions where id = p_id for update;
      if not found then
        raise exception 'RULES_NOT_FOUND' using errcode = 'P0002';
      end if;
      if v.published_at is not null then
        raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
      end if;
      update public.rule_versions set version = v_version, body = v_body where id = p_id returning * into v;
    end if;
  exception when unique_violation then
    raise exception 'VERSION_TAKEN' using errcode = 'P0001';
  end;
  return v;
end $$;

create or replace function public.rule_drafts_affected() returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return (select count(*)::integer from public.applications
          where status = 'draft' and rules_version_id is not null);
end $$;

create or replace function public.rule_version_publish(p_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v public.rule_versions;
begin
  perform public.require_super_admin();
  select * into v from public.rule_versions where id = p_id for update;
  if not found then
    raise exception 'RULES_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.published_at is not null then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  if coalesce(btrim(v.body ->> 'en'), '') = '' or coalesce(btrim(v.body ->> 'ru'), '') = '' then
    raise exception 'RULES_TEXT_MISSING' using errcode = 'P0001';
  end if;
  update public.rule_versions set published_at = now() where id = p_id;
  return public.rule_drafts_affected();
end $$;

create or replace function public.settings_update(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v text := case when jsonb_typeof(p_value) = 'string' then btrim(p_value #>> '{}') end;
begin
  perform public.require_super_admin();
  if p_key = 'support_email' then
    if v is null or v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'BAD_FORMAT' using errcode = 'P0001';
    end if;
  elsif p_key in ('record_id_format', 'certificate_number_format') then
    if exists (select 1 from public.records) then
      raise exception 'FORMAT_LOCKED' using errcode = 'P0001';
    end if;
    if v is null or position('{YYYY}' in v) = 0 or v !~ '\{SEQ[1-9]\d*\}'
       or (p_key = 'record_id_format' and position('{CC}' in v) = 0) then
      raise exception 'BAD_FORMAT' using errcode = 'P0001';
    end if;
  else
    raise exception 'SETTING_UNKNOWN' using errcode = 'P0001';
  end if;
  insert into public.settings (key, value) values (p_key, to_jsonb(v))
  on conflict (key) do update set value = excluded.value;
end $$;

create or replace function public.admin_settings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return jsonb_build_object(
    'support_email', (select value #>> '{}' from public.settings where key = 'support_email'),
    'record_id_format', (select value #>> '{}' from public.settings where key = 'record_id_format'),
    'certificate_number_format', (select value #>> '{}' from public.settings where key = 'certificate_number_format'),
    'formats_locked', exists (select 1 from public.records));
end $$;

revoke execute on function public.rule_version_save(uuid, text, jsonb), public.rule_drafts_affected(),
  public.rule_version_publish(uuid), public.settings_update(text, jsonb), public.admin_settings() from public, anon;
grant execute on function public.rule_version_save(uuid, text, jsonb), public.rule_drafts_affected(),
  public.rule_version_publish(uuid), public.settings_update(text, jsonb), public.admin_settings() to authenticated;
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm run db:reset && npm run db:test`
Expected: all files pass. If an older test updates or deletes a published `rule_versions` row, it now fails with `IMMUTABLE_ROW`: change that test to insert its own draft version instead, never weaken the trigger.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261013000200_cc_rules_settings.sql supabase/tests/database/21_cc_rules_settings.test.sql
git commit -m "feat(db): rule versions draft and publish, settings with locked number formats

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Staff roles, directory and type regeneration

**Files:**
- Create: `supabase/migrations/20261013000300_cc_staff.sql`
- Test: `supabase/tests/database/22_cc_staff.test.sql`
- Modify (generated): `shared/database.types.ts`, `supabase/functions/_shared/database.types.ts`

**Interfaces:**
- Consumes: `public.require_super_admin()` (Task 1).
- Produces (SQL):
  - `public.staff_apply_roles(p_actor uuid, p_user uuid, p_roles public.staff_role[], p_country char(2), p_add_only boolean) returns public.staff_role[]` — `service_role` only. Add-only mode unions with existing roles; replace mode sets exactly `p_roles`. Errors: `BAD_REQUEST`, `USER_NOT_FOUND` (P0002), `COUNTRY_REQUIRED`, `SELF_DEMOTION`, `LAST_SUPER_ADMIN`.
  - `public.staff_set_roles(p_user uuid, p_roles public.staff_role[], p_country char(2)) returns public.staff_role[]` — super admin, replace mode with `auth.uid()` as actor.
  - `public.staff_directory() returns table (user_id uuid, email text, full_name text, roles public.staff_role[], country_code char(2), last_sign_in_at timestamptz, invited_at timestamptz, mfa_enabled boolean, open_cases integer)`.
  - `public.auth_user_by_email(p_email text) returns table (id uuid, email_confirmed_at timestamptz, last_sign_in_at timestamptz)` — `service_role` only, case-insensitive.
  - Direct `insert/update/delete` on `staff_roles` is revoked from `authenticated`; the "super admin manages roles" policy is dropped.
- Produces (TS): regenerated `Database` types containing every function from Tasks 1–3.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/database/22_cc_staff.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000005', 's@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local');
-- this test owns the only super admin: drop any left by demo data
delete from public.staff_roles where role = 'super_admin';
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000005', 'super_admin'),
  ('00000000-0000-0000-0000-00000000000e', 'expert');

create or replace function pg_temp.roles(p uuid) returns text[]
language sql as $$
  select coalesce(array_agg(role::text order by role), '{}') from public.staff_roles where user_id = p;
$$;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000a', '{expert}', null) $$,
  'P0001', 'FORBIDDEN', 'an expert cannot change roles');
reset role;

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000a', '{committee,expert}', null) $$,
  'super admin grants roles');
reset role;
select is(pg_temp.roles('00000000-0000-0000-0000-00000000000a'), '{expert,committee}'::text[], 'roles are stored');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000a',
  '{expert,committee,country_officer}', null) $$, 'P0001', 'COUNTRY_REQUIRED', 'a country officer needs a country');
select lives_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000a',
  '{expert,committee,country_officer}', 'KZ') $$, 'country officer with a country');
reset role;
select is((select country_code::text from public.staff_roles
           where user_id = '00000000-0000-0000-0000-00000000000a' and role = 'country_officer'), 'KZ', 'country stored');

select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select throws_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-000000000005', '{expert}', null) $$,
  'P0001', 'SELF_DEMOTION', 'an admin cannot drop their own super_admin');
select lives_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-00000000000b', '{super_admin}', null) $$,
  'a second super admin');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select lives_ok($$ select public.staff_set_roles('00000000-0000-0000-0000-000000000005', '{}', null) $$,
  'B removes all roles of S while two admins exist');
reset role;
select throws_ok($$ select public.staff_apply_roles(null, '00000000-0000-0000-0000-00000000000b', '{}', null, false) $$,
  'P0001', 'LAST_SUPER_ADMIN', 'the last super admin cannot be removed');
select lives_ok($$ select public.staff_apply_roles(null, '00000000-0000-0000-0000-00000000000a', '{finance}', null, true) $$,
  'add-only mode');
select is(pg_temp.roles('00000000-0000-0000-0000-00000000000a'), '{expert,committee,country_officer,finance}'::text[],
  'add-only keeps the existing roles');

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select throws_ok($$ insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000000005', 'expert') $$,
  '42501', null, 'direct writes to staff_roles are closed');
select throws_ok($$ select public.staff_apply_roles(null, '00000000-0000-0000-0000-000000000005', '{expert}', null, true) $$,
  '42501', null, 'staff_apply_roles is not callable by users');
select throws_ok($$ select public.auth_user_by_email('a@test.local') $$, '42501', null,
  'auth_user_by_email is not callable by users');
reset role;

insert into public.applications (id, applicant_id, category_id, title, country_code, status, assigned_expert_id)
values ('33000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Open case', 'KZ', 'under_review', '00000000-0000-0000-0000-00000000000e');

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select email || ':' || mfa_enabled::text from public.staff_directory()
           where user_id = '00000000-0000-0000-0000-00000000000a'), 'a@test.local:false', 'directory lists e-mail and MFA');
select is((select open_cases from public.staff_directory() where user_id = '00000000-0000-0000-0000-00000000000e'), 1,
  'directory counts open cases');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ select * from public.staff_directory() $$, 'P0001', 'FORBIDDEN', 'an expert cannot list staff');
reset role;

select is((select id from public.auth_user_by_email('A@Test.Local')), '00000000-0000-0000-0000-00000000000a'::uuid,
  'lookup by e-mail ignores case');

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run db:reset && npm run db:test`
Expected: `22_cc_staff.test.sql` fails with `function public.staff_set_roles(...) does not exist`.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20261013000300_cc_staff.sql`:

```sql
-- 2b-1 Control Center: staff roles go through guarded functions only.

drop policy "super admin manages roles" on public.staff_roles;
revoke insert, update, delete on public.staff_roles from authenticated;

create or replace function public.staff_apply_roles(
  p_actor uuid, p_user uuid, p_roles public.staff_role[], p_country char(2), p_add_only boolean
) returns public.staff_role[]
language plpgsql security definer set search_path = '' as $$
declare
  v_final public.staff_role[];
  v_was_admin boolean;
begin
  if p_roles is null or p_add_only is null then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  if not exists (select 1 from auth.users where id = p_user) then
    raise exception 'USER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if 'country_officer' = any (p_roles) and p_country is null then
    raise exception 'COUNTRY_REQUIRED' using errcode = 'P0001';
  end if;
  -- one role change at a time: two admins must not demote each other concurrently
  perform pg_advisory_xact_lock(hashtext('public.staff_roles'));

  select coalesce(array_agg(distinct r order by r), '{}') into v_final from (
    select unnest(p_roles) as r
    union
    select role from public.staff_roles where user_id = p_user and p_add_only
  ) s;

  v_was_admin := exists (select 1 from public.staff_roles where user_id = p_user and role = 'super_admin');
  if v_was_admin and not ('super_admin' = any (v_final)) then
    if p_user = p_actor then
      raise exception 'SELF_DEMOTION' using errcode = 'P0001';
    end if;
    if (select count(*) from public.staff_roles where role = 'super_admin') <= 1 then
      raise exception 'LAST_SUPER_ADMIN' using errcode = 'P0001';
    end if;
  end if;

  delete from public.staff_roles where user_id = p_user and not (role = any (v_final));
  insert into public.staff_roles (user_id, role, country_code)
  select p_user, r, case when r = 'country_officer' then p_country end from unnest(v_final) r
  on conflict (user_id, role) do update set country_code = excluded.country_code
    where public.staff_roles.role = 'country_officer' and excluded.country_code is not null;
  return v_final;
end $$;

create or replace function public.staff_set_roles(p_user uuid, p_roles public.staff_role[], p_country char(2))
returns public.staff_role[]
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return public.staff_apply_roles(auth.uid(), p_user, p_roles, p_country, false);
end $$;

create or replace function public.staff_directory()
returns table (user_id uuid, email text, full_name text, roles public.staff_role[], country_code char(2),
               last_sign_in_at timestamptz, invited_at timestamptz, mfa_enabled boolean, open_cases integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return query
    select u.id, u.email::text, p.full_name, array_agg(s.role order by s.role), max(s.country_code),
           u.last_sign_in_at, u.invited_at,
           exists (select 1 from auth.mfa_factors f
                   where f.user_id = u.id and f.factor_type = 'totp' and f.status = 'verified'),
           (select count(*)::integer from public.applications a
            where a.assigned_expert_id = u.id and a.status in ('under_review', 'additional_evidence', 'committee_review'))
    from public.staff_roles s
    join auth.users u on u.id = s.user_id
    left join public.profiles p on p.id = u.id
    group by u.id, p.full_name
    order by lower(coalesce(nullif(btrim(p.full_name), ''), u.email));
end $$;

create or replace function public.auth_user_by_email(p_email text)
returns table (id uuid, email_confirmed_at timestamptz, last_sign_in_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.id, u.email_confirmed_at, u.last_sign_in_at from auth.users u
  where lower(u.email) = lower(btrim(p_email)) limit 1;
$$;

revoke execute on function public.staff_apply_roles(uuid, uuid, public.staff_role[], char, boolean),
  public.auth_user_by_email(text) from public, anon, authenticated;
grant execute on function public.staff_apply_roles(uuid, uuid, public.staff_role[], char, boolean),
  public.auth_user_by_email(text) to service_role;
revoke execute on function public.staff_set_roles(uuid, public.staff_role[], char), public.staff_directory()
  from public, anon;
grant execute on function public.staff_set_roles(uuid, public.staff_role[], char), public.staff_directory()
  to authenticated;
```

- [ ] **Step 4: Run all database tests**

Run: `npm run db:reset && npm run db:test`
Expected: all pass. `02_identity.test.sql` or `11_hardening.test.sql` may assert that a super admin can insert into `staff_roles` directly; if so, change that assertion to expect `42501` and add a line that `staff_set_roles` does the same job — the direct path is intentionally closed.

- [ ] **Step 5: Check the Edge Function tests still pass**

`makeStaff` in `supabase/functions/tests/helpers.ts` inserts with the service client, which bypasses the revoked grant. Run: `npm run fn:test`
Expected: PASS. Handlers are called in-process; only `supabase start` is needed.

- [ ] **Step 6: Regenerate types and commit**

Run: `npm run db:types && npm --prefix web run typecheck`
Expected: `shared/database.types.ts` now contains `category_save`, `staff_directory`, `staff_apply_roles`, `admin_settings`; typecheck passes.

```bash
git add supabase/migrations/20261013000300_cc_staff.sql supabase/tests/database/22_cc_staff.test.sql shared/database.types.ts supabase/functions/_shared/database.types.ts supabase/tests/database
git commit -m "feat(db): guarded staff role changes, staff directory, e-mail lookup for invites

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 4: `staff-invite` Edge Function and e-mails

**Files:**
- Create: `supabase/functions/staff-invite/handler.ts`, `supabase/functions/staff-invite/index.ts`
- Modify: `supabase/functions/_shared/email-templates.ts` (new types, texts, `roleLabels`)
- Modify: `supabase/functions/_shared/http.ts` (`DB_ERRORS`)
- Modify: `supabase/config.toml` (`[functions.staff-invite]`, `otp_expiry`)
- Modify: `supabase/functions/.env.example` (PORTAL_URL comment)
- Test: `supabase/functions/tests/staff-invite.test.ts`, `supabase/functions/tests/email.test.ts`

**Interfaces:**
- Consumes: `auth_user_by_email`, `staff_apply_roles` (Task 3); `log_action_as` (existing).
- Produces: `POST /functions/v1/staff-invite` with body `{ email: string, roles: StaffRole[], country_code?: string | null, locale: 'en' | 'ru' }` → `200 { user_id: string, status: 'invited' | 'reinvited' | 'roles_granted' }`. Errors as `{ error, message }`: `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `BAD_REQUEST` 400, `COUNTRY_REQUIRED` 400, `RATE_LIMITED` 429, `MAIL_FAILED` 502 (roles are kept).
- Invite link format (Task 12 parses it): `${PORTAL_URL}/welcome?token_hash=<hashed_token>&type=invite`.
- `renderEmail('staff_invite' | 'staff_roles_granted', locale, { inviter_name, roles, link })`; `roleLabels(roles: string[], locale: string): string`.

- [ ] **Step 1: Write the failing e-mail template test**

Append to `supabase/functions/tests/email.test.ts`:

```ts
import { renderEmail, roleLabels } from "../_shared/email-templates.ts";

Deno.test("staff_invite: Russian text with role labels and the link as an anchor", () => {
  const mail = renderEmail("staff_invite", "ru", {
    inviter_name: "Айгерим",
    roles: roleLabels(["expert", "committee"], "ru"),
    link: "https://portal.example/welcome?token_hash=abc&type=invite",
  });
  assertEquals(mail.subject, "GBR: приглашение в Expert Portal");
  assertStringIncludes(mail.text, "Айгерим пригласил(а) вас в GBR Expert Portal: эксперт, член комиссии.");
  assertStringIncludes(mail.html, '<a href="https://portal.example/welcome?token_hash=abc&amp;type=invite">');
});

Deno.test("staff_roles_granted: English, no invite wording", () => {
  const mail = renderEmail("staff_roles_granted", "en", {
    inviter_name: "Admin", roles: roleLabels(["super_admin"], "en"), link: "https://portal.example",
  });
  assertEquals(mail.subject, "GBR: your access to the Expert Portal");
  assertStringIncludes(mail.text, "Admin gave you access to the GBR Expert Portal as: super admin.");
  assert(!mail.text.includes("password"));
});
```

If `email.test.ts` does not import `assert`, `assertEquals`, `assertStringIncludes` from `@std/assert` yet, extend its existing import line.

- [ ] **Step 2: Run it to verify it fails**

Run: `deno test --allow-all --config supabase/functions/deno.json supabase/functions/tests/email.test.ts`
Expected: FAIL — `roleLabels` is not exported.

- [ ] **Step 3: Add the templates**

In `supabase/functions/_shared/email-templates.ts`:

1. Extend the union:

```ts
export type EmailType =
  | "witness_invite"
  | "status_changed"
  | "payment_received"
  | "message_received"
  | "evidence_due"
  | "case_assigned"
  | "committee_review"
  | "staff_invite"
  | "staff_roles_granted";
```

2. Add to `TEMPLATES.en` (after `committee_review`):

```ts
    staff_invite: {
      subject: "GBR: invitation to the Expert Portal",
      lines: [
        "Hello,",
        "{inviter_name} invited you to the GBR Expert Portal as: {roles}.",
        "Set your password and sign in: {link}",
        "The link works once and is valid for 24 hours. If it has expired, ask the administrator to send a new one.",
      ],
    },
    staff_roles_granted: {
      subject: "GBR: your access to the Expert Portal",
      lines: ["{inviter_name} gave you access to the GBR Expert Portal as: {roles}.", "Sign in: {link}"],
    },
```

3. Add to `TEMPLATES.ru`:

```ts
    staff_invite: {
      subject: "GBR: приглашение в Expert Portal",
      lines: [
        "Здравствуйте!",
        "{inviter_name} пригласил(а) вас в GBR Expert Portal: {roles}.",
        "Задайте пароль и войдите: {link}",
        "Ссылка одноразовая и действует 24 часа. Если она устарела, попросите администратора отправить новую.",
      ],
    },
    staff_roles_granted: {
      subject: "GBR: доступ к Expert Portal",
      lines: ["{inviter_name} открыл(а) вам доступ к GBR Expert Portal: {roles}.", "Войти: {link}"],
    },
```

4. Add below `STATUS`:

```ts
const ROLE: Record<Lang, Record<string, string>> = {
  en: { expert: "expert", committee: "committee member", country_officer: "country officer", finance: "finance", super_admin: "super admin" },
  ru: { expert: "эксперт", committee: "член комиссии", country_officer: "представитель страны", finance: "финансы", super_admin: "супер-администратор" },
};

export function roleLabels(roles: string[], locale: string): string {
  const lang: Lang = locale === "ru" ? "ru" : "en";
  return roles.map((r) => ROLE[lang][r] ?? r).join(", ");
}
```

- [ ] **Step 4: Run the template test to verify it passes**

Run: `deno test --allow-all --config supabase/functions/deno.json supabase/functions/tests/email.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing handler test**

Create `supabase/functions/tests/staff-invite.test.ts`:

```ts
import { assert, assertEquals, assertMatch } from "@std/assert";
import { createClient } from "@supabase/supabase-js";
import { makeHandler } from "../staff-invite/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import type { Mailer } from "../_shared/mailer.ts";
import { memoryMailer } from "./fakes.ts";
import { call, createTestUser, localDeps, makeStaff, superAdmin } from "./helpers.ts";

const PORTAL = "https://portal.example";

async function setup(mailer: Mailer = memoryMailer()) {
  const d = await localDeps();
  const admin = await superAdmin(d);
  return { d, admin, mailer, handler: makeHandler({ ...d, mailer, portalUrl: PORTAL }) };
}

const freshEmail = () => `invitee-${crypto.randomUUID()}@test.local`;

async function rolesOf(d: Awaited<ReturnType<typeof localDeps>>, userId: string): Promise<string[]> {
  const { data } = await serviceClient(d).from("staff_roles").select("role").eq("user_id", userId);
  return (data ?? []).map((r) => r.role).sort();
}

Deno.test("a new e-mail gets an account, the roles and a one-time link in the chosen language", async () => {
  const s = await setup();
  const mailer = s.mailer as ReturnType<typeof memoryMailer>;
  const email = freshEmail();
  const r = await call(s.handler, "staff-invite", {
    jwt: s.admin.jwt, body: { email: email.toUpperCase(), roles: ["expert"], locale: "ru" },
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "invited");
  assertEquals(await rolesOf(s.d, String(r.body.user_id)), ["expert"]);

  assertEquals(mailer.sent.length, 1);
  assertEquals(mailer.sent[0].to, email);
  assertEquals(mailer.sent[0].subject, "GBR: приглашение в Expert Portal");
  const m = mailer.sent[0].text.match(/https:\/\/portal\.example\/welcome\?token_hash=([^&\s]+)&type=invite/);
  assert(m, "the mail carries the welcome link");

  const anon = createClient(s.d.supabaseUrl, s.d.anonKey, { auth: { persistSession: false } });
  const v = await anon.auth.verifyOtp({ token_hash: decodeURIComponent(m[1]), type: "invite" });
  assert(!v.error && v.data.session, "the link signs the invitee in");

  const { data: profile } = await serviceClient(s.d).from("profiles").select("locale").eq("id", String(r.body.user_id)).single();
  assertEquals(profile?.locale, "ru");
  const { count } = await serviceClient(s.d).from("audit_log").select("id", { count: "exact", head: true })
    .eq("action", "staff_invite").eq("entity_id", String(r.body.user_id)).eq("actor_id", s.admin.id);
  assertEquals(count, 1);
});

Deno.test("inviting again before the first sign-in sends a new link and adds roles", async () => {
  const s = await setup();
  const mailer = s.mailer as ReturnType<typeof memoryMailer>;
  const email = freshEmail();
  await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["expert"], locale: "en" } });
  const r = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["committee"], locale: "en" } });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "reinvited");
  assertEquals(await rolesOf(s.d, String(r.body.user_id)), ["committee", "expert"]);
  assertEquals(mailer.sent.length, 2);
  assertMatch(mailer.sent[1].text, /\/welcome\?token_hash=/);
});

Deno.test("an existing account gets the roles and a sign-in link, not an invitation", async () => {
  const s = await setup();
  const mailer = s.mailer as ReturnType<typeof memoryMailer>;
  const user = await createTestUser(s.d); // confirmed and signed in
  const r = await call(s.handler, "staff-invite", {
    jwt: s.admin.jwt, body: { email: user.email, roles: ["country_officer"], country_code: "kz", locale: "en" },
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "roles_granted");
  assertEquals(r.body.user_id, user.id);
  const { data } = await serviceClient(s.d).from("staff_roles").select("role, country_code").eq("user_id", user.id).single();
  assertEquals(data, { role: "country_officer", country_code: "KZ" });
  assertEquals(mailer.sent[0].subject, "GBR: your access to the Expert Portal");
  assert(!mailer.sent[0].text.includes("token_hash"));
});

Deno.test("only a super admin with MFA may invite", async () => {
  const s = await setup();
  const expert = await createTestUser(s.d);
  await makeStaff(s.d, expert.id, "expert");
  const asExpert = await call(s.handler, "staff-invite", {
    jwt: expert.jwt, body: { email: freshEmail(), roles: ["expert"], locale: "en" },
  });
  assertEquals(asExpert.status, 403);

  const admin1 = await createTestUser(s.d);
  await makeStaff(s.d, admin1.id, "super_admin");
  const aal1 = await call(s.handler, "staff-invite", {
    jwt: admin1.jwt, body: { email: freshEmail(), roles: ["expert"], locale: "en" },
  });
  assertEquals(aal1.status, 403);
  assertEquals(aal1.body.error, "FORBIDDEN");
});

Deno.test("input is validated before anything is created", async () => {
  const s = await setup();
  const bad = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email: "nope", roles: ["expert"], locale: "en" } });
  assertEquals([bad.status, bad.body.error], [400, "BAD_REQUEST"]);
  const noRoles = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email: freshEmail(), roles: [], locale: "en" } });
  assertEquals([noRoles.status, noRoles.body.error], [400, "BAD_REQUEST"]);
  const badRole = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email: freshEmail(), roles: ["owner"], locale: "en" } });
  assertEquals([badRole.status, badRole.body.error], [400, "BAD_REQUEST"]);
  const noCountry = await call(s.handler, "staff-invite", {
    jwt: s.admin.jwt, body: { email: freshEmail(), roles: ["country_officer"], locale: "en" },
  });
  assertEquals([noCountry.status, noCountry.body.error], [400, "COUNTRY_REQUIRED"]);
});

Deno.test("a failed e-mail keeps the roles and reports MAIL_FAILED", async () => {
  const failing: Mailer = { send: () => Promise.reject(new Error("smtp down")) };
  const s = await setup(failing);
  const email = freshEmail();
  const r = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["expert"], locale: "en" } });
  assertEquals([r.status, r.body.error], [502, "MAIL_FAILED"]);
  const { data: found } = await serviceClient(s.d).rpc("auth_user_by_email", { p_email: email });
  assertEquals(await rolesOf(s.d, found![0].id), ["expert"]);
});

Deno.test("the same e-mail can be invited at most 5 times a day", async () => {
  const s = await setup();
  const email = freshEmail();
  for (let i = 0; i < 5; i++) {
    const ok = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["expert"], locale: "en" } });
    assertEquals(ok.status, 200);
  }
  const sixth = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["expert"], locale: "en" } });
  assertEquals([sixth.status, sixth.body.error], [429, "RATE_LIMITED"]);
});
```

- [ ] **Step 6: Run it to verify it fails**

Run: `deno test --allow-all --config supabase/functions/deno.json supabase/functions/tests/staff-invite.test.ts`
Expected: FAIL — module `../staff-invite/handler.ts` not found.

- [ ] **Step 7: Map the new database errors**

In `supabase/functions/_shared/http.ts`, add to `DB_ERRORS`:

```ts
  USER_NOT_FOUND: 404,
  BAD_REQUEST: 400,
  COUNTRY_REQUIRED: 400,
```

- [ ] **Step 8: Write the handler**

Create `supabase/functions/staff-invite/handler.ts`:

```ts
import { serviceClient, userClient } from "../_shared/clients.ts";
import type { Database } from "../_shared/database.types.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { requireUser } from "../_shared/auth.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";
import { renderEmail, roleLabels } from "../_shared/email-templates.ts";
import type { Mailer } from "../_shared/mailer.ts";

type Role = Database["public"]["Enums"]["staff_role"];
const ROLES: readonly Role[] = ["expert", "committee", "country_officer", "finance", "super_admin"];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface StaffInviteDeps extends BaseDeps {
  mailer: Mailer;
  portalUrl: string; // origin of the web portal, no trailing slash
}

interface Body {
  email?: string;
  roles?: string[];
  country_code?: string | null;
  locale?: string;
}

type Status = "invited" | "reinvited" | "roles_granted";

export function makeHandler(deps: StaffInviteDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const caller = await requireUser(deps, req);
    const { data: isAdmin, error: roleError } = await userClient(deps, req).rpc("has_role", { r: "super_admin" });
    if (roleError) throw fromDbError(roleError);
    if (isAdmin !== true) throw new HttpError(403, "FORBIDDEN");

    const body = await readJson<Body>(req);
    const email = body.email?.trim().toLowerCase() ?? "";
    const roles = [...new Set(body.roles ?? [])];
    if (!EMAIL.test(email) || !roles.length || !roles.every((r) => (ROLES as readonly string[]).includes(r))) {
      throw new HttpError(400, "BAD_REQUEST");
    }
    const country = body.country_code?.trim().toUpperCase() || null;
    if (roles.includes("country_officer") && !country) throw new HttpError(400, "COUNTRY_REQUIRED");
    const locale = body.locale === "ru" ? "ru" : "en";

    const svc = serviceClient(deps);
    await enforceRateLimit(svc, `staff-invite:${caller.id}`, 30, 3600);
    await enforceRateLimit(svc, `staff-invite:${email}`, 5, 86400);

    const { data: found, error: findError } = await svc.rpc("auth_user_by_email", { p_email: email });
    if (findError) throw fromDbError(findError);
    const existing = found?.[0] ?? null;

    let userId: string;
    let status: Status;
    let link: string;
    if (!existing || !existing.email_confirmed_at) {
      // invite works for a new e-mail and again for an invitee who never opened the link
      const gen = await svc.auth.admin.generateLink({ type: "invite", email, options: { data: { locale } } });
      if (gen.error || !gen.data.user) throw new HttpError(500, "INTERNAL", gen.error?.message ?? "generateLink failed");
      userId = gen.data.user.id;
      status = existing ? "reinvited" : "invited";
      link = `${deps.portalUrl}/welcome?token_hash=${encodeURIComponent(gen.data.properties.hashed_token)}&type=invite`;
    } else {
      userId = existing.id;
      status = "roles_granted";
      link = deps.portalUrl;
    }

    const { data: finalRoles, error: rolesError } = await svc.rpc("staff_apply_roles", {
      p_actor: caller.id, p_user: userId, p_roles: roles as Role[], p_country: country, p_add_only: true,
    });
    if (rolesError) throw fromDbError(rolesError);

    const { error: auditError } = await svc.rpc("log_action_as", {
      p_actor: caller.id,
      p_action: "staff_invite",
      p_entity: "staff_roles",
      p_entity_id: userId,
      p_data: { email, roles, status },
      p_ip: clientIp(req),
      p_request_id: requestId(req),
    });
    if (auditError) throw fromDbError(auditError);

    const { data: inviter } = await svc.from("profiles").select("full_name").eq("id", caller.id).maybeSingle();
    const mail = renderEmail(status === "roles_granted" ? "staff_roles_granted" : "staff_invite", locale, {
      inviter_name: inviter?.full_name?.trim() || caller.email || "GBR",
      roles: roleLabels(finalRoles ?? roles, locale),
      link,
    });
    try {
      await deps.mailer.send({ to: email, ...mail });
    } catch (e) {
      console.error("staff-invite mail failed", e);
      throw new HttpError(502, "MAIL_FAILED");
    }
    return json({ user_id: userId, status });
  });
}
```

Create `supabase/functions/staff-invite/index.ts`:

```ts
import { baseDepsFromEnv, requireEnv } from "../_shared/env.ts";
import { mailerFromEnv } from "../_shared/mailer.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  mailer: mailerFromEnv(),
  portalUrl: requireEnv("PORTAL_URL").replace(/\/+$/, ""),
}));
```

- [ ] **Step 9: Register the function and lengthen the link lifetime**

In `supabase/config.toml`, after `[functions.account-delete]`'s block add:

```toml
[functions.staff-invite]
verify_jwt = true
import_map = "./functions/deno.json"
```

and change under `[auth.email]`:

```toml
# Invitation links for staff (and other e-mail OTPs) live 24 hours.
otp_expiry = 86400
```

In `supabase/functions/.env.example`, replace the PORTAL_URL comment with:

```
# Web Expert Portal origin, e.g. https://portal.example.org — staff e-mails link to {PORTAL_URL}/case/{id};
# required by staff-invite (invitation links go to {PORTAL_URL}/welcome). Local: http://localhost:5173
```

Set `PORTAL_URL=http://localhost:5173` in your local `supabase/functions/.env` (not committed). Restart: `supabase stop && supabase start` (config change), then `npm run db:reset`.

- [ ] **Step 10: Run the function tests**

Run: `npm run fn:test`
Expected: PASS, including the 7 new `staff-invite` tests and the 2 template tests.

Run: `npm run fn:check`
Expected: no type errors.

- [ ] **Step 11: Commit**

```bash
git add supabase/functions/staff-invite supabase/functions/_shared/email-templates.ts supabase/functions/_shared/http.ts supabase/functions/tests/staff-invite.test.ts supabase/functions/tests/email.test.ts supabase/config.toml supabase/functions/.env.example
git commit -m "feat(functions): staff-invite creates staff accounts and mails a one-time welcome link

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

`supabase/functions/.env.example` changed: remind the user to update the copy in `~/Desktop/VSC Settings/GBR/` (CLAUDE.md rule; template only, no values).

---

### Task 5: Pure helpers for the admin forms

**Files:**
- Create: `web/src/lib/admin/text.ts`, `web/src/lib/admin/money.ts`, `web/src/lib/admin/matrix.ts`, `web/src/lib/admin/formats.ts`
- Test: `web/src/lib/admin/__tests__/text.test.ts`, `money.test.ts`, `matrix.test.ts`, `formats.test.ts`

**Interfaces:**
- Produces:
  - `text.ts`: `export const CONTENT_LANGS = ['en', 'ru', 'kk', 'tr'] as const; export type ContentLang = (typeof CONTENT_LANGS)[number]; export const REQUIRED_LANGS: ContentLang[] = ['en', 'ru']; export type I18nText = Partial<Record<ContentLang, string>>; export function toText(v: unknown): I18nText; export function cleanText(t: I18nText): I18nText; export function missingLangs(t: I18nText): ContentLang[]`.
  - `money.ts`: `export function toCents(input: string): number | null; export function fromCents(cents: number): string`.
  - `matrix.ts`: `export const EVIDENCE_TYPES = ['video', 'photo', 'document', 'protocol', 'other'] as const; export type EvidenceType = (typeof EVIDENCE_TYPES)[number]; export interface RequirementDraft { key: string; evidence_type: EvidenceType | null; min_count: number; required: boolean; description: I18nText }; export type RowProblem = 'type' | 'duplicate' | 'count'; export function matrixProblems(rows: RequirementDraft[]): Map<string, RowProblem>; export function freeTypes(rows: RequirementDraft[], key: string): EvidenceType[]`.
  - `formats.ts`: `export type FormatKey = 'record_id_format' | 'certificate_number_format'; export function formatProblem(key: FormatKey, fmt: string): 'missing_year' | 'missing_country' | 'missing_seq' | null; export function previewFormat(fmt: string, p: { year: number; cc: string; seq: number }): string`.

- [ ] **Step 1: Write the failing tests**

`web/src/lib/admin/__tests__/text.test.ts`:

```ts
import { cleanText, missingLangs, toText } from '../text';

test('toText keeps only string values of known languages', () => {
  expect(toText({ en: 'A', ru: 'Б', de: 'x', kk: 3 })).toEqual({ en: 'A', ru: 'Б' });
  expect(toText(null)).toEqual({});
  expect(toText('plain')).toEqual({});
});

test('cleanText trims and drops empty languages', () => {
  expect(cleanText({ en: '  Sport ', ru: ' ', kk: 'Спорт' })).toEqual({ en: 'Sport', kk: 'Спорт' });
});

test('missingLangs lists required languages without text', () => {
  expect(missingLangs({ en: 'x', ru: '  ' })).toEqual(['ru']);
  expect(missingLangs({ en: 'x', ru: 'y' })).toEqual([]);
});
```

`web/src/lib/admin/__tests__/money.test.ts`:

```ts
import { fromCents, toCents } from '../money';

test('toCents accepts dot, comma and spaces as typed in EN and RU', () => {
  expect(toCents('150')).toBe(15000);
  expect(toCents('150.5')).toBe(15050);
  expect(toCents('150,50')).toBe(15050);
  expect(toCents(' 1 500,00 ')).toBe(150000);
  expect(toCents('1 500')).toBe(150000);
  expect(toCents('0')).toBe(0);
});

test('toCents refuses what is not a non-negative amount with at most two decimals', () => {
  for (const bad of ['', ' ', '-1', '1.234', 'abc', '1,2,3', '1e3', '99999999']) expect(toCents(bad)).toBeNull();
});

test('fromCents prints major units without trailing zeros noise', () => {
  expect(fromCents(15000)).toBe('150');
  expect(fromCents(15050)).toBe('150.50');
  expect(fromCents(5)).toBe('0.05');
});
```

`web/src/lib/admin/__tests__/matrix.test.ts`:

```ts
import { freeTypes, matrixProblems, type RequirementDraft } from '../matrix';

const row = (key: string, evidence_type: RequirementDraft['evidence_type'], min_count = 1): RequirementDraft =>
  ({ key, evidence_type, min_count, required: true, description: {} });

test('duplicates, missing types and bad counts are reported per row', () => {
  const p = matrixProblems([row('a', 'video'), row('b', 'video'), row('c', null), row('d', 'photo', -1), row('e', 'document', 1.5)]);
  expect(p.get('a')).toBeUndefined();
  expect(p.get('b')).toBe('duplicate');
  expect(p.get('c')).toBe('type');
  expect(p.get('d')).toBe('count');
  expect(p.get('e')).toBe('count');
});

test('a clean matrix has no problems', () => {
  expect(matrixProblems([row('a', 'video'), row('b', 'photo', 0)]).size).toBe(0);
});

test('freeTypes offers the row its own type plus the unused ones', () => {
  expect(freeTypes([row('a', 'video'), row('b', 'photo')], 'b')).toEqual(['photo', 'document', 'protocol', 'other']);
});
```

`web/src/lib/admin/__tests__/formats.test.ts`:

```ts
import { formatProblem, previewFormat } from '../formats';

test('previewFormat mirrors format_identifier in SQL', () => {
  expect(previewFormat('GBR-WR-{YYYY}-{CC}-{SEQ6}', { year: 2026, cc: 'KZ', seq: 42 })).toBe('GBR-WR-2026-KZ-000042');
  expect(previewFormat('GBR-C-{YYYY}-{SEQ3}', { year: 2026, cc: 'KZ', seq: 12345 })).toBe('GBR-C-2026-12345');
});

test('formatProblem enforces the placeholders each format needs', () => {
  expect(formatProblem('record_id_format', 'GBR-{YYYY}-{SEQ6}')).toBe('missing_country');
  expect(formatProblem('record_id_format', 'GBR-{CC}-{SEQ6}')).toBe('missing_year');
  expect(formatProblem('certificate_number_format', 'GBR-{YYYY}')).toBe('missing_seq');
  expect(formatProblem('certificate_number_format', 'GBR-{YYYY}-{SEQ0}')).toBe('missing_seq');
  expect(formatProblem('certificate_number_format', 'GBR-C-{YYYY}-{SEQ7}')).toBeNull();
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test -- web/src/lib/admin`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`web/src/lib/admin/text.ts`:

```ts
export const CONTENT_LANGS = ['en', 'ru', 'kk', 'tr'] as const;
export type ContentLang = (typeof CONTENT_LANGS)[number];
/** Every translatable field needs these; the others are optional. */
export const REQUIRED_LANGS: ContentLang[] = ['en', 'ru'];
export type I18nText = Partial<Record<ContentLang, string>>;

/** Reads a jsonb translation object from the database. */
export function toText(v: unknown): I18nText {
  const out: I18nText = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const lang of CONTENT_LANGS) {
    const s = (v as Record<string, unknown>)[lang];
    if (typeof s === 'string') out[lang] = s;
  }
  return out;
}

export function cleanText(t: I18nText): I18nText {
  const out: I18nText = {};
  for (const lang of CONTENT_LANGS) {
    const s = t[lang]?.trim();
    if (s) out[lang] = s;
  }
  return out;
}

export function missingLangs(t: I18nText): ContentLang[] {
  return REQUIRED_LANGS.filter((lang) => !t[lang]?.trim());
}
```

`web/src/lib/admin/money.ts`:

```ts
const MAX_CENTS = 2_147_483_647; // Postgres integer

/** "150", "150.5", "1 500,00" → cents; null when it is not a non-negative amount with at most two decimals. */
export function toCents(input: string): number | null {
  const s = input.replace(/[\s ]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return cents <= MAX_CENTS && Number(whole) < 1_000_000 ? cents : null;
}

export function fromCents(cents: number): string {
  const whole = Math.floor(cents / 100);
  const frac = cents % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`;
}
```

`web/src/lib/admin/matrix.ts`:

```ts
import type { I18nText } from './text';

export const EVIDENCE_TYPES = ['video', 'photo', 'document', 'protocol', 'other'] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

/** One row of the evidence matrix being edited; `key` is a client-side id for React. */
export interface RequirementDraft {
  key: string;
  evidence_type: EvidenceType | null;
  min_count: number;
  required: boolean;
  description: I18nText;
}

export type RowProblem = 'type' | 'duplicate' | 'count';

export function matrixProblems(rows: RequirementDraft[]): Map<string, RowProblem> {
  const out = new Map<string, RowProblem>();
  const seen = new Set<EvidenceType>();
  for (const r of rows) {
    if (!r.evidence_type) out.set(r.key, 'type');
    else if (seen.has(r.evidence_type)) out.set(r.key, 'duplicate');
    else if (!Number.isInteger(r.min_count) || r.min_count < 0) out.set(r.key, 'count');
    if (r.evidence_type) seen.add(r.evidence_type);
  }
  return out;
}

/** Types the row with `key` may choose: its own plus those no other row uses. */
export function freeTypes(rows: RequirementDraft[], key: string): EvidenceType[] {
  const taken = new Set(rows.filter((r) => r.key !== key).map((r) => r.evidence_type));
  return EVIDENCE_TYPES.filter((t) => !taken.has(t));
}
```

`web/src/lib/admin/formats.ts`:

```ts
export type FormatKey = 'record_id_format' | 'certificate_number_format';

const SEQ = /\{SEQ([1-9]\d*)\}/;

/** Same checks as settings_update / allocate_record_id in SQL. */
export function formatProblem(key: FormatKey, fmt: string): 'missing_year' | 'missing_country' | 'missing_seq' | null {
  if (!fmt.includes('{YYYY}')) return 'missing_year';
  if (key === 'record_id_format' && !fmt.includes('{CC}')) return 'missing_country';
  if (!SEQ.test(fmt)) return 'missing_seq';
  return null;
}

/** Mirrors public.format_identifier. */
export function previewFormat(fmt: string, p: { year: number; cc: string; seq: number }): string {
  const digits = Number(fmt.match(SEQ)?.[1] ?? 6);
  const seq = String(p.seq).padStart(digits, '0');
  return fmt.replaceAll('{YYYY}', String(p.year)).replaceAll('{CC}', p.cc).replace(/\{SEQ\d+\}/g, seq);
}
```

- [ ] **Step 4: Run them to verify they pass**

Run: `npm run web:test -- web/src/lib/admin`
Expected: PASS (4 files).

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/admin
git commit -m "feat(web): helpers for translations, fees, evidence matrix and number formats

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 6: Control Center shell — header switch, guard, side menu, routes

**Files:**
- Modify: `web/src/test/render.tsx` (add `renderRoutes`)
- Create: `web/src/components/admin/RequireSuperAdmin.tsx`, `web/src/components/admin/AdminLayout.tsx`
- Modify: `web/src/components/HeaderControls.tsx` (add `SectionSwitch`), `web/src/components/AppLayout.tsx`, `web/src/router.tsx`
- Create (placeholders replaced in later tasks): `web/src/pages/admin/CategoriesPage.tsx`, `CategoryPage.tsx`, `RulesPage.tsx`, `RuleVersionPage.tsx`, `StaffPage.tsx`, `SettingsPage.tsx`
- Modify: `web/src/locales/en.json`, `web/src/locales/ru.json`
- Test: `web/src/components/admin/__tests__/AdminLayout.test.tsx`

**Interfaces:**
- Produces:
  - `renderRoutes(routes: RouteObject[], route?: string): RenderResult & { router }` — a data router (`createMemoryRouter`), required by any page that calls `useBlocker`.
  - `<RequireSuperAdmin />` — renders `<Outlet />` for super admins, an explanation otherwise.
  - `<AdminLayout />` — side menu (Categories, Rules, Staff, Countries & settings) + `<Outlet />`.
  - `<SectionSwitch />` — `Cases | Control Center` control, renders nothing for non-admins.
  - Routes: `/admin` → `/admin/categories`; `/admin/categories`, `/admin/categories/new`, `/admin/categories/:id`, `/admin/rules`, `/admin/rules/new`, `/admin/rules/:id`, `/admin/staff`, `/admin/settings`.
  - Page components (each a named export with no props): `CategoriesPage`, `CategoryPage`, `RulesPage`, `RuleVersionPage`, `StaffPage`, `SettingsPage`.

- [ ] **Step 1: Add the test helper**

Append to `web/src/test/render.tsx` (merge the `react-router` import):

```tsx
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';

/** Renders a data router: pages that block navigation with useBlocker need one. */
export function renderRoutes(routes: RouteObject[], route = '/') {
  const router = createMemoryRouter(routes, { initialEntries: [route] });
  return { router, ...render(<Providers><RouterProvider router={router} /></Providers>) };
}
```

- [ ] **Step 2: Write the failing test**

Create `web/src/components/admin/__tests__/AdminLayout.test.tsx`:

```tsx
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Navigate, Outlet } from 'react-router';
import i18n from '../../../lib/i18n';
import { StaffContext, type StaffUser } from '../../../lib/staffContext';
import { renderRoutes } from '../../../test/render';
import { SectionSwitch } from '../../HeaderControls';
import { AdminLayout } from '../AdminLayout';
import { RequireSuperAdmin } from '../RequireSuperAdmin';

const admin: StaffUser = { userId: 's', email: 's@test', kind: { isAdmin: true, isExpert: false, isCommittee: false } };
const expert: StaffUser = { userId: 'e', email: 'e@test', kind: { isAdmin: false, isExpert: true, isCommittee: false } };

const routes = (user: StaffUser) => [{
  element: <StaffContext.Provider value={user}><SectionSwitch /><Outlet /></StaffContext.Provider>,
  children: [
    { path: '/queue', element: <div>queue-page</div> },
    {
      path: '/admin',
      element: <RequireSuperAdmin />,
      children: [{
        element: <AdminLayout />,
        children: [
          { index: true, element: <Navigate to="categories" replace /> },
          { path: 'categories', element: <div>categories-page</div> },
          { path: 'rules', element: <div>rules-page</div> },
        ],
      }],
    },
  ],
}];

beforeEach(() => { void i18n.changeLanguage('en'); });

test('a super admin opens the Control Center from the header and moves between sections', async () => {
  const user = userEvent.setup();
  renderRoutes(routes(admin), '/queue');
  expect(screen.getByText('queue-page')).toBeInTheDocument();
  await user.click(screen.getByLabelText(i18n.t('header.controlCenter')));
  expect(await screen.findByText('categories-page')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: i18n.t('admin.nav.categories') })).toHaveAttribute('data-active');
  await user.click(screen.getByRole('link', { name: i18n.t('admin.nav.rules') }));
  expect(await screen.findByText('rules-page')).toBeInTheDocument();
  await user.click(screen.getByLabelText(i18n.t('header.queue')));
  expect(await screen.findByText('queue-page')).toBeInTheDocument();
});

test('an expert sees neither the switch nor the Control Center', async () => {
  renderRoutes(routes(expert), '/admin/categories');
  expect(await screen.findByText(i18n.t('admin.onlySuperAdmin'))).toBeInTheDocument();
  expect(screen.queryByText('categories-page')).toBeNull();
  expect(screen.queryByLabelText(i18n.t('header.controlCenter'))).toBeNull();
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npm run web:test -- AdminLayout`
Expected: FAIL — `../AdminLayout` not found.

- [ ] **Step 4: Implement**

Add locale keys. In `web/src/locales/en.json`, extend `"header"` and add a top-level `"admin"` object:

```json
  "header": {
    "language": "Language",
    "theme": "Switch light or dark theme",
    "account": "Account",
    "section": "Section",
    "queue": "Cases",
    "controlCenter": "Control Center"
  },
```

```json
  "admin": {
    "menu": "Control Center menu",
    "nav": { "categories": "Categories", "rules": "Rules", "staff": "Staff", "settings": "Countries & settings" },
    "onlySuperAdmin": "Only a super admin can open the Control Center.",
    "backToQueue": "Back to cases",
    "saved": "Saved.",
    "conflict": "Someone else changed this while you were editing. The latest version is loaded.",
    "unsaved": { "title": "Leave without saving?", "body": "Your changes will be lost.", "stay": "Stay", "leave": "Leave" }
  },
```

In `web/src/locales/ru.json`:

```json
  "header": {
    "language": "Язык",
    "theme": "Переключить светлую или тёмную тему",
    "account": "Аккаунт",
    "section": "Раздел",
    "queue": "Дела",
    "controlCenter": "Control Center"
  },
```

```json
  "admin": {
    "menu": "Меню Control Center",
    "nav": { "categories": "Категории", "rules": "Правила", "staff": "Сотрудники", "settings": "Страны и настройки" },
    "onlySuperAdmin": "Control Center доступен только супер-администратору.",
    "backToQueue": "Вернуться к делам",
    "saved": "Сохранено.",
    "conflict": "Пока вы редактировали, запись изменил кто-то другой. Загружена актуальная версия.",
    "unsaved": { "title": "Уйти без сохранения?", "body": "Изменения будут потеряны.", "stay": "Остаться", "leave": "Уйти" }
  },
```

Keep the existing `header.language/theme/account` texts exactly as they are in each file; only add the three new keys.

Create `web/src/components/admin/RequireSuperAdmin.tsx`:

```tsx
import { Alert, Anchor, Stack } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link, Outlet } from 'react-router';
import { useStaffUser } from '../../lib/staffContext';

/** UI guard only: every Control Center write is also refused by the database for non-admins. */
export function RequireSuperAdmin() {
  const { t } = useTranslation();
  const user = useStaffUser();
  if (user.kind.isAdmin) return <Outlet />;
  return (
    <Alert color="gbrRed" variant="light">
      <Stack gap="xs" align="flex-start">
        {t('admin.onlySuperAdmin')}
        <Anchor component={Link} to="/queue">{t('admin.backToQueue')}</Anchor>
      </Stack>
    </Alert>
  );
}
```

Create `web/src/components/admin/AdminLayout.tsx`:

```tsx
import { Box, Group, NavLink, Stack } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation } from 'react-router';

const ITEMS = [
  { to: '/admin/categories', key: 'categories' },
  { to: '/admin/rules', key: 'rules' },
  { to: '/admin/staff', key: 'staff' },
  { to: '/admin/settings', key: 'settings' },
] as const;

export function AdminLayout() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return (
    <Group align="flex-start" gap="xl" wrap="nowrap">
      <Stack component="nav" aria-label={t('admin.menu')} gap={4} w={220} style={{ flexShrink: 0 }}>
        {ITEMS.map((i) => (
          <NavLink key={i.key} component={Link} to={i.to} label={t(`admin.nav.${i.key}`)}
            active={pathname === i.to || pathname.startsWith(`${i.to}/`)} />
        ))}
      </Stack>
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Outlet />
      </Box>
    </Group>
  );
}
```

Append to `web/src/components/HeaderControls.tsx` (add `useLocation, useNavigate` from `react-router` and `useStaffUser` from `../lib/staffContext` to the imports):

```tsx
export function SectionSwitch() {
  const { t } = useTranslation();
  const user = useStaffUser();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (!user.kind.isAdmin) return null;
  return (
    <SegmentedControl
      size="xs"
      aria-label={t('header.section')}
      value={pathname.startsWith('/admin') ? 'admin' : 'queue'}
      onChange={(v) => navigate(v === 'admin' ? '/admin' : '/queue')}
      data={[{ value: 'queue', label: t('header.queue') }, { value: 'admin', label: t('header.controlCenter') }]}
    />
  );
}
```

In `web/src/components/AppLayout.tsx`, import `SectionSwitch` and render it first in the right-hand header group:

```tsx
          <Group gap="sm" wrap="nowrap">
            <SectionSwitch />
            <NotificationsBell />
```

Create each page as a placeholder (replaced in Tasks 7–11), for example `web/src/pages/admin/CategoriesPage.tsx`:

```tsx
export function CategoriesPage() {
  return null;
}
```

Same for `CategoryPage`, `RulesPage`, `RuleVersionPage`, `StaffPage`, `SettingsPage` in files named after them.

Replace `web/src/router.tsx`:

```tsx
import { createBrowserRouter, Navigate } from 'react-router';
import { AppLayout } from './components/AppLayout';
import { AdminLayout } from './components/admin/AdminLayout';
import { RequireSuperAdmin } from './components/admin/RequireSuperAdmin';
import { RequireStaff } from './components/RequireStaff';
import { CategoriesPage } from './pages/admin/CategoriesPage';
import { CategoryPage } from './pages/admin/CategoryPage';
import { RulesPage } from './pages/admin/RulesPage';
import { RuleVersionPage } from './pages/admin/RuleVersionPage';
import { SettingsPage } from './pages/admin/SettingsPage';
import { StaffPage } from './pages/admin/StaffPage';
import { CasePage } from './pages/CasePage';
import { EvidencePage } from './pages/EvidencePage';
import { LoginPage } from './pages/LoginPage';
import { QueuePage } from './pages/QueuePage';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireStaff />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <Navigate to="/queue" replace /> },
          { path: 'queue', element: <QueuePage /> },
          { path: 'case/:id', element: <CasePage /> },
          { path: 'case/:id/evidence/:fileId', element: <EvidencePage /> },
          {
            path: 'admin',
            element: <RequireSuperAdmin />,
            children: [{
              element: <AdminLayout />,
              children: [
                { index: true, element: <Navigate to="categories" replace /> },
                { path: 'categories', element: <CategoriesPage /> },
                { path: 'categories/new', element: <CategoryPage key="new" /> },
                { path: 'categories/:id', element: <CategoryPage /> },
                { path: 'rules', element: <RulesPage /> },
                { path: 'rules/new', element: <RuleVersionPage key="new" /> },
                { path: 'rules/:id', element: <RuleVersionPage /> },
                { path: 'staff', element: <StaffPage /> },
                { path: 'settings', element: <SettingsPage /> },
              ],
            }],
          },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/queue" replace /> },
]);
```

- [ ] **Step 5: Run the tests and the type check**

Run: `npm run web:test && npm --prefix web run typecheck`
Expected: PASS (all web tests, including `locales.test.ts`).

- [ ] **Step 6: Commit**

```bash
git add web/src
git commit -m "feat(web): Control Center shell with header switch, super admin guard and side menu

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Category data layer and the categories list

**Files:**
- Create: `web/src/lib/admin/categories.ts`, `web/src/lib/admin/nullable.ts`
- Modify: `web/src/pages/admin/CategoriesPage.tsx`, locales
- Test: `web/src/lib/admin/__tests__/categories.test.ts`, `web/src/pages/admin/__tests__/CategoriesPage.test.tsx`

**Interfaces:**
- Consumes: `toText`, `cleanText`, `I18nText` (Task 5); `RequirementDraft`, `EvidenceType` (Task 5); RPCs from Task 1.
- Produces (`web/src/lib/admin/categories.ts`):

```ts
export interface Category {
  id: string; slug: string; name: I18nText; description: I18nText;
  feeIndividual: number; feeOrganization: number; currency: string; minWitnesses: number; active: boolean;
  updatedAt: string; requirementCount: number;
}
export interface Requirement { evidence_type: EvidenceType; min_count: number; required: boolean; description: I18nText }
export interface CategoryInput {
  slug?: string; name: I18nText; description: I18nText;
  feeIndividual: number; feeOrganization: number; currency: string; minWitnesses: number; active: boolean;
}
export function toCategory(row: CategoryRowWithCount): Category;
export function loadCategories(): Promise<Category[]>;
export function loadCategory(id: string): Promise<{ category: Category; requirements: Requirement[] }>;
export function saveCategory(id: string | null, input: CategoryInput, expected: string | null): Promise<Category>;
export function replaceRequirements(categoryId: string, rows: RequirementDraft[], expected: string): Promise<string>;
export function categoryDraftsCount(id: string): Promise<number>;
```

- `nullable.ts`: `export const nullable = <T,>(v: T | null): T => v as T;` — generated RPC types mark every argument non-null although Postgres accepts null.

- [ ] **Step 1: Write the failing tests**

`web/src/lib/admin/__tests__/categories.test.ts`:

```ts
import { toCategory } from '../categories';

vi.mock('../../supabase', () => ({ supabase: {} }));

test('toCategory maps a row with an embedded requirement count', () => {
  const c = toCategory({
    id: 'c1', slug: 'sport', name: { en: 'Sport', ru: 'Спорт', de: 'x' }, description: {},
    fee_individual: 15000, fee_organization: 50000, currency: 'USD', min_witnesses: 2, active: true,
    created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-13T10:00:00.123456+00:00',
    category_requirements: [{ count: 3 }],
  });
  expect(c).toEqual({
    id: 'c1', slug: 'sport', name: { en: 'Sport', ru: 'Спорт' }, description: {},
    feeIndividual: 15000, feeOrganization: 50000, currency: 'USD', minWitnesses: 2, active: true,
    updatedAt: '2026-10-13T10:00:00.123456+00:00', requirementCount: 3,
  });
});

test('toCategory without an embedded count reports 0', () => {
  expect(toCategory({
    id: 'c1', slug: 's', name: {}, description: {}, fee_individual: 0, fee_organization: 0, currency: 'USD',
    min_witnesses: 0, active: false, created_at: '', updated_at: 't',
  }).requirementCount).toBe(0);
});
```

`web/src/pages/admin/__tests__/CategoriesPage.test.tsx`:

```tsx
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadCategories, type Category } from '../../../lib/admin/categories';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { CategoriesPage } from '../CategoriesPage';

vi.mock('../../../lib/admin/categories', () => ({ loadCategories: vi.fn() }));

const cat = (over: Partial<Category> = {}): Category => ({
  id: 'c1', slug: 'sport', name: { en: 'Sport', ru: 'Спорт' }, description: {}, feeIndividual: 15000,
  feeOrganization: 50000, currency: 'USD', minWitnesses: 2, active: true, updatedAt: 't1', requirementCount: 3, ...over,
});

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadCategories).mockResolvedValue([
    cat(), cat({ id: 'c2', slug: 'old', name: { en: 'Old', ru: 'Старая' }, active: false }),
  ]);
});

const render = () => renderRoutes([
  { path: '/admin/categories', element: <CategoriesPage /> },
  { path: '/admin/categories/:id', element: <div>edit-page</div> },
  { path: '/admin/categories/new', element: <div>new-page</div> },
], '/admin/categories');

test('lists active categories with fees, shows switched-off ones on request and opens one', async () => {
  const user = userEvent.setup();
  render();
  expect(await screen.findByText('Sport')).toBeInTheDocument();
  expect(screen.getByText('150 / 500 USD')).toBeInTheDocument();
  expect(screen.queryByText('Old')).toBeNull();
  await user.click(screen.getByLabelText(i18n.t('admin.categories.showOff')));
  expect(screen.getByText('Old')).toBeInTheDocument();
  expect(screen.getByText(i18n.t('admin.categories.off'))).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Sport' }));
  expect(await screen.findByText('edit-page')).toBeInTheDocument();
});

test('names follow the interface language', async () => {
  await i18n.changeLanguage('ru');
  render();
  expect(await screen.findByText('Спорт')).toBeInTheDocument();
});

test('"New category" opens the empty form', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('link', { name: i18n.t('admin.categories.new') }));
  expect(await screen.findByText('new-page')).toBeInTheDocument();
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test -- categories CategoriesPage`
Expected: FAIL — `toCategory` not exported / page renders nothing.

- [ ] **Step 3: Implement the data layer**

`web/src/lib/admin/nullable.ts`:

```ts
/** Generated RPC types mark every argument non-null; Postgres accepts null for these. */
export const nullable = <T,>(v: T | null): T => v as T;
```

`web/src/lib/admin/categories.ts`:

```ts
import type { Database } from '@shared/database.types';
import { supabase } from '../supabase';
import type { EvidenceType, RequirementDraft } from './matrix';
import { nullable } from './nullable';
import { cleanText, toText, type I18nText } from './text';

type CategoryRow = Database['public']['Tables']['record_categories']['Row'];
type CategoryRowWithCount = CategoryRow & { category_requirements?: { count: number }[] };

export interface Category {
  id: string; slug: string; name: I18nText; description: I18nText;
  feeIndividual: number; feeOrganization: number; currency: string; minWitnesses: number; active: boolean;
  /** Exactly as returned by PostgREST; sent back unchanged as the concurrency token. */
  updatedAt: string;
  requirementCount: number;
}
export interface Requirement { evidence_type: EvidenceType; min_count: number; required: boolean; description: I18nText }
export interface CategoryInput {
  slug?: string; name: I18nText; description: I18nText;
  feeIndividual: number; feeOrganization: number; currency: string; minWitnesses: number; active: boolean;
}

export function toCategory(r: CategoryRowWithCount): Category {
  return {
    id: r.id, slug: r.slug, name: toText(r.name), description: toText(r.description),
    feeIndividual: r.fee_individual, feeOrganization: r.fee_organization, currency: r.currency,
    minWitnesses: r.min_witnesses, active: r.active, updatedAt: r.updated_at,
    requirementCount: r.category_requirements?.[0]?.count ?? 0,
  };
}

export async function loadCategories(): Promise<Category[]> {
  const { data, error } = await supabase.from('record_categories').select('*, category_requirements(count)');
  if (error) throw error;
  return (data ?? []).map((r) => toCategory(r as CategoryRowWithCount));
}

export async function loadCategory(id: string): Promise<{ category: Category; requirements: Requirement[] }> {
  const [cat, reqs] = await Promise.all([
    supabase.from('record_categories').select('*').eq('id', id).single(),
    supabase.from('category_requirements').select('evidence_type, min_count, required, description').eq('category_id', id),
  ]);
  if (cat.error) throw cat.error;
  if (reqs.error) throw reqs.error;
  const order = ['video', 'photo', 'document', 'protocol', 'other'];
  const requirements = (reqs.data ?? [])
    .map((r) => ({ evidence_type: r.evidence_type, min_count: r.min_count, required: r.required, description: toText(r.description) }))
    .sort((a, b) => order.indexOf(a.evidence_type) - order.indexOf(b.evidence_type));
  return { category: toCategory({ ...cat.data, category_requirements: [{ count: requirements.length }] }), requirements };
}

export async function saveCategory(id: string | null, input: CategoryInput, expected: string | null): Promise<Category> {
  const { data, error } = await supabase.rpc('category_save', {
    p_id: nullable(id),
    p_row: {
      ...(id ? {} : { slug: input.slug }),
      name: cleanText(input.name),
      description: cleanText(input.description),
      fee_individual: input.feeIndividual,
      fee_organization: input.feeOrganization,
      currency: input.currency,
      min_witnesses: input.minWitnesses,
      active: input.active,
    },
    p_expected: nullable(expected),
  });
  if (error) throw error;
  return toCategory(data as CategoryRow);
}

export async function replaceRequirements(categoryId: string, rows: RequirementDraft[], expected: string): Promise<string> {
  const { data, error } = await supabase.rpc('category_requirements_replace', {
    p_category: categoryId,
    p_rows: rows.map((r) => ({
      evidence_type: r.evidence_type, min_count: r.min_count, required: r.required, description: cleanText(r.description),
    })),
    p_expected: expected,
  });
  if (error) throw error;
  return data as string;
}

export async function categoryDraftsCount(id: string): Promise<number> {
  const { data, error } = await supabase.rpc('category_drafts_count', { p_category: id });
  if (error) throw error;
  return data ?? 0;
}
```

- [ ] **Step 4: Implement the list page**

Locale keys — `en.json` under `"admin"`:

```json
    "categories": {
      "title": "Categories",
      "new": "New category",
      "showOff": "Show switched off",
      "name": "Name",
      "slug": "Slug",
      "fees": "Fee: individual / organization",
      "witnesses": "Witnesses",
      "requirements": "Evidence requirements",
      "status": "Status",
      "active": "Active",
      "off": "Switched off",
      "empty": "No categories yet."
    },
```

`ru.json`:

```json
    "categories": {
      "title": "Категории",
      "new": "Новая категория",
      "showOff": "Показывать выключенные",
      "name": "Название",
      "slug": "Slug",
      "fees": "Взнос: физлицо / организация",
      "witnesses": "Свидетели",
      "requirements": "Требования к доказательствам",
      "status": "Статус",
      "active": "Активна",
      "off": "Выключена",
      "empty": "Категорий пока нет."
    },
```

`web/src/pages/admin/CategoriesPage.tsx`:

```tsx
import { Anchor, Badge, Button, Group, Stack, Switch, Table, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import { loadCategories } from '../../lib/admin/categories';
import { fromCents } from '../../lib/admin/money';
import { loc } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

export function CategoriesPage() {
  const { t, i18n } = useTranslation();
  const [showOff, setShowOff] = useState(false);
  const { data, error, reload } = useLoad(loadCategories, []);

  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const rows = data
    .filter((c) => showOff || c.active)
    .sort((a, b) => loc(a.name).localeCompare(loc(b.name), i18n.language));

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('admin.categories.title')}</Title>
        <Group>
          <Switch label={t('admin.categories.showOff')} checked={showOff} onChange={(e) => setShowOff(e.currentTarget.checked)} />
          <Button component={Link} to="/admin/categories/new">{t('admin.categories.new')}</Button>
        </Group>
      </Group>
      {rows.length === 0 ? <Text c="dimmed">{t('admin.categories.empty')}</Text> : (
        <Table.ScrollContainer minWidth={760}>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('admin.categories.name')}</Table.Th>
                <Table.Th>{t('admin.categories.slug')}</Table.Th>
                <Table.Th>{t('admin.categories.fees')}</Table.Th>
                <Table.Th>{t('admin.categories.witnesses')}</Table.Th>
                <Table.Th>{t('admin.categories.requirements')}</Table.Th>
                <Table.Th>{t('admin.categories.status')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((c) => (
                <Table.Tr key={c.id}>
                  <Table.Td><Anchor component={Link} to={`/admin/categories/${c.id}`}>{loc(c.name)}</Anchor></Table.Td>
                  <Table.Td><Text size="sm" ff="monospace">{c.slug}</Text></Table.Td>
                  <Table.Td>{`${fromCents(c.feeIndividual)} / ${fromCents(c.feeOrganization)} ${c.currency}`}</Table.Td>
                  <Table.Td>{c.minWitnesses}</Table.Td>
                  <Table.Td>{c.requirementCount}</Table.Td>
                  <Table.Td>
                    <Badge variant="light" color={c.active ? 'teal' : 'gray'}>
                      {t(c.active ? 'admin.categories.active' : 'admin.categories.off')}
                    </Badge>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}
```

The list reloads when the language changes because `loc` reads `i18n.language` on render (the hook re-renders on language change).

- [ ] **Step 5: Run the tests**

Run: `npm run web:test && npm --prefix web run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add web/src
git commit -m "feat(web): category data layer and the categories list

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 8: Category edit page with the evidence matrix

**Files:**
- Create: `web/src/components/admin/TextFields.tsx` (`LangTabs`, `TextByLang`), `web/src/components/admin/MatrixEditor.tsx`, `web/src/components/admin/useUnsavedGuard.tsx` (`useUnsavedGuard`, `UnsavedModal`)
- Modify: `web/src/pages/admin/CategoryPage.tsx`, locales (reuses `isStale` from `web/src/lib/actions.ts`)
- Test: `web/src/pages/admin/__tests__/CategoryPage.test.tsx`

**Interfaces:**
- Consumes: `loadCategory`, `saveCategory`, `replaceRequirements`, `categoryDraftsCount`, `Category`, `Requirement` (Task 7); `toCents`, `fromCents`, `missingLangs`, `CONTENT_LANGS`, `REQUIRED_LANGS`, `matrixProblems`, `freeTypes`, `RequirementDraft` (Task 5); `renderRoutes` (Task 6).
- Produces (reused by Tasks 9 and 11):
  - `<LangTabs value: ContentLang onChange(lang) missing: ContentLang[] />` — tabs EN, RU, KK, TR; required ones carry `*`, missing ones are red.
  - `<TextByLang label lang value: I18nText onChange(next: I18nText) multiline? required? error? />` — one input for the current language; its accessible label is `` `${label} · ${lang.toUpperCase()}` ``.
  - `useUnsavedGuard(dirty: boolean): { blocker: Blocker; release: () => void }` and `<UnsavedModal blocker={blocker} />`.

- [ ] **Step 1: Write the failing test**

Create `web/src/pages/admin/__tests__/CategoryPage.test.tsx`:

```tsx
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  categoryDraftsCount, loadCategory, replaceRequirements, saveCategory, type Category,
} from '../../../lib/admin/categories';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { CategoryPage } from '../CategoryPage';

vi.mock('../../../lib/admin/categories', () => ({
  loadCategory: vi.fn(), saveCategory: vi.fn(), replaceRequirements: vi.fn(), categoryDraftsCount: vi.fn(),
}));

const cat = (over: Partial<Category> = {}): Category => ({
  id: 'c1', slug: 'sport', name: { en: 'Sport', ru: 'Спорт' }, description: {}, feeIndividual: 15000,
  feeOrganization: 50000, currency: 'USD', minWitnesses: 2, active: true, updatedAt: 't1', requirementCount: 1, ...over,
});

const render = (route: string) => renderRoutes([
  { path: '/admin/categories/new', element: <CategoryPage key="new" /> },
  { path: '/admin/categories/:id', element: <CategoryPage /> },
  { path: '/admin/categories', element: <div>list-page</div> },
], route);

const field = (name: string) => screen.getByLabelText(new RegExp(`^${name}`));

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadCategory).mockResolvedValue({
    category: cat(),
    requirements: [{ evidence_type: 'video', min_count: 1, required: true, description: { en: 'Full attempt', ru: 'Вся попытка' } }],
  });
  vi.mocked(saveCategory).mockImplementation(async (id, input) => cat({ id: id ?? 'new1', ...input, updatedAt: 't2' }));
  vi.mocked(replaceRequirements).mockResolvedValue('t3');
  vi.mocked(categoryDraftsCount).mockResolvedValue(4);
});

test('a new category needs EN and RU names, accepts a comma in fees and opens after saving', async () => {
  const user = userEvent.setup();
  render('/admin/categories/new');
  await user.type(field(`${i18n.t('admin.category.name')} · EN`), 'Music');
  await user.type(field(i18n.t('admin.category.slug')), 'music');
  await user.type(field(i18n.t('admin.category.feeIndividual')), '150,50');
  await user.type(field(i18n.t('admin.category.feeOrganization')), '500');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  expect(await screen.findByText(i18n.t('admin.problems.translation'))).toBeInTheDocument();
  expect(saveCategory).not.toHaveBeenCalled();

  await user.click(screen.getByRole('tab', { name: /RU/ }));
  await user.type(field(`${i18n.t('admin.category.name')} · RU`), 'Музыка');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));

  await waitFor(() => expect(saveCategory).toHaveBeenCalledWith(null, expect.objectContaining({
    slug: 'music', name: { en: 'Music', ru: 'Музыка' }, feeIndividual: 15050, feeOrganization: 50000, active: true,
  }), null));
  expect(replaceRequirements).toHaveBeenCalledWith('new1', [], 't2');
  await waitFor(() => expect(loadCategory).toHaveBeenCalledWith('new1'));
});

test('a failed matrix save keeps the edits and the retry updates the saved category with its new token', async () => {
  const user = userEvent.setup();
  vi.mocked(replaceRequirements).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce('t4');
  render('/admin/categories/c1');
  const fee = await screen.findByDisplayValue('150');
  await user.clear(fee);
  await user.type(fee, '175');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  expect(await screen.findByText(i18n.t('errors.NETWORK'))).toBeInTheDocument();
  expect(screen.getByDisplayValue('175')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  await waitFor(() => expect(saveCategory).toHaveBeenLastCalledWith('c1', expect.objectContaining({ feeIndividual: 17500 }), 't2'));
  await waitFor(() => expect(replaceRequirements).toHaveBeenLastCalledWith('c1', expect.any(Array), 't2'));
});

test('a conflict reloads the category instead of overwriting', async () => {
  const user = userEvent.setup();
  vi.mocked(saveCategory).mockRejectedValueOnce({ message: 'CONFLICT' });
  render('/admin/categories/c1');
  await screen.findByDisplayValue('150');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  expect(await screen.findByText(i18n.t('admin.conflict'))).toBeInTheDocument();
  await waitFor(() => expect(loadCategory).toHaveBeenCalledTimes(2));
  expect(replaceRequirements).not.toHaveBeenCalled();
});

test('switching a category off asks for confirmation with the number of drafts', async () => {
  const user = userEvent.setup();
  render('/admin/categories/c1');
  await screen.findByDisplayValue('150');
  await user.click(screen.getByLabelText(i18n.t('admin.category.active')));
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(i18n.t('admin.category.offBody', { count: 4 }))).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.category.offConfirm') }));
  await waitFor(() => expect(saveCategory).toHaveBeenCalledWith('c1', expect.objectContaining({ active: false }), 't1'));
});

test('the matrix offers each evidence type once and flags a negative count', async () => {
  const user = userEvent.setup();
  render('/admin/categories/c1');
  await screen.findByDisplayValue('150');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.addRequirement') }));
  await user.click(screen.getAllByRole('textbox', { name: i18n.t('admin.category.type') })[1]);
  expect(screen.queryByRole('option', { name: i18n.t('evidenceType.video') })).toBeNull();
  await user.click(screen.getByRole('option', { name: i18n.t('evidenceType.photo') }));
  const counts = screen.getAllByRole('textbox', { name: i18n.t('admin.category.minCount') });
  await user.clear(counts[1]);
  await user.type(counts[1], '-1');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  expect(await screen.findByText(i18n.t('admin.problems.count'))).toBeInTheDocument();
  expect(saveCategory).not.toHaveBeenCalled();
});

test('leaving with unsaved changes asks first', async () => {
  const user = userEvent.setup();
  const { router } = render('/admin/categories/c1');
  const fee = await screen.findByDisplayValue('150');
  await user.type(fee, '0');
  await router.navigate('/admin/categories');
  expect(await screen.findByText(i18n.t('admin.unsaved.title'))).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: i18n.t('admin.unsaved.leave') }));
  expect(await screen.findByText('list-page')).toBeInTheDocument();
});
```

Mantine `NumberInput` renders `role="textbox"`; `Select` renders a `textbox` that opens a listbox of `option`s — the queries above rely on that.

- [ ] **Step 2: Run it to verify it fails**

Run: `npm run web:test -- CategoryPage`
Expected: FAIL — the page renders nothing.

- [ ] **Step 3: Add locale keys**

`en.json` → `"admin"`:

```json
    "category": {
      "newTitle": "New category",
      "basics": "Basics",
      "name": "Name",
      "description": "Description",
      "slug": "Slug",
      "slugHelp": "Lower-case letters, digits and hyphens. Can't be changed later.",
      "feeIndividual": "Fee for individuals",
      "feeOrganization": "Fee for organizations",
      "currency": "Currency",
      "minWitnesses": "Minimum witnesses",
      "active": "Active: offered to applicants",
      "matrix": "Evidence requirements",
      "matrixNote": "Changes apply to drafts and new applications. Submitted applications keep the requirements they were checked against.",
      "addRequirement": "Add requirement",
      "type": "Evidence type",
      "minCount": "Minimum files",
      "required": "Required",
      "requirementDescription": "What to provide",
      "remove": "Remove requirement",
      "save": "Save",
      "offTitle": "Switch the category off?",
      "offBody": "{{count}} drafts use this category. They will keep it but can't be submitted until it is switched on again.",
      "offConfirm": "Switch off and save"
    },
    "problems": {
      "translation": "Fill in the English and Russian text.",
      "slug": "Use lower-case letters, digits and hyphens.",
      "fee": "Enter an amount, e.g. 150 or 150.50.",
      "currency": "Three letters, e.g. USD.",
      "count": "A whole number, 0 or more.",
      "type": "Choose a type.",
      "duplicate": "This type is already listed."
    },
```

`ru.json` → `"admin"`:

```json
    "category": {
      "newTitle": "Новая категория",
      "basics": "Основное",
      "name": "Название",
      "description": "Описание",
      "slug": "Slug",
      "slugHelp": "Строчные латинские буквы, цифры и дефисы. Потом изменить нельзя.",
      "feeIndividual": "Взнос для физлиц",
      "feeOrganization": "Взнос для организаций",
      "currency": "Валюта",
      "minWitnesses": "Минимум свидетелей",
      "active": "Активна: доступна заявителям",
      "matrix": "Требования к доказательствам",
      "matrixNote": "Изменения действуют для черновиков и новых заявок. Отправленные заявки сохраняют требования, по которым их проверили.",
      "addRequirement": "Добавить требование",
      "type": "Тип доказательства",
      "minCount": "Минимум файлов",
      "required": "Обязательно",
      "requirementDescription": "Что предоставить",
      "remove": "Удалить требование",
      "save": "Сохранить",
      "offTitle": "Выключить категорию?",
      "offBody": "Черновиков с этой категорией: {{count}}. Категория в них останется, но отправить их нельзя, пока её не включат.",
      "offConfirm": "Выключить и сохранить"
    },
    "problems": {
      "translation": "Заполните текст на английском и русском.",
      "slug": "Используйте строчные латинские буквы, цифры и дефисы.",
      "fee": "Введите сумму, например 150 или 150,50.",
      "currency": "Три буквы, например USD.",
      "count": "Целое число, 0 или больше.",
      "type": "Выберите тип.",
      "duplicate": "Этот тип уже есть в списке."
    },
```

`"errors"` in `en.json`:

```json
    "CONFLICT": "Someone else changed this at the same time. The latest version is loaded.",
    "SLUG_TAKEN": "A category with this slug already exists.",
    "TRANSLATION_MISSING": "Fill in the English and Russian text.",
    "DUPLICATE_EVIDENCE_TYPE": "Each evidence type can be listed once.",
    "CATEGORY_NOT_FOUND": "Category not found.",
    "PG_23514": "Some values are not allowed. Check the form."
```

`"errors"` in `ru.json`:

```json
    "CONFLICT": "Запись одновременно изменил кто-то другой. Загружена актуальная версия.",
    "SLUG_TAKEN": "Категория с таким slug уже есть.",
    "TRANSLATION_MISSING": "Заполните текст на английском и русском.",
    "DUPLICATE_EVIDENCE_TYPE": "Каждый тип доказательства можно указать один раз.",
    "CATEGORY_NOT_FOUND": "Категория не найдена.",
    "PG_23514": "Некоторые значения недопустимы. Проверьте форму."
```

If `errors.CONFLICT` already exists, keep one entry.

- [ ] **Step 4: Implement the shared form pieces**

`web/src/components/admin/TextFields.tsx`:

```tsx
import { Tabs, Textarea, TextInput } from '@mantine/core';
import { CONTENT_LANGS, REQUIRED_LANGS, type ContentLang, type I18nText } from '../../lib/admin/text';

export function LangTabs({ value, onChange, missing }: {
  value: ContentLang; onChange: (lang: ContentLang) => void; missing: ContentLang[];
}) {
  return (
    <Tabs value={value} onChange={(v) => v && onChange(v as ContentLang)}>
      <Tabs.List>
        {CONTENT_LANGS.map((lang) => (
          <Tabs.Tab key={lang} value={lang} c={missing.includes(lang) ? 'gbrRed' : undefined}>
            {lang.toUpperCase()}{REQUIRED_LANGS.includes(lang) ? ' *' : ''}
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs>
  );
}

/** Edits `value[lang]`; the other languages are kept as they are. */
export function TextByLang({ label, lang, value, onChange, multiline = false, required = false, error }: {
  label: string; lang: ContentLang; value: I18nText; onChange: (next: I18nText) => void;
  multiline?: boolean; required?: boolean; error?: string | null;
}) {
  const props = {
    label: `${label} · ${lang.toUpperCase()}`,
    value: value[lang] ?? '',
    withAsterisk: required && REQUIRED_LANGS.includes(lang),
    error: error ?? undefined,
    onChange: (e: { currentTarget: { value: string } }) => onChange({ ...value, [lang]: e.currentTarget.value }),
  };
  return multiline ? <Textarea autosize minRows={3} {...props} /> : <TextInput {...props} />;
}
```

`web/src/components/admin/useUnsavedGuard.tsx`:

```tsx
import { Button, Group, Modal, Text } from '@mantine/core';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker, type Blocker } from 'react-router';

/** Blocks in-app navigation and tab close while `dirty`; call `release()` right before navigating away after a save. */
export function useUnsavedGuard(dirty: boolean): { blocker: Blocker; release: () => void } {
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirtyRef.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return undefined;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);
  const release = useCallback(() => { dirtyRef.current = false; }, []);
  return { blocker, release };
}

export function UnsavedModal({ blocker }: { blocker: Blocker }) {
  const { t } = useTranslation();
  const open = blocker.state === 'blocked';
  return (
    <Modal opened={open} onClose={() => blocker.reset?.()} title={t('admin.unsaved.title')} centered>
      <Text mb="md">{t('admin.unsaved.body')}</Text>
      <Group justify="flex-end">
        <Button variant="default" onClick={() => blocker.reset?.()}>{t('admin.unsaved.stay')}</Button>
        <Button color="gbrRed" onClick={() => blocker.proceed?.()}>{t('admin.unsaved.leave')}</Button>
      </Group>
    </Modal>
  );
}
```

`web/src/components/admin/MatrixEditor.tsx`:

```tsx
import { ActionIcon, Button, Checkbox, NumberInput, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { EVIDENCE_TYPES, freeTypes, type EvidenceType, type RequirementDraft, type RowProblem } from '../../lib/admin/matrix';
import type { ContentLang } from '../../lib/admin/text';

export function MatrixEditor({ rows, onChange, lang, problems }: {
  rows: RequirementDraft[]; onChange: (rows: RequirementDraft[]) => void; lang: ContentLang;
  problems: Map<string, RowProblem> | null; // null until the first save attempt
}) {
  const { t } = useTranslation();
  const patch = (key: string, p: Partial<RequirementDraft>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const problemText = (key: string) => {
    const p = problems?.get(key);
    return p ? t(`admin.problems.${p}`) : undefined;
  };
  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">{t('admin.category.matrixNote')}</Text>
      {rows.length > 0 && (
        <Table.ScrollContainer minWidth={760}>
          <Table verticalSpacing="xs">
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.key}>
                  <Table.Td w={180}>
                    <Select aria-label={t('admin.category.type')} placeholder={t('admin.category.type')}
                      data={freeTypes(rows, r.key).map((v) => ({ value: v, label: t(`evidenceType.${v}`) }))}
                      value={r.evidence_type} allowDeselect={false}
                      error={problems?.get(r.key) === 'type' || problems?.get(r.key) === 'duplicate' ? problemText(r.key) : undefined}
                      onChange={(v) => patch(r.key, { evidence_type: v as EvidenceType })} />
                  </Table.Td>
                  <Table.Td w={130}>
                    <NumberInput aria-label={t('admin.category.minCount')} value={r.min_count} allowDecimal
                      error={problems?.get(r.key) === 'count' ? problemText(r.key) : undefined}
                      onChange={(v) => patch(r.key, { min_count: typeof v === 'number' ? v : Number.NaN })} />
                  </Table.Td>
                  <Table.Td w={130}>
                    <Checkbox label={t('admin.category.required')} checked={r.required}
                      onChange={(e) => patch(r.key, { required: e.currentTarget.checked })} />
                  </Table.Td>
                  <Table.Td>
                    <TextInput aria-label={`${t('admin.category.requirementDescription')} · ${lang.toUpperCase()}`}
                      placeholder={t('admin.category.requirementDescription')} value={r.description[lang] ?? ''}
                      onChange={(e) => patch(r.key, { description: { ...r.description, [lang]: e.currentTarget.value } })} />
                  </Table.Td>
                  <Table.Td w={40}>
                    <ActionIcon variant="subtle" color="gbrRed" aria-label={t('admin.category.remove')}
                      onClick={() => onChange(rows.filter((x) => x.key !== r.key))}>✕</ActionIcon>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <Button variant="light" w="fit-content" disabled={rows.length >= EVIDENCE_TYPES.length}
        onClick={() => onChange([...rows, { key: crypto.randomUUID(), evidence_type: null, min_count: 1, required: true, description: {} }])}>
        {t('admin.category.addRequirement')}
      </Button>
    </Stack>
  );
}
```

`NumberInput` with `allowDecimal` passes `1.5` through so `matrixProblems` can flag it; `allowNegative` is on by default for the same reason.

- [ ] **Step 5: Implement the page**

`web/src/pages/admin/CategoryPage.tsx`:

```tsx
import { Button, Group, Modal, NumberInput, Paper, Select, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import { MatrixEditor } from '../../components/admin/MatrixEditor';
import { LangTabs, TextByLang } from '../../components/admin/TextFields';
import { UnsavedModal, useUnsavedGuard } from '../../components/admin/useUnsavedGuard';
import { isStale } from '../../lib/actions';
import {
  categoryDraftsCount, loadCategory, replaceRequirements, saveCategory, type Category, type Requirement,
} from '../../lib/admin/categories';
import { matrixProblems, type RequirementDraft } from '../../lib/admin/matrix';
import { fromCents, toCents } from '../../lib/admin/money';
import { missingLangs, type ContentLang, type I18nText } from '../../lib/admin/text';
import { errorMessage } from '../../lib/errors';
import { loc } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

interface Form {
  slug: string; name: I18nText; description: I18nText; feeIndividual: string; feeOrganization: string;
  currency: string; minWitnesses: number; active: boolean; rows: RequirementDraft[];
}

const EMPTY: Form = {
  slug: '', name: {}, description: {}, feeIndividual: '', feeOrganization: '', currency: 'USD',
  minWitnesses: 0, active: true, rows: [],
};
const CURRENCIES = ['USD', 'EUR', 'KZT', 'RUB', 'TRY', 'AED'];

const toForm = (c: Category, reqs: Requirement[]): Form => ({
  slug: c.slug, name: c.name, description: c.description, feeIndividual: fromCents(c.feeIndividual),
  feeOrganization: fromCents(c.feeOrganization), currency: c.currency, minWitnesses: c.minWitnesses, active: c.active,
  rows: reqs.map((r) => ({ key: r.evidence_type, ...r })),
});

/** The keys of the form that are invalid; empty when it can be saved. */
function problemsOf(f: Form, isNew: boolean) {
  return {
    name: missingLangs(f.name).length > 0,
    slug: isNew && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(f.slug),
    feeIndividual: toCents(f.feeIndividual) === null,
    feeOrganization: toCents(f.feeOrganization) === null,
    currency: !/^[A-Z]{3}$/.test(f.currency),
    minWitnesses: !Number.isInteger(f.minWitnesses) || f.minWitnesses < 0,
    matrix: matrixProblems(f.rows),
  };
}

export function CategoryPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id: routeId } = useParams();
  const [savedId, setSavedId] = useState<string | null>(routeId ?? null);
  const loaded = useLoad(() => (routeId ? loadCategory(routeId) : Promise.resolve(null)), [routeId]);

  const [form, setForm] = useState<Form>(EMPTY);
  const [baseline, setBaseline] = useState<string>(JSON.stringify(EMPTY));
  const [token, setToken] = useState<string | null>(null);
  const [wasActive, setWasActive] = useState(true);
  const [lang, setLang] = useState<ContentLang>('en');
  const [showProblems, setShowProblems] = useState(false);
  const [saving, setSaving] = useState(false);
  const [offDrafts, setOffDrafts] = useState<number | null>(null);

  useEffect(() => {
    if (!loaded.data) return;
    const f = toForm(loaded.data.category, loaded.data.requirements);
    setForm(f);
    setBaseline(JSON.stringify(f));
    setToken(loaded.data.category.updatedAt);
    setWasActive(loaded.data.category.active);
  }, [loaded.data]);

  const dirty = JSON.stringify(form) !== baseline;
  const { blocker, release } = useUnsavedGuard(dirty);
  const isNew = savedId === null;
  const problems = useMemo(() => problemsOf(form, isNew), [form, isNew]);
  const valid = !Object.entries(problems).some(([k, v]) => (k === 'matrix' ? (v as Map<string, unknown>).size > 0 : v));
  const shown = showProblems ? problems : null;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  if (routeId && loaded.error && !loaded.data) return <ErrorState error={loaded.error} onRetry={loaded.reload} />;
  if (routeId && !loaded.data) return <Loading />;

  const doSave = async () => {
    setOffDrafts(null);
    setSaving(true);
    try {
      const saved = await saveCategory(savedId, {
        slug: form.slug, name: form.name, description: form.description,
        feeIndividual: toCents(form.feeIndividual)!, feeOrganization: toCents(form.feeOrganization)!,
        currency: form.currency, minWitnesses: form.minWitnesses, active: form.active,
      }, token);
      // keep what is already saved: a retry after a failed matrix updates this category with this token
      setSavedId(saved.id);
      setToken(saved.updatedAt);
      const next = await replaceRequirements(saved.id, form.rows, saved.updatedAt);
      setToken(next);
      setBaseline(JSON.stringify(form));
      setWasActive(form.active);
      notifications.show({ color: 'teal', message: t('admin.saved') });
      if (!routeId) {
        release();
        navigate(`/admin/categories/${saved.id}`, { replace: true });
      }
    } catch (e) {
      if (isStale(e)) {
        notifications.show({ color: 'yellow', message: t('admin.conflict') });
        release();
        loaded.reload();
      } else {
        notifications.show({ color: 'gbrRed', message: errorMessage(e) });
      }
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    setShowProblems(true);
    if (!valid) return;
    if (savedId && wasActive && !form.active) {
      try {
        setOffDrafts(await categoryDraftsCount(savedId));
      } catch (e) {
        notifications.show({ color: 'gbrRed', message: errorMessage(e) });
      }
      return;
    }
    await doSave();
  };

  const title = isNew ? t('admin.category.newTitle') : loc(form.name) || form.slug;
  return (
    <Stack>
      <Title order={2}>{title}</Title>
      <Paper withBorder p="lg" radius="md">
        <Stack>
          <Title order={4}>{t('admin.category.basics')}</Title>
          <LangTabs value={lang} onChange={setLang} missing={shown?.name ? missingLangs(form.name) : []} />
          <TextByLang label={t('admin.category.name')} lang={lang} value={form.name} required
            onChange={(v) => set('name', v)} error={shown?.name ? t('admin.problems.translation') : null} />
          <TextByLang label={t('admin.category.description')} lang={lang} value={form.description} multiline
            onChange={(v) => set('description', v)} />
          <Group grow align="flex-start">
            <TextInput label={t('admin.category.slug')} description={isNew ? t('admin.category.slugHelp') : undefined}
              value={form.slug} readOnly={!isNew} onChange={(e) => set('slug', e.currentTarget.value.trim())}
              error={shown?.slug ? t('admin.problems.slug') : undefined} />
            <Select label={t('admin.category.currency')} data={[...new Set([...CURRENCIES, form.currency])]}
              value={form.currency} allowDeselect={false} onChange={(v) => v && set('currency', v)}
              error={shown?.currency ? t('admin.problems.currency') : undefined} />
          </Group>
          <Group grow align="flex-start">
            <TextInput label={t('admin.category.feeIndividual')} inputMode="decimal" value={form.feeIndividual}
              onChange={(e) => set('feeIndividual', e.currentTarget.value)}
              error={shown?.feeIndividual ? t('admin.problems.fee') : undefined} />
            <TextInput label={t('admin.category.feeOrganization')} inputMode="decimal" value={form.feeOrganization}
              onChange={(e) => set('feeOrganization', e.currentTarget.value)}
              error={shown?.feeOrganization ? t('admin.problems.fee') : undefined} />
            <NumberInput label={t('admin.category.minWitnesses')} value={form.minWitnesses} min={0}
              onChange={(v) => set('minWitnesses', typeof v === 'number' ? v : Number.NaN)}
              error={shown?.minWitnesses ? t('admin.problems.count') : undefined} />
          </Group>
          <Switch label={t('admin.category.active')} checked={form.active} onChange={(e) => set('active', e.currentTarget.checked)} />
        </Stack>
      </Paper>
      <Paper withBorder p="lg" radius="md">
        <Stack>
          <Title order={4}>{t('admin.category.matrix')}</Title>
          <MatrixEditor rows={form.rows} onChange={(rows) => set('rows', rows)} lang={lang} problems={shown?.matrix ?? null} />
        </Stack>
      </Paper>
      <Group justify="flex-end">
        <Button onClick={() => void save()} loading={saving}>{t('admin.category.save')}</Button>
      </Group>

      <Modal opened={offDrafts !== null} onClose={() => setOffDrafts(null)} title={t('admin.category.offTitle')} centered>
        <Text mb="md">{t('admin.category.offBody', { count: offDrafts ?? 0 })}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setOffDrafts(null)}>{t('app.cancel')}</Button>
          <Button color="gbrRed" onClick={() => void doSave()}>{t('admin.category.offConfirm')}</Button>
        </Group>
      </Modal>
      <UnsavedModal blocker={blocker} />
    </Stack>
  );
}
```

Notes for the implementer:
- `useLoad` keeps the previous data while reloading, so after a `CONFLICT` the effect resets the form from the fresh row (the server wins).
- On a new category the route changes to `/admin/categories/:id` after the first full save; that route element is a different `CategoryPage` instance and loads from the server.
- The first test shows the problems only after the first save click (`showProblems`), never while typing.

- [ ] **Step 6: Run the tests**

Run: `npm run web:test && npm --prefix web run typecheck`
Expected: PASS. If a Mantine query in the test does not match (e.g. the `Select` exposes `combobox` instead of `textbox` in this Mantine version), adjust the query in the test to the role Mantine renders — do not change the component to satisfy the test.

- [ ] **Step 7: Commit**

```bash
git add web/src
git commit -m "feat(web): category editor with translations, fees, evidence matrix and conflict handling

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 9: Rule versions — list, draft editor, publish

**Files:**
- Create: `web/src/lib/admin/rules.ts`
- Modify: `web/src/pages/admin/RulesPage.tsx`, `web/src/pages/admin/RuleVersionPage.tsx`, locales
- Test: `web/src/lib/admin/__tests__/rules.test.ts`, `web/src/pages/admin/__tests__/RulesPage.test.tsx`, `web/src/pages/admin/__tests__/RuleVersionPage.test.tsx`

**Interfaces:**
- Consumes: RPCs from Task 2; `LangTabs`, `TextByLang`, `useUnsavedGuard`, `UnsavedModal` (Task 8); `toText`, `missingLangs` (Task 5); `nullable` (Task 7).
- Produces (`web/src/lib/admin/rules.ts`):

```ts
export interface RuleVersion { id: string; version: string; body: I18nText; publishedAt: string | null }
export function sortVersions(list: RuleVersion[]): RuleVersion[];          // drafts first, then newest published
export function currentVersionId(list: RuleVersion[], now?: Date): string | null; // latest published_at <= now
export function loadRuleVersions(): Promise<RuleVersion[]>;
export function loadRuleVersion(id: string): Promise<RuleVersion>;
export function saveRuleVersion(id: string | null, version: string, body: I18nText): Promise<RuleVersion>;
export function ruleDraftsAffected(): Promise<number>;
export function publishRuleVersion(id: string): Promise<number>;
```

- [ ] **Step 1: Write the failing tests**

`web/src/lib/admin/__tests__/rules.test.ts`:

```ts
import { currentVersionId, sortVersions, type RuleVersion } from '../rules';

vi.mock('../../supabase', () => ({ supabase: {} }));

const v = (id: string, publishedAt: string | null): RuleVersion => ({ id, version: id, body: {}, publishedAt });

test('drafts come first, then published versions from newest', () => {
  const list = [v('1.0', '2026-01-01T00:00:00Z'), v('3.0', null), v('2.0', '2026-06-01T00:00:00Z')];
  expect(sortVersions(list).map((x) => x.id)).toEqual(['3.0', '2.0', '1.0']);
});

test('the current version is the latest one already published', () => {
  const list = [v('1.0', '2026-01-01T00:00:00Z'), v('2.0', '2026-06-01T00:00:00Z'), v('3.0', null)];
  expect(currentVersionId(list, new Date('2026-10-13T00:00:00Z'))).toBe('2.0');
  expect(currentVersionId([v('3.0', null)])).toBeNull();
});
```

`web/src/pages/admin/__tests__/RulesPage.test.tsx`:

```tsx
import { screen, within } from '@testing-library/react';
import { loadRuleVersions } from '../../../lib/admin/rules';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { RulesPage } from '../RulesPage';

vi.mock('../../../lib/admin/rules', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/admin/rules')>()),
  loadRuleVersions: vi.fn(),
}));

test('lists drafts first and marks the current version', async () => {
  void i18n.changeLanguage('en');
  vi.mocked(loadRuleVersions).mockResolvedValue([
    { id: 'a', version: '1.0', body: {}, publishedAt: '2026-01-01T00:00:00Z' },
    { id: 'b', version: '1.1', body: {}, publishedAt: null },
  ]);
  renderRoutes([{ path: '/admin/rules', element: <RulesPage /> }], '/admin/rules');
  const rows = await screen.findAllByRole('row');
  expect(within(rows[1]).getByText('1.1')).toBeInTheDocument();
  expect(within(rows[1]).getByText(i18n.t('admin.rules.draft'))).toBeInTheDocument();
  expect(within(rows[2]).getByText(i18n.t('admin.rules.current'))).toBeInTheDocument();
});
```

`web/src/pages/admin/__tests__/RuleVersionPage.test.tsx`:

```tsx
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  loadRuleVersion, publishRuleVersion, ruleDraftsAffected, saveRuleVersion,
} from '../../../lib/admin/rules';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { RuleVersionPage } from '../RuleVersionPage';

vi.mock('../../../lib/admin/rules', () => ({
  loadRuleVersion: vi.fn(), saveRuleVersion: vi.fn(), publishRuleVersion: vi.fn(), ruleDraftsAffected: vi.fn(),
}));

const render = (route: string) => renderRoutes([
  { path: '/admin/rules/new', element: <RuleVersionPage key="new" /> },
  { path: '/admin/rules/:id', element: <RuleVersionPage /> },
], route);

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(ruleDraftsAffected).mockResolvedValue(7);
  vi.mocked(publishRuleVersion).mockResolvedValue(7);
});

test('a published version is read-only and can seed a new version', async () => {
  const user = userEvent.setup();
  vi.mocked(loadRuleVersion).mockResolvedValue({ id: 'p1', version: '1.0', body: { en: 'Old rules', ru: 'Старые правила' }, publishedAt: '2026-01-01T00:00:00Z' });
  render('/admin/rules/p1');
  expect(await screen.findByText('Old rules')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: i18n.t('admin.rules.save') })).toBeNull();
  await user.click(screen.getByRole('link', { name: i18n.t('admin.rules.newFrom') }));
  expect(await screen.findByDisplayValue('Old rules')).toBeInTheDocument();
  expect(screen.getByLabelText(new RegExp(`^${i18n.t('admin.rules.version')}`))).toHaveValue('');
});

test('a draft is saved, then published after a confirmation that counts the drafts to re-accept', async () => {
  const user = userEvent.setup();
  vi.mocked(loadRuleVersion).mockResolvedValue({ id: 'd1', version: '2.0', body: { en: 'New', ru: 'Новые' }, publishedAt: null });
  vi.mocked(saveRuleVersion).mockImplementation(async (id, version, body) => ({ id: id ?? 'd1', version, body, publishedAt: null }));
  render('/admin/rules/d1');
  const body = await screen.findByDisplayValue('New');
  await user.type(body, ' rules');
  expect(screen.getByRole('button', { name: i18n.t('admin.rules.publish') })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: i18n.t('admin.rules.save') }));
  await waitFor(() => expect(saveRuleVersion).toHaveBeenCalledWith('d1', '2.0', { en: 'New rules', ru: 'Новые' }));
  await user.click(screen.getByRole('button', { name: i18n.t('admin.rules.publish') }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(i18n.t('admin.rules.publishBody', { count: 7 }))).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.rules.publishConfirm') }));
  await waitFor(() => expect(publishRuleVersion).toHaveBeenCalledWith('d1'));
  expect(await screen.findByText(i18n.t('admin.rules.publishedNote', { count: 7 }))).toBeInTheDocument();
});

test('publishing without the Russian text shows the server reason', async () => {
  const user = userEvent.setup();
  vi.mocked(loadRuleVersion).mockResolvedValue({ id: 'd1', version: '2.0', body: { en: 'New' }, publishedAt: null });
  vi.mocked(publishRuleVersion).mockRejectedValue({ message: 'RULES_TEXT_MISSING' });
  render('/admin/rules/d1');
  await screen.findByDisplayValue('New');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.rules.publish') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: i18n.t('admin.rules.publishConfirm') }));
  expect(await screen.findByText(i18n.t('errors.RULES_TEXT_MISSING'))).toBeInTheDocument();
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test -- rules RulesPage RuleVersionPage`
Expected: FAIL.

- [ ] **Step 3: Locale keys**

`en.json` → `"admin"`:

```json
    "rules": {
      "title": "Rules",
      "new": "New version",
      "version": "Version",
      "status": "Status",
      "draft": "Draft",
      "publishedOn": "Published {{date}}",
      "current": "Current",
      "empty": "No versions yet.",
      "body": "Text",
      "preview": "How applicants see it",
      "save": "Save draft",
      "publish": "Publish",
      "publishHint": "Save the draft before publishing.",
      "publishTitle": "Publish this version?",
      "publishBody": "After publishing the text can't be changed. {{count}} drafts will have to accept the rules again.",
      "publishConfirm": "Publish",
      "publishedNote": "Published. {{count}} drafts must accept the rules again.",
      "readOnly": "Published versions can't be changed. Create a new version instead.",
      "newFrom": "New version from this one"
    },
```

`ru.json` → `"admin"`:

```json
    "rules": {
      "title": "Правила",
      "new": "Новая версия",
      "version": "Версия",
      "status": "Статус",
      "draft": "Черновик",
      "publishedOn": "Опубликована {{date}}",
      "current": "Текущая",
      "empty": "Версий пока нет.",
      "body": "Текст",
      "preview": "Как это увидит заявитель",
      "save": "Сохранить черновик",
      "publish": "Опубликовать",
      "publishHint": "Сохраните черновик перед публикацией.",
      "publishTitle": "Опубликовать эту версию?",
      "publishBody": "После публикации текст изменить нельзя. Черновиков, которым придётся заново принять правила: {{count}}.",
      "publishConfirm": "Опубликовать",
      "publishedNote": "Опубликовано. Черновиков, которым нужно заново принять правила: {{count}}.",
      "readOnly": "Опубликованную версию изменить нельзя. Создайте новую.",
      "newFrom": "Новая версия на основе этой"
    },
```

`errors` (en / ru):

```json
    "VERSION_TAKEN": "This version number is already used.",
    "RULES_TEXT_MISSING": "Add the English and Russian text before publishing.",
    "RULES_NOT_FOUND": "Rules version not found."
```

```json
    "VERSION_TAKEN": "Такой номер версии уже есть.",
    "RULES_TEXT_MISSING": "Перед публикацией добавьте текст на английском и русском.",
    "RULES_NOT_FOUND": "Версия правил не найдена."
```

- [ ] **Step 4: Implement the data layer**

`web/src/lib/admin/rules.ts`:

```ts
import { supabase } from '../supabase';
import { nullable } from './nullable';
import { cleanText, toText, type I18nText } from './text';

export interface RuleVersion { id: string; version: string; body: I18nText; publishedAt: string | null }

const toVersion = (r: { id: string; version: string; body: unknown; published_at: string | null }): RuleVersion =>
  ({ id: r.id, version: r.version, body: toText(r.body), publishedAt: r.published_at });

export function sortVersions(list: RuleVersion[]): RuleVersion[] {
  return [...list].sort((a, b) => {
    if (!a.publishedAt || !b.publishedAt) return a.publishedAt ? 1 : b.publishedAt ? -1 : b.version.localeCompare(a.version);
    return b.publishedAt.localeCompare(a.publishedAt);
  });
}

export function currentVersionId(list: RuleVersion[], now = new Date()): string | null {
  const published = list.filter((v) => v.publishedAt && new Date(v.publishedAt) <= now);
  return sortVersions(published)[0]?.id ?? null;
}

export async function loadRuleVersions(): Promise<RuleVersion[]> {
  const { data, error } = await supabase.from('rule_versions').select('id, version, body, published_at');
  if (error) throw error;
  return sortVersions((data ?? []).map(toVersion));
}

export async function loadRuleVersion(id: string): Promise<RuleVersion> {
  const { data, error } = await supabase.from('rule_versions').select('id, version, body, published_at').eq('id', id).single();
  if (error) throw error;
  return toVersion(data);
}

export async function saveRuleVersion(id: string | null, version: string, body: I18nText): Promise<RuleVersion> {
  const { data, error } = await supabase.rpc('rule_version_save', { p_id: nullable(id), p_version: version.trim(), p_body: cleanText(body) });
  if (error) throw error;
  return toVersion(data as { id: string; version: string; body: unknown; published_at: string | null });
}

export async function ruleDraftsAffected(): Promise<number> {
  const { data, error } = await supabase.rpc('rule_drafts_affected');
  if (error) throw error;
  return data ?? 0;
}

export async function publishRuleVersion(id: string): Promise<number> {
  const { data, error } = await supabase.rpc('rule_version_publish', { p_id: id });
  if (error) throw error;
  return data ?? 0;
}
```

- [ ] **Step 5: Implement the pages**

`web/src/pages/admin/RulesPage.tsx`:

```tsx
import { Anchor, Badge, Button, Group, Stack, Table, Text, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import { currentVersionId, loadRuleVersions } from '../../lib/admin/rules';
import { formatDate } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

export function RulesPage() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad(loadRuleVersions, []);
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const current = currentVersionId(data);
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('admin.rules.title')}</Title>
        <Button component={Link} to="/admin/rules/new">{t('admin.rules.new')}</Button>
      </Group>
      {data.length === 0 ? <Text c="dimmed">{t('admin.rules.empty')}</Text> : (
        <Table highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('admin.rules.version')}</Table.Th>
              <Table.Th>{t('admin.rules.status')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.map((v) => (
              <Table.Tr key={v.id}>
                <Table.Td><Anchor component={Link} to={`/admin/rules/${v.id}`}>{v.version}</Anchor></Table.Td>
                <Table.Td>
                  <Group gap="xs">
                    {v.publishedAt
                      ? <Text size="sm">{t('admin.rules.publishedOn', { date: formatDate(v.publishedAt, false) })}</Text>
                      : <Badge variant="light" color="yellow">{t('admin.rules.draft')}</Badge>}
                    {v.id === current ? <Badge variant="light" color="teal">{t('admin.rules.current')}</Badge> : null}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
```

`web/src/pages/admin/RuleVersionPage.tsx`:

```tsx
import { Alert, Button, Group, Modal, Paper, Stack, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import { LangTabs, TextByLang } from '../../components/admin/TextFields';
import { UnsavedModal, useUnsavedGuard } from '../../components/admin/useUnsavedGuard';
import {
  loadRuleVersion, publishRuleVersion, ruleDraftsAffected, saveRuleVersion, type RuleVersion,
} from '../../lib/admin/rules';
import type { ContentLang, I18nText } from '../../lib/admin/text';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

export function RuleVersionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id: routeId } = useParams();
  const [params] = useSearchParams();
  const from = params.get('from');
  const sourceId = routeId ?? from;
  const loaded = useLoad<RuleVersion | null>(() => (sourceId ? loadRuleVersion(sourceId) : Promise.resolve(null)), [sourceId]);

  const [version, setVersion] = useState('');
  const [body, setBody] = useState<I18nText>({});
  const [baseline, setBaseline] = useState('{"version":"","body":{}}');
  const [lang, setLang] = useState<ContentLang>('en');
  const [busy, setBusy] = useState(false);
  const [affected, setAffected] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded.data) return;
    // "new from" copies the text only; the version number is new
    const v = routeId ? loaded.data.version : '';
    setVersion(v);
    setBody(loaded.data.body);
    setBaseline(JSON.stringify({ version: routeId ? v : '', body: routeId ? loaded.data.body : {} }));
  }, [loaded.data, routeId]);

  const dirty = JSON.stringify({ version, body }) !== baseline;
  const { blocker, release } = useUnsavedGuard(dirty);

  if (sourceId && loaded.error && !loaded.data) return <ErrorState error={loaded.error} onRetry={loaded.reload} />;
  if (sourceId && !loaded.data) return <Loading />;

  const published = routeId ? loaded.data?.publishedAt ?? null : null;

  if (published) {
    return (
      <Stack>
        <Title order={2}>{t('admin.rules.version')} {loaded.data!.version}</Title>
        {note ? <Alert color="teal" variant="light">{note}</Alert> : null}
        <Text c="dimmed">{t('admin.rules.publishedOn', { date: formatDate(published) })}</Text>
        <Alert variant="light">{t('admin.rules.readOnly')}</Alert>
        <LangTabs value={lang} onChange={setLang} missing={[]} />
        <Paper withBorder p="lg"><Text style={{ whiteSpace: 'pre-wrap' }}>{loaded.data!.body[lang] ?? ''}</Text></Paper>
        <Button component={Link} to={`/admin/rules/new?from=${routeId}`} w="fit-content">{t('admin.rules.newFrom')}</Button>
      </Stack>
    );
  }

  const save = async () => {
    setBusy(true);
    try {
      const saved = await saveRuleVersion(routeId ?? null, version, body);
      setBaseline(JSON.stringify({ version: saved.version, body: saved.body }));
      setVersion(saved.version);
      setBody(saved.body);
      notifications.show({ color: 'teal', message: t('admin.saved') });
      if (!routeId) {
        release();
        navigate(`/admin/rules/${saved.id}`, { replace: true });
      }
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const askPublish = async () => {
    try {
      setAffected(await ruleDraftsAffected());
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    }
  };

  const publish = async () => {
    setAffected(null);
    setBusy(true);
    try {
      const count = await publishRuleVersion(routeId!);
      setNote(t('admin.rules.publishedNote', { count }));
      loaded.reload();
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack>
      <Title order={2}>{routeId ? `${t('admin.rules.version')} ${version}` : t('admin.rules.new')}</Title>
      {note ? <Alert color="teal" variant="light">{note}</Alert> : null}
      <TextInput label={t('admin.rules.version')} value={version} maxLength={20} w={200}
        onChange={(e) => setVersion(e.currentTarget.value)} />
      <LangTabs value={lang} onChange={setLang} missing={[]} />
      <Group grow align="flex-start">
        <TextByLang label={t('admin.rules.body')} lang={lang} value={body} onChange={setBody} multiline required />
        <Paper withBorder p="md">
          <Text size="sm" c="dimmed" mb="xs">{t('admin.rules.preview')}</Text>
          <Text style={{ whiteSpace: 'pre-wrap' }}>{body[lang] ?? ''}</Text>
        </Paper>
      </Group>
      <Group justify="flex-end">
        {routeId && dirty ? <Text size="sm" c="dimmed">{t('admin.rules.publishHint')}</Text> : null}
        <Button variant="default" onClick={() => void save()} loading={busy} disabled={!version.trim()}>{t('admin.rules.save')}</Button>
        <Button onClick={() => void askPublish()} disabled={!routeId || dirty || busy}>{t('admin.rules.publish')}</Button>
      </Group>

      <Modal opened={affected !== null} onClose={() => setAffected(null)} title={t('admin.rules.publishTitle')} centered>
        <Text mb="md">{t('admin.rules.publishBody', { count: affected ?? 0 })}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setAffected(null)}>{t('app.cancel')}</Button>
          <Button onClick={() => void publish()}>{t('admin.rules.publishConfirm')}</Button>
        </Group>
      </Modal>
      <UnsavedModal blocker={blocker} />
    </Stack>
  );
}
```

- [ ] **Step 6: Run the tests**

Run: `npm run web:test && npm --prefix web run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add web/src
git commit -m "feat(web): rule versions — drafts, preview and publishing with the re-acceptance count

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Staff — directory, invitations, roles

**Files:**
- Create: `web/src/lib/admin/staff.ts`, `web/src/components/admin/InviteModal.tsx`, `web/src/components/admin/StaffDrawer.tsx`
- Modify: `web/src/pages/admin/StaffPage.tsx`, locales
- Test: `web/src/lib/admin/__tests__/staff.test.ts`, `web/src/pages/admin/__tests__/StaffPage.test.tsx`

**Interfaces:**
- Consumes: `staff_directory`, `staff_set_roles` (Task 3); `staff-invite` (Task 4); `callFunction` (`web/src/lib/functions.ts`); `loadCountries(): Promise<Option[]>` (`web/src/lib/queue.ts`); `formatDate` (`web/src/lib/i18n.ts`).
- Produces (`web/src/lib/admin/staff.ts`):

```ts
export type StaffRole = Database['public']['Enums']['staff_role'];
export const ALL_ROLES: StaffRole[];   // expert, committee, country_officer, finance, super_admin
export interface StaffMember {
  userId: string; email: string; name: string | null; roles: StaffRole[]; countryCode: string | null;
  lastSignInAt: string | null; invitedAt: string | null; mfaEnabled: boolean; openCases: number;
}
export interface InviteInput { email: string; roles: StaffRole[]; countryCode: string | null; locale: 'en' | 'ru' }
export type InviteStatus = 'invited' | 'reinvited' | 'roles_granted';
export function filterStaff(list: StaffMember[], f: { q: string; role: StaffRole | null }): StaffMember[];
export function adminCount(list: StaffMember[]): number;
export function removalBlock(member: StaffMember, next: StaffRole[], ctx: { selfId: string; admins: number }): 'self' | 'last' | null;
export function loadStaff(): Promise<StaffMember[]>;
export function setRoles(userId: string, roles: StaffRole[], countryCode: string | null): Promise<StaffRole[]>;
export function inviteStaff(input: InviteInput): Promise<{ user_id: string; status: InviteStatus }>;
```

- [ ] **Step 1: Write the failing tests**

`web/src/lib/admin/__tests__/staff.test.ts`:

```ts
import { adminCount, filterStaff, removalBlock, type StaffMember } from '../staff';

vi.mock('../../supabase', () => ({ supabase: {} }));

const m = (userId: string, roles: StaffMember['roles'], over: Partial<StaffMember> = {}): StaffMember => ({
  userId, email: `${userId}@gbr.test`, name: null, roles, countryCode: null, lastSignInAt: null, invitedAt: null,
  mfaEnabled: false, openCases: 0, ...over,
});

test('filterStaff matches name or e-mail, case-insensitively, and the role', () => {
  const list = [m('ann', ['expert'], { name: 'Anna Ivanova' }), m('bob', ['committee']), m('cid', ['expert', 'committee'])];
  expect(filterStaff(list, { q: 'ivan', role: null }).map((x) => x.userId)).toEqual(['ann']);
  expect(filterStaff(list, { q: 'BOB@', role: null }).map((x) => x.userId)).toEqual(['bob']);
  expect(filterStaff(list, { q: '', role: 'committee' }).map((x) => x.userId)).toEqual(['bob', 'cid']);
});

test('removalBlock protects the own and the last super admin role', () => {
  const me = m('me', ['super_admin']);
  const other = m('other', ['super_admin', 'expert']);
  expect(removalBlock(me, [], { selfId: 'me', admins: 2 })).toBe('self');
  expect(removalBlock(other, ['expert'], { selfId: 'me', admins: 1 })).toBe('last');
  expect(removalBlock(other, ['expert'], { selfId: 'me', admins: 2 })).toBeNull();
  expect(removalBlock(other, ['super_admin'], { selfId: 'me', admins: 1 })).toBeNull();
});

test('adminCount counts super admins', () => {
  expect(adminCount([m('a', ['super_admin']), m('b', ['expert']), m('c', ['super_admin', 'expert'])])).toBe(2);
});
```

`web/src/pages/admin/__tests__/StaffPage.test.tsx`:

```tsx
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { inviteStaff, loadStaff, setRoles, type StaffMember } from '../../../lib/admin/staff';
import i18n from '../../../lib/i18n';
import { loadCountries } from '../../../lib/queue';
import { StaffContext } from '../../../lib/staffContext';
import { renderRoutes } from '../../../test/render';
import { StaffPage } from '../StaffPage';

vi.mock('../../../lib/admin/staff', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/admin/staff')>()),
  loadStaff: vi.fn(), setRoles: vi.fn(), inviteStaff: vi.fn(),
}));
vi.mock('../../../lib/queue', () => ({ loadCountries: vi.fn() }));

const m = (userId: string, roles: StaffMember['roles'], over: Partial<StaffMember> = {}): StaffMember => ({
  userId, email: `${userId}@gbr.test`, name: null, roles, countryCode: null, lastSignInAt: '2026-10-01T10:00:00Z',
  invitedAt: null, mfaEnabled: true, openCases: 0, ...over,
});
const me = { userId: 'me', email: 'me@gbr.test', kind: { isAdmin: true, isExpert: false, isCommittee: false } };

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadStaff).mockResolvedValue([
    m('me', ['super_admin'], { name: 'Me Admin' }),
    m('ann', ['expert'], { name: 'Anna Expert', openCases: 3 }),
    m('new', ['committee'], { lastSignInAt: null, mfaEnabled: false, invitedAt: '2026-10-12T10:00:00Z' }),
  ]);
  vi.mocked(loadCountries).mockResolvedValue([{ value: 'KZ', label: 'Kazakhstan' }]);
  vi.mocked(inviteStaff).mockResolvedValue({ user_id: 'u9', status: 'invited' });
  vi.mocked(setRoles).mockResolvedValue([]);
});

const render = () => renderRoutes([{
  path: '/admin/staff',
  element: <StaffContext.Provider value={me}><StaffPage /></StaffContext.Provider>,
}], '/admin/staff');

test('lists staff with roles, MFA and pending invitations; search narrows the list', async () => {
  const user = userEvent.setup();
  render();
  expect(await screen.findByText('Anna Expert')).toBeInTheDocument();
  expect(screen.getByText(i18n.t('admin.staff.notSignedIn'))).toBeInTheDocument();
  await user.type(screen.getByLabelText(i18n.t('admin.staff.search')), 'anna');
  expect(screen.queryByText('Me Admin')).toBeNull();
  expect(screen.getByText('Anna Expert')).toBeInTheDocument();
});

test('the invitation asks for a country only for a country officer and reports the result', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: i18n.t('admin.staff.invite') }));
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByLabelText(new RegExp(i18n.t('admin.staff.inviteEmail'))), 'Officer@Example.org ');
  // exact label: the "Country officer" checkbox also contains the word
  expect(within(dialog).queryByLabelText(i18n.t('admin.staff.inviteCountry'))).toBeNull();
  await user.click(within(dialog).getByLabelText(i18n.t('role.country_officer')));
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.staff.inviteSend') }));
  expect(await within(dialog).findByText(i18n.t('admin.problems.country'))).toBeInTheDocument();
  await user.click(within(dialog).getByLabelText(i18n.t('admin.staff.inviteCountry')));
  await user.click(await screen.findByRole('option', { name: 'Kazakhstan' }));
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.staff.inviteSend') }));
  await waitFor(() => expect(inviteStaff).toHaveBeenCalledWith({
    email: 'officer@example.org', roles: ['country_officer'], countryCode: 'KZ', locale: 'en',
  }));
  expect(await screen.findByText(i18n.t('admin.staff.invited', { email: 'officer@example.org' }))).toBeInTheDocument();
  expect(loadStaff).toHaveBeenCalledTimes(2);
});

test('an admin cannot remove their own super admin role', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: /Me Admin/ }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText(i18n.t('admin.staff.selfAdmin'))).toBeInTheDocument();
  expect(within(drawer).getByRole('button', { name: i18n.t('admin.staff.removeAll') })).toBeDisabled();
});

test('taking the expert role from someone with open cases warns first', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: /Anna Expert/ }));
  const drawer = await screen.findByRole('dialog');
  await user.click(within(drawer).getByLabelText(i18n.t('role.expert')));
  await user.click(within(drawer).getByLabelText(i18n.t('role.committee')));
  await user.click(within(drawer).getByRole('button', { name: i18n.t('admin.staff.saveRoles') }));
  expect(await screen.findByText(i18n.t('admin.staff.expertOpenCases', { count: 3 }))).toBeInTheDocument();
  expect(setRoles).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: i18n.t('admin.staff.confirmRoles') }));
  await waitFor(() => expect(setRoles).toHaveBeenCalledWith('ann', ['committee'], null));
});

test('a pending invitee can get the invitation again', async () => {
  const user = userEvent.setup();
  vi.mocked(inviteStaff).mockResolvedValue({ user_id: 'new', status: 'reinvited' });
  render();
  await user.click(await screen.findByRole('button', { name: /new@gbr\.test/ }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: i18n.t('admin.staff.resend') }));
  await waitFor(() => expect(inviteStaff).toHaveBeenCalledWith({
    email: 'new@gbr.test', roles: ['committee'], countryCode: null, locale: 'en',
  }));
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test -- staff StaffPage`
Expected: FAIL.

- [ ] **Step 3: Locale keys**

`en.json` → `"admin"` (and `"problems"` gets `email`, `country`, `roles`):

```json
    "staff": {
      "title": "Staff",
      "invite": "Invite",
      "search": "Search by name or e-mail",
      "roleFilter": "Role",
      "allRoles": "All roles",
      "person": "Person",
      "roles": "Roles",
      "country": "Country",
      "mfa": "Two-factor",
      "mfaOn": "On",
      "mfaOff": "Not set up",
      "lastSignIn": "Last sign-in",
      "notSignedIn": "Invited, not signed in yet",
      "openCases": "Open cases",
      "empty": "Nobody matches.",
      "unnamed": "No name yet",
      "inviteTitle": "Invite a staff member",
      "inviteEmail": "E-mail",
      "inviteRoles": "Roles",
      "inviteCountry": "Country",
      "inviteLanguage": "E-mail language",
      "inviteSend": "Send invitation",
      "invited": "Invitation sent to {{email}}.",
      "reinvited": "A new invitation was sent to {{email}}.",
      "rolesGranted": "{{email}} already has an account: the roles are added and a sign-in link was sent.",
      "saveRoles": "Save roles",
      "confirmRoles": "Save anyway",
      "resend": "Send the invitation again",
      "removeAll": "Remove all roles",
      "removeAllTitle": "Remove all roles?",
      "removeAllBody": "{{email}} will lose access to the portal.",
      "selfAdmin": "You can't remove your own super admin role.",
      "lastAdmin": "The last super admin can't be removed.",
      "expertOpenCases": "{{count}} open cases are assigned to this expert. Reassign them in the queue after saving."
    },
```

```json
      "email": "Enter a valid e-mail.",
      "country": "Choose the country.",
      "roles": "Choose at least one role."
```

`ru.json`:

```json
    "staff": {
      "title": "Сотрудники",
      "invite": "Пригласить",
      "search": "Поиск по имени или e-mail",
      "roleFilter": "Роль",
      "allRoles": "Все роли",
      "person": "Сотрудник",
      "roles": "Роли",
      "country": "Страна",
      "mfa": "Двухфакторная защита",
      "mfaOn": "Включена",
      "mfaOff": "Не настроена",
      "lastSignIn": "Последний вход",
      "notSignedIn": "Приглашён, ещё не входил",
      "openCases": "Открытые дела",
      "empty": "Никого не найдено.",
      "unnamed": "Имя не указано",
      "inviteTitle": "Пригласить сотрудника",
      "inviteEmail": "E-mail",
      "inviteRoles": "Роли",
      "inviteCountry": "Страна",
      "inviteLanguage": "Язык письма",
      "inviteSend": "Отправить приглашение",
      "invited": "Приглашение отправлено на {{email}}.",
      "reinvited": "Новое приглашение отправлено на {{email}}.",
      "rolesGranted": "У {{email}} уже есть аккаунт: роли добавлены, ссылка для входа отправлена.",
      "saveRoles": "Сохранить роли",
      "confirmRoles": "Всё равно сохранить",
      "resend": "Отправить приглашение ещё раз",
      "removeAll": "Снять все роли",
      "removeAllTitle": "Снять все роли?",
      "removeAllBody": "{{email}} потеряет доступ к порталу.",
      "selfAdmin": "Свою роль супер-администратора снять нельзя.",
      "lastAdmin": "Последнего супер-администратора снять нельзя.",
      "expertOpenCases": "За этим экспертом открытых дел: {{count}}. После сохранения переназначьте их в очереди."
    },
```

```json
      "email": "Введите корректный e-mail.",
      "country": "Выберите страну.",
      "roles": "Выберите хотя бы одну роль."
```

`errors` (en / ru):

```json
    "COUNTRY_REQUIRED": "A country officer needs a country.",
    "SELF_DEMOTION": "You can't remove your own super admin role.",
    "LAST_SUPER_ADMIN": "The last super admin can't be removed.",
    "USER_NOT_FOUND": "This account no longer exists."
```

```json
    "COUNTRY_REQUIRED": "Для представителя страны нужно выбрать страну.",
    "SELF_DEMOTION": "Свою роль супер-администратора снять нельзя.",
    "LAST_SUPER_ADMIN": "Последнего супер-администратора снять нельзя.",
    "USER_NOT_FOUND": "Этот аккаунт больше не существует."
```

- [ ] **Step 4: Implement the data layer**

`web/src/lib/admin/staff.ts`:

```ts
import type { Database } from '@shared/database.types';
import { callFunction } from '../functions';
import { supabase } from '../supabase';
import { nullable } from './nullable';

export type StaffRole = Database['public']['Enums']['staff_role'];
export const ALL_ROLES: StaffRole[] = ['expert', 'committee', 'country_officer', 'finance', 'super_admin'];

export interface StaffMember {
  userId: string; email: string; name: string | null; roles: StaffRole[]; countryCode: string | null;
  lastSignInAt: string | null; invitedAt: string | null; mfaEnabled: boolean; openCases: number;
}
export interface InviteInput { email: string; roles: StaffRole[]; countryCode: string | null; locale: 'en' | 'ru' }
export type InviteStatus = 'invited' | 'reinvited' | 'roles_granted';

export function filterStaff(list: StaffMember[], f: { q: string; role: StaffRole | null }): StaffMember[] {
  const q = f.q.trim().toLowerCase();
  return list.filter((s) =>
    (!f.role || s.roles.includes(f.role)) &&
    (!q || s.email.toLowerCase().includes(q) || (s.name ?? '').toLowerCase().includes(q)));
}

export function adminCount(list: StaffMember[]): number {
  return list.filter((s) => s.roles.includes('super_admin')).length;
}

/** Same guards as staff_apply_roles; the UI explains them before the server refuses. */
export function removalBlock(member: StaffMember, next: StaffRole[], ctx: { selfId: string; admins: number }): 'self' | 'last' | null {
  if (!member.roles.includes('super_admin') || next.includes('super_admin')) return null;
  if (member.userId === ctx.selfId) return 'self';
  return ctx.admins <= 1 ? 'last' : null;
}

export async function loadStaff(): Promise<StaffMember[]> {
  const { data, error } = await supabase.rpc('staff_directory');
  if (error) throw error;
  return (data ?? []).map((r) => ({
    userId: r.user_id, email: r.email, name: r.full_name?.trim() || null, roles: r.roles ?? [], countryCode: r.country_code,
    lastSignInAt: r.last_sign_in_at, invitedAt: r.invited_at, mfaEnabled: r.mfa_enabled, openCases: r.open_cases,
  }));
}

export async function setRoles(userId: string, roles: StaffRole[], countryCode: string | null): Promise<StaffRole[]> {
  const { data, error } = await supabase.rpc('staff_set_roles', { p_user: userId, p_roles: roles, p_country: nullable(countryCode) });
  if (error) throw error;
  return data ?? [];
}

export function inviteStaff(input: InviteInput): Promise<{ user_id: string; status: InviteStatus }> {
  return callFunction('staff-invite', {
    body: { email: input.email, roles: input.roles, country_code: input.countryCode, locale: input.locale },
  });
}
```

- [ ] **Step 5: Implement the modal, drawer and page**

`web/src/components/admin/InviteModal.tsx`:

```tsx
import { Button, Checkbox, Group, Modal, SegmentedControl, Select, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ALL_ROLES, inviteStaff, type StaffRole } from '../../lib/admin/staff';
import { errorMessage } from '../../lib/errors';
import type { Option } from '../../lib/queue';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function InviteModal({ opened, onClose, onDone, countries }: {
  opened: boolean; onClose: () => void; onDone: () => void; countries: Option[];
}) {
  const { t, i18n } = useTranslation();
  const [email, setEmail] = useState('');
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [country, setCountry] = useState<string | null>(null);
  const [locale, setLocale] = useState<'en' | 'ru'>(i18n.language === 'ru' ? 'ru' : 'en');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  const clean = email.trim().toLowerCase();
  const officer = roles.includes('country_officer');
  const problems = { email: !EMAIL.test(clean), roles: roles.length === 0, country: officer && !country };

  const close = () => {
    setEmail(''); setRoles([]); setCountry(null); setTried(false);
    onClose();
  };

  const send = async () => {
    setTried(true);
    if (problems.email || problems.roles || problems.country) return;
    setBusy(true);
    try {
      const res = await inviteStaff({ email: clean, roles, countryCode: officer ? country : null, locale });
      const key = res.status === 'roles_granted' ? 'rolesGranted' : res.status;
      notifications.show({ color: 'teal', message: t(`admin.staff.${key}`, { email: clean }) });
      onDone();
      close();
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={close} title={t('admin.staff.inviteTitle')} centered>
      <Stack>
        <TextInput label={t('admin.staff.inviteEmail')} type="email" value={email} onChange={(e) => setEmail(e.currentTarget.value)}
          error={tried && problems.email ? t('admin.problems.email') : undefined} />
        <Checkbox.Group label={t('admin.staff.inviteRoles')} value={roles} onChange={(v) => setRoles(v as StaffRole[])}
          error={tried && problems.roles ? t('admin.problems.roles') : undefined}>
          <Stack gap={6} mt={6}>
            {ALL_ROLES.map((r) => <Checkbox key={r} value={r} label={t(`role.${r}`)} />)}
          </Stack>
        </Checkbox.Group>
        {officer ? (
          <Select label={t('admin.staff.inviteCountry')} data={countries} value={country} onChange={setCountry} searchable
            error={tried && problems.country ? t('admin.problems.country') : undefined} />
        ) : null}
        <Stack gap={4}>
          <Text size="sm" fw={500}>{t('admin.staff.inviteLanguage')}</Text>
          <SegmentedControl value={locale} onChange={(v) => setLocale(v as 'en' | 'ru')}
            data={[{ value: 'ru', label: 'Русский' }, { value: 'en', label: 'English' }]} />
        </Stack>
        <Group justify="flex-end">
          <Button variant="default" onClick={close}>{t('app.cancel')}</Button>
          <Button onClick={() => void send()} loading={busy}>{t('admin.staff.inviteSend')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
```

`web/src/components/admin/StaffDrawer.tsx`:

```tsx
import { Alert, Button, Checkbox, Drawer, Group, Modal, Select, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ALL_ROLES, inviteStaff, removalBlock, setRoles, type StaffMember, type StaffRole } from '../../lib/admin/staff';
import { errorMessage } from '../../lib/errors';
import type { Option } from '../../lib/queue';

type Pending = { roles: StaffRole[]; country: string | null; reason: 'expert' | 'removeAll' } | null;

export function StaffDrawer({ member, selfId, admins, countries, onClose, onChanged }: {
  member: StaffMember | null; selfId: string; admins: number; countries: Option[];
  onClose: () => void; onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [roles, setRoleList] = useState<StaffRole[]>([]);
  const [country, setCountry] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setRoleList(member?.roles ?? []);
    setCountry(member?.countryCode ?? null);
  }, [member]);

  if (!member) return null;
  const ctx = { selfId, admins };
  const block = removalBlock(member, roles, ctx);
  const removeAllBlock = removalBlock(member, [], ctx);
  const officer = roles.includes('country_officer');

  const apply = async (next: StaffRole[], nextCountry: string | null) => {
    setPending(null);
    setBusy(true);
    try {
      await setRoles(member.userId, next, next.includes('country_officer') ? nextCountry : null);
      notifications.show({ color: 'teal', message: t('admin.saved') });
      onChanged();
      if (next.length === 0) onClose();
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (member.roles.includes('expert') && !roles.includes('expert') && member.openCases > 0) {
      setPending({ roles, country, reason: 'expert' });
      return;
    }
    void apply(roles, country);
  };

  const resend = async () => {
    setBusy(true);
    try {
      await inviteStaff({ email: member.email, roles: member.roles, countryCode: member.countryCode,
        locale: i18n.language === 'ru' ? 'ru' : 'en' });
      notifications.show({ color: 'teal', message: t('admin.staff.reinvited', { email: member.email }) });
      onChanged();
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const blockText = (b: 'self' | 'last' | null) => (b === 'self' ? t('admin.staff.selfAdmin') : b === 'last' ? t('admin.staff.lastAdmin') : null);

  return (
    <Drawer opened onClose={onClose} position="right" title={member.name ?? member.email}>
      <Stack>
        <Text size="sm" c="dimmed">{member.email}</Text>
        <Checkbox.Group label={t('admin.staff.roles')} value={roles} onChange={(v) => setRoleList(v as StaffRole[])}>
          <Stack gap={6} mt={6}>
            {ALL_ROLES.map((r) => <Checkbox key={r} value={r} label={t(`role.${r}`)} />)}
          </Stack>
        </Checkbox.Group>
        {officer ? <Select label={t('admin.staff.inviteCountry')} data={countries} value={country} onChange={setCountry} searchable /> : null}
        {blockText(block ?? removeAllBlock) ? <Alert variant="light">{blockText(block ?? removeAllBlock)}</Alert> : null}
        <Group>
          <Button onClick={save} loading={busy} disabled={!!block || roles.length === 0 || (officer && !country)}>
            {t('admin.staff.saveRoles')}
          </Button>
          {!member.lastSignInAt ? <Button variant="light" onClick={() => void resend()} loading={busy}>{t('admin.staff.resend')}</Button> : null}
        </Group>
        <Button variant="subtle" color="gbrRed" w="fit-content" disabled={!!removeAllBlock}
          onClick={() => setPending({ roles: [], country: null, reason: 'removeAll' })}>
          {t('admin.staff.removeAll')}
        </Button>
      </Stack>

      <Modal opened={pending !== null} onClose={() => setPending(null)} centered
        title={pending?.reason === 'removeAll' ? t('admin.staff.removeAllTitle') : t('admin.staff.saveRoles')}>
        <Text mb="md">
          {pending?.reason === 'removeAll'
            ? t('admin.staff.removeAllBody', { email: member.email })
            : t('admin.staff.expertOpenCases', { count: member.openCases })}
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setPending(null)}>{t('app.cancel')}</Button>
          <Button color="gbrRed" onClick={() => pending && void apply(pending.roles, pending.country)}>
            {pending?.reason === 'removeAll' ? t('admin.staff.removeAll') : t('admin.staff.confirmRoles')}
          </Button>
        </Group>
      </Modal>
    </Drawer>
  );
}
```

`web/src/pages/admin/StaffPage.tsx`:

```tsx
import { Badge, Button, Group, Select, Stack, Table, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InviteModal } from '../../components/admin/InviteModal';
import { StaffDrawer } from '../../components/admin/StaffDrawer';
import { ErrorState, Loading } from '../../components/LoadState';
import { adminCount, ALL_ROLES, filterStaff, loadStaff, type StaffRole } from '../../lib/admin/staff';
import { formatDate } from '../../lib/i18n';
import { loadCountries } from '../../lib/queue';
import { useStaffUser } from '../../lib/staffContext';
import { useLoad } from '../../lib/useLoad';

export function StaffPage() {
  const { t, i18n } = useTranslation();
  const me = useStaffUser();
  const staff = useLoad(loadStaff, []);
  const countries = useLoad(loadCountries, [i18n.language]);
  const [q, setQ] = useState('');
  const [role, setRole] = useState<StaffRole | null>(null);
  const [inviting, setInviting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  if (staff.error && !staff.data) return <ErrorState error={staff.error} onRetry={staff.reload} />;
  if (!staff.data) return <Loading />;
  const rows = filterStaff(staff.data, { q, role });
  const open = staff.data.find((s) => s.userId === openId) ?? null;

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('admin.staff.title')}</Title>
        <Button onClick={() => setInviting(true)}>{t('admin.staff.invite')}</Button>
      </Group>
      <Group>
        <TextInput label={t('admin.staff.search')} value={q} onChange={(e) => setQ(e.currentTarget.value)} w={300} />
        <Select label={t('admin.staff.roleFilter')} placeholder={t('admin.staff.allRoles')} clearable value={role}
          onChange={(v) => setRole(v as StaffRole | null)} data={ALL_ROLES.map((r) => ({ value: r, label: t(`role.${r}`) }))} />
      </Group>
      {rows.length === 0 ? <Text c="dimmed">{t('admin.staff.empty')}</Text> : (
        <Table.ScrollContainer minWidth={860}>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('admin.staff.person')}</Table.Th>
                <Table.Th>{t('admin.staff.roles')}</Table.Th>
                <Table.Th>{t('admin.staff.country')}</Table.Th>
                <Table.Th>{t('admin.staff.mfa')}</Table.Th>
                <Table.Th>{t('admin.staff.lastSignIn')}</Table.Th>
                <Table.Th>{t('admin.staff.openCases')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((s) => (
                <Table.Tr key={s.userId}>
                  <Table.Td>
                    <UnstyledButton onClick={() => setOpenId(s.userId)}>
                      <Text fw={600}>{s.name ?? t('admin.staff.unnamed')}</Text>
                      <Text size="sm" c="dimmed">{s.email}</Text>
                    </UnstyledButton>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4}>{s.roles.map((r) => <Badge key={r} variant="light">{t(`role.${r}`)}</Badge>)}</Group>
                  </Table.Td>
                  <Table.Td>{s.countryCode ?? t('app.none')}</Table.Td>
                  <Table.Td>
                    <Badge variant="light" color={s.mfaEnabled ? 'teal' : 'gray'}>
                      {t(s.mfaEnabled ? 'admin.staff.mfaOn' : 'admin.staff.mfaOff')}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{s.lastSignInAt ? formatDate(s.lastSignInAt) : t('admin.staff.notSignedIn')}</Table.Td>
                  <Table.Td>{s.openCases}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <InviteModal opened={inviting} onClose={() => setInviting(false)} onDone={staff.reload} countries={countries.data ?? []} />
      <StaffDrawer member={open} selfId={me.userId} admins={adminCount(staff.data)} countries={countries.data ?? []}
        onClose={() => setOpenId(null)} onChanged={staff.reload} />
    </Stack>
  );
}
```

- [ ] **Step 6: Run the tests**

Run: `npm run web:test && npm --prefix web run typecheck`
Expected: PASS. In the "remove own admin" test the drawer shows `selfAdmin` from `removeAllBlock` while the role checkboxes are untouched — that is the intended explanation.

- [ ] **Step 7: Commit**

```bash
git add web/src
git commit -m "feat(web): staff directory with invitations, role changes and safety checks

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 11: Countries and settings

**Files:**
- Create: `web/src/lib/admin/settings.ts`
- Modify: `web/src/pages/admin/SettingsPage.tsx`, locales
- Test: `web/src/pages/admin/__tests__/SettingsPage.test.tsx`

**Interfaces:**
- Consumes: country policies (Task 1); `admin_settings`, `settings_update` (Task 2); `LangTabs`, `TextByLang` (Task 8); `formatProblem`, `previewFormat`, `missingLangs`, `cleanText`, `toText` (Task 5).
- Produces (`web/src/lib/admin/settings.ts`):

```ts
export interface Country { code: string; name: I18nText }
export type SettingKey = 'support_email' | 'record_id_format' | 'certificate_number_format';
export interface AdminSettings { supportEmail: string; recordIdFormat: string; certificateNumberFormat: string; formatsLocked: boolean }
export function loadAdminCountries(): Promise<Country[]>;
export function addCountry(code: string, name: I18nText): Promise<void>;
export function renameCountry(code: string, name: I18nText): Promise<void>;
export function loadSettings(): Promise<AdminSettings>;
export function updateSetting(key: SettingKey, value: string): Promise<void>;
```

- [ ] **Step 1: Write the failing test**

`web/src/pages/admin/__tests__/SettingsPage.test.tsx`:

```tsx
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  addCountry, loadAdminCountries, loadSettings, renameCountry, updateSetting,
} from '../../../lib/admin/settings';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { SettingsPage } from '../SettingsPage';

vi.mock('../../../lib/admin/settings', () => ({
  loadAdminCountries: vi.fn(), addCountry: vi.fn(), renameCountry: vi.fn(), loadSettings: vi.fn(), updateSetting: vi.fn(),
}));

const settings = (formatsLocked = false) => ({
  supportEmail: 'support@example.org', recordIdFormat: 'GBR-WR-{YYYY}-{CC}-{SEQ6}',
  certificateNumberFormat: 'GBR-C-{YYYY}-{SEQ7}', formatsLocked,
});

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadAdminCountries).mockResolvedValue([{ code: 'KZ', name: { en: 'Kazakhstan', ru: 'Казахстан' } }]);
  vi.mocked(loadSettings).mockResolvedValue(settings());
  vi.mocked(addCountry).mockResolvedValue();
  vi.mocked(renameCountry).mockResolvedValue();
  vi.mocked(updateSetting).mockResolvedValue();
});

const render = () => renderRoutes([{ path: '/admin/settings', element: <SettingsPage /> }], '/admin/settings');

test('a new country needs a two-letter code and EN + RU names', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: i18n.t('admin.settings.addCountry') }));
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByLabelText(new RegExp(`^${i18n.t('admin.settings.code')}`)), 'fr');
  await user.type(within(dialog).getByLabelText(new RegExp(`^${i18n.t('admin.settings.countryName')} · EN`)), 'France');
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.settings.save') }));
  expect(await within(dialog).findByText(i18n.t('admin.problems.translation'))).toBeInTheDocument();
  await user.click(within(dialog).getByRole('tab', { name: /RU/ }));
  await user.type(within(dialog).getByLabelText(new RegExp(`^${i18n.t('admin.settings.countryName')} · RU`)), 'Франция');
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.settings.save') }));
  await waitFor(() => expect(addCountry).toHaveBeenCalledWith('FR', { en: 'France', ru: 'Франция' }));
  await waitFor(() => expect(loadAdminCountries).toHaveBeenCalledTimes(2));
});

test('an existing country is renamed; its code is read-only', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: `${i18n.t('admin.settings.edit')} KZ` }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByLabelText(new RegExp(`^${i18n.t('admin.settings.code')}`))).toHaveAttribute('readonly');
  const name = within(dialog).getByLabelText(new RegExp(`^${i18n.t('admin.settings.countryName')} · EN`));
  await user.clear(name);
  await user.type(name, 'Republic of Kazakhstan');
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.settings.save') }));
  await waitFor(() => expect(renameCountry).toHaveBeenCalledWith('KZ', { en: 'Republic of Kazakhstan', ru: 'Казахстан' }));
});

test('formats show a live example, refuse a missing placeholder and only changed settings are saved', async () => {
  const user = userEvent.setup();
  render();
  const record = await screen.findByDisplayValue('GBR-WR-{YYYY}-{CC}-{SEQ6}');
  expect(screen.getByText(i18n.t('admin.settings.example', { value: `GBR-WR-${new Date().getFullYear()}-KZ-000001` }))).toBeInTheDocument();
  await user.clear(record);
  await user.type(record, 'GBR-{{YYYY}-{{SEQ6}');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.settings.saveGeneral') }));
  expect(await screen.findByText(i18n.t('admin.problems.missing_country'))).toBeInTheDocument();
  expect(updateSetting).not.toHaveBeenCalled();

  await user.clear(record);
  await user.type(record, 'GBR-{{CC}-{{YYYY}-{{SEQ5}');
  const email = screen.getByDisplayValue('support@example.org');
  await user.clear(email);
  await user.type(email, 'help@gbr.example');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.settings.saveGeneral') }));
  await waitFor(() => expect(updateSetting).toHaveBeenCalledTimes(2));
  expect(updateSetting).toHaveBeenCalledWith('support_email', 'help@gbr.example');
  expect(updateSetting).toHaveBeenCalledWith('record_id_format', 'GBR-{CC}-{YYYY}-{SEQ5}');
});

test('locked formats are read-only with the reason', async () => {
  vi.mocked(loadSettings).mockResolvedValue(settings(true));
  render();
  expect(await screen.findByText(i18n.t('admin.settings.locked'))).toBeInTheDocument();
  expect(screen.getByDisplayValue('GBR-WR-{YYYY}-{CC}-{SEQ6}')).toHaveAttribute('readonly');
});
```

`user.type` treats `{` as a key descriptor; `{{` types one literal `{`.

- [ ] **Step 2: Run it to verify it fails**

Run: `npm run web:test -- SettingsPage`
Expected: FAIL.

- [ ] **Step 3: Locale keys**

`en.json` → `"admin"`:

```json
    "settings": {
      "title": "Countries & settings",
      "countries": "Countries",
      "code": "ISO code",
      "codeHelp": "Two Latin letters. Can't be changed later.",
      "countryName": "Name",
      "addCountry": "Add country",
      "edit": "Edit",
      "save": "Save",
      "general": "General",
      "supportEmail": "Support e-mail",
      "recordFormat": "Record ID format",
      "certificateFormat": "Certificate number format",
      "formatHelp": "Placeholders: {YYYY} year, {CC} country code (Record ID only), {SEQn} number with n digits.",
      "example": "Example: {{value}}",
      "locked": "Number formats can't change after the first record is issued.",
      "saveGeneral": "Save settings"
    },
```

and in `"problems"`:

```json
      "code": "Two Latin letters, e.g. FR.",
      "missing_year": "Add {YYYY}.",
      "missing_country": "Add {CC}.",
      "missing_seq": "Add {SEQn}, e.g. {SEQ6}."
```

`ru.json` → `"admin"`:

```json
    "settings": {
      "title": "Страны и настройки",
      "countries": "Страны",
      "code": "Код ISO",
      "codeHelp": "Две латинские буквы. Потом изменить нельзя.",
      "countryName": "Название",
      "addCountry": "Добавить страну",
      "edit": "Изменить",
      "save": "Сохранить",
      "general": "Общие",
      "supportEmail": "E-mail поддержки",
      "recordFormat": "Формат Record ID",
      "certificateFormat": "Формат номера сертификата",
      "formatHelp": "Подстановки: {YYYY} год, {CC} код страны (только в Record ID), {SEQn} номер из n цифр.",
      "example": "Пример: {{value}}",
      "locked": "Форматы номеров нельзя менять после выдачи первого рекорда.",
      "saveGeneral": "Сохранить настройки"
    },
```

```json
      "code": "Две латинские буквы, например FR.",
      "missing_year": "Добавьте {YYYY}.",
      "missing_country": "Добавьте {CC}.",
      "missing_seq": "Добавьте {SEQn}, например {SEQ6}."
```

`errors` (en / ru):

```json
    "FORMAT_LOCKED": "Number formats can't change after the first record is issued.",
    "BAD_FORMAT": "The value has the wrong format.",
    "SETTING_UNKNOWN": "This setting can't be changed here."
```

```json
    "FORMAT_LOCKED": "Форматы номеров нельзя менять после выдачи первого рекорда.",
    "BAD_FORMAT": "Значение в неверном формате.",
    "SETTING_UNKNOWN": "Эту настройку здесь изменить нельзя."
```

- [ ] **Step 4: Implement the data layer**

`web/src/lib/admin/settings.ts`:

```ts
import { supabase } from '../supabase';
import { cleanText, toText, type I18nText } from './text';

export interface Country { code: string; name: I18nText }
export type SettingKey = 'support_email' | 'record_id_format' | 'certificate_number_format';
export interface AdminSettings { supportEmail: string; recordIdFormat: string; certificateNumberFormat: string; formatsLocked: boolean }

export async function loadAdminCountries(): Promise<Country[]> {
  const { data, error } = await supabase.from('countries').select('code, name').order('code');
  if (error) throw error;
  return (data ?? []).map((c) => ({ code: c.code, name: toText(c.name) }));
}

export async function addCountry(code: string, name: I18nText): Promise<void> {
  const { error } = await supabase.from('countries').insert({ code, name: cleanText(name) });
  if (error) throw error;
}

export async function renameCountry(code: string, name: I18nText): Promise<void> {
  const { data, error } = await supabase.from('countries').update({ name: cleanText(name) }).eq('code', code).select('code');
  if (error) throw error;
  // RLS hides rows it refuses: no error, nothing updated
  if (!data?.length) throw { message: 'FORBIDDEN' };
}

export async function loadSettings(): Promise<AdminSettings> {
  const { data, error } = await supabase.rpc('admin_settings');
  if (error) throw error;
  const s = (data ?? {}) as Record<string, unknown>;
  return {
    supportEmail: typeof s.support_email === 'string' ? s.support_email : '',
    recordIdFormat: typeof s.record_id_format === 'string' ? s.record_id_format : '',
    certificateNumberFormat: typeof s.certificate_number_format === 'string' ? s.certificate_number_format : '',
    formatsLocked: s.formats_locked === true,
  };
}

export async function updateSetting(key: SettingKey, value: string): Promise<void> {
  const { error } = await supabase.rpc('settings_update', { p_key: key, p_value: value.trim() });
  if (error) throw error;
}
```

- [ ] **Step 5: Implement the page**

`web/src/pages/admin/SettingsPage.tsx`:

```tsx
import { Alert, Button, Group, Modal, Paper, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorState, Loading } from '../../components/LoadState';
import { LangTabs, TextByLang } from '../../components/admin/TextFields';
import { formatProblem, previewFormat, type FormatKey } from '../../lib/admin/formats';
import {
  addCountry, loadAdminCountries, loadSettings, renameCountry, updateSetting, type Country, type SettingKey,
} from '../../lib/admin/settings';
import { missingLangs, type ContentLang, type I18nText } from '../../lib/admin/text';
import { errorMessage } from '../../lib/errors';
import { loc } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function SettingsPage() {
  const { t } = useTranslation();
  return (
    <Stack>
      <Title order={2}>{t('admin.settings.title')}</Title>
      <CountriesSection />
      <GeneralSection />
    </Stack>
  );
}

function CountriesSection() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad(loadAdminCountries, []);
  const [editing, setEditing] = useState<{ isNew: boolean; country: Country } | null>(null);
  return (
    <Paper withBorder p="lg" radius="md">
      <Stack>
        <Group justify="space-between">
          <Title order={4}>{t('admin.settings.countries')}</Title>
          <Button variant="light" onClick={() => setEditing({ isNew: true, country: { code: '', name: {} } })}>
            {t('admin.settings.addCountry')}
          </Button>
        </Group>
        {error && !data ? <ErrorState error={error} onRetry={reload} /> : !data ? <Loading /> : (
          <Table>
            <Table.Tbody>
              {data.map((c) => (
                <Table.Tr key={c.code}>
                  <Table.Td w={80}><Text ff="monospace">{c.code}</Text></Table.Td>
                  <Table.Td>{loc(c.name, c.code)}</Table.Td>
                  <Table.Td w={120}>
                    <Button size="xs" variant="subtle" aria-label={`${t('admin.settings.edit')} ${c.code}`}
                      onClick={() => setEditing({ isNew: false, country: c })}>{t('admin.settings.edit')}</Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
      {editing ? (
        <CountryModal isNew={editing.isNew} initial={editing.country} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }} />
      ) : null}
    </Paper>
  );
}

function CountryModal({ isNew, initial, onClose, onSaved }: {
  isNew: boolean; initial: Country; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState(initial.code);
  const [name, setName] = useState<I18nText>(initial.name);
  const [lang, setLang] = useState<ContentLang>('en');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const codeBad = isNew && !/^[A-Z]{2}$/.test(code);
  const missing = missingLangs(name);

  const save = async () => {
    setTried(true);
    if (codeBad || missing.length) return;
    setBusy(true);
    try {
      if (isNew) await addCountry(code, name);
      else await renameCountry(code, name);
      notifications.show({ color: 'teal', message: t('admin.saved') });
      onSaved();
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={onClose} centered title={isNew ? t('admin.settings.addCountry') : `${t('admin.settings.edit')} ${initial.code}`}>
      <Stack>
        <TextInput label={t('admin.settings.code')} description={isNew ? t('admin.settings.codeHelp') : undefined}
          value={code} readOnly={!isNew} maxLength={2}
          onChange={(e) => setCode(e.currentTarget.value.toUpperCase().trim())}
          error={tried && codeBad ? t('admin.problems.code') : undefined} />
        <LangTabs value={lang} onChange={setLang} missing={tried ? missing : []} />
        <TextByLang label={t('admin.settings.countryName')} lang={lang} value={name} onChange={setName} required
          error={tried && missing.length ? t('admin.problems.translation') : null} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
          <Button onClick={() => void save()} loading={busy}>{t('admin.settings.save')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function GeneralSection() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad(loadSettings, []);
  const [form, setForm] = useState({ support_email: '', record_id_format: '', certificate_number_format: '' });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data) setForm({ support_email: data.supportEmail, record_id_format: data.recordIdFormat, certificate_number_format: data.certificateNumberFormat });
  }, [data]);

  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  const locked = data.formatsLocked;
  const emailBad = !EMAIL.test(form.support_email.trim());
  const problem = (k: FormatKey) => (locked ? null : formatProblem(k, form[k]));
  const initial: Record<SettingKey, string> = {
    support_email: data.supportEmail, record_id_format: data.recordIdFormat, certificate_number_format: data.certificateNumberFormat,
  };
  const changed = (Object.keys(form) as SettingKey[])
    .filter((k) => form[k].trim() !== initial[k] && !(locked && k !== 'support_email'));

  const save = async () => {
    setTried(true);
    if (emailBad || problem('record_id_format') || problem('certificate_number_format')) return;
    setBusy(true);
    try {
      for (const k of changed) await updateSetting(k, form[k]);
      notifications.show({ color: 'teal', message: t('admin.saved') });
      reload();
    } catch (e) {
      notifications.show({ color: 'gbrRed', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const formatField = (k: FormatKey, label: string) => {
    const p = problem(k);
    const example = p ? null : previewFormat(form[k], { year: new Date().getFullYear(), cc: 'KZ', seq: 1 });
    return (
      <TextInput label={label} value={form[k]} readOnly={locked} ff="monospace"
        onChange={(e) => setForm((f) => ({ ...f, [k]: e.currentTarget.value }))}
        description={example ? t('admin.settings.example', { value: example }) : t('admin.settings.formatHelp')}
        error={tried && p ? t(`admin.problems.${p}`) : undefined} />
    );
  };

  return (
    <Paper withBorder p="lg" radius="md">
      <Stack>
        <Title order={4}>{t('admin.settings.general')}</Title>
        <TextInput label={t('admin.settings.supportEmail')} type="email" value={form.support_email}
          onChange={(e) => setForm((f) => ({ ...f, support_email: e.currentTarget.value }))}
          error={tried && emailBad ? t('admin.problems.email') : undefined} />
        {locked ? <Alert variant="light">{t('admin.settings.locked')}</Alert> : <Text size="sm" c="dimmed">{t('admin.settings.formatHelp')}</Text>}
        {formatField('record_id_format', t('admin.settings.recordFormat'))}
        {formatField('certificate_number_format', t('admin.settings.certificateFormat'))}
        <Group justify="flex-end">
          <Button onClick={() => void save()} loading={busy} disabled={changed.length === 0}>{t('admin.settings.saveGeneral')}</Button>
        </Group>
      </Stack>
    </Paper>
  );
}
```

`i18next` only interpolates `{{…}}`, so `{YYYY}` in the help texts is printed as is.

- [ ] **Step 6: Run the tests**

Run: `npm run web:test && npm --prefix web run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add web/src
git commit -m "feat(web): countries and settings with number-format preview and lock

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Welcome page for invited staff

**Files:**
- Create: `web/src/lib/welcome.ts`, `web/src/pages/WelcomePage.tsx`
- Modify: `web/src/lib/errors.ts` (`AUTH_CODES`), `web/src/router.tsx`, locales
- Test: `web/src/lib/__tests__/welcome.test.ts`, `web/src/lib/__tests__/errors.test.ts`, `web/src/pages/__tests__/WelcomePage.test.tsx`

**Interfaces:**
- Consumes: invite link format from Task 4 (`/welcome?token_hash=…&type=invite`).
- Produces:
  - `verifyInvite(tokenHash: string): Promise<void>` — calls `supabase.auth.verifyOtp({ token_hash, type: 'invite' })` at most once per token per page load.
  - `completeWelcome(input: { fullName: string; password: string; locale: 'en' | 'ru' }): Promise<void>` — sets the password, then the own profile's `full_name` and `locale`.
  - Route `/welcome` outside `RequireStaff`. After the form, `/queue` → `RequireStaff` → the existing MFA enrolment.
  - `errorCode`: `otp_expired` → `INVITE_EXPIRED`, `weak_password` → `WEAK_PASSWORD`.

- [ ] **Step 1: Write the failing tests**

`web/src/lib/__tests__/welcome.test.ts`:

```ts
import { supabase } from '../supabase';
import { verifyInvite } from '../welcome';

vi.mock('../supabase', () => ({ supabase: { auth: { verifyOtp: vi.fn() } } }));

test('a token is verified once even when asked twice (StrictMode runs effects twice)', async () => {
  vi.mocked(supabase.auth.verifyOtp).mockResolvedValue({ data: {}, error: null } as never);
  await Promise.all([verifyInvite('tok-1'), verifyInvite('tok-1')]);
  expect(supabase.auth.verifyOtp).toHaveBeenCalledTimes(1);
  expect(supabase.auth.verifyOtp).toHaveBeenCalledWith({ token_hash: 'tok-1', type: 'invite' });
});

test('a refused token rejects with the auth error', async () => {
  vi.mocked(supabase.auth.verifyOtp).mockResolvedValue({ data: {}, error: { code: 'otp_expired', message: 'expired' } } as never);
  await expect(verifyInvite('tok-2')).rejects.toMatchObject({ code: 'otp_expired' });
});
```

Append to `web/src/lib/__tests__/errors.test.ts`:

```ts
test('invite and password auth errors get their own codes', () => {
  expect(errorCode({ code: 'otp_expired', message: 'Email link is invalid or has expired' })).toBe('INVITE_EXPIRED');
  expect(errorCode({ code: 'weak_password', message: 'Password should be at least 8 characters' })).toBe('WEAK_PASSWORD');
});
```

(`errorCode` is already imported there; if not, add `import { errorCode } from '../errors';`.)

`web/src/pages/__tests__/WelcomePage.test.tsx`:

```tsx
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../lib/i18n';
import { completeWelcome, verifyInvite } from '../../lib/welcome';
import { renderRoutes } from '../../test/render';
import { WelcomePage } from '../WelcomePage';

vi.mock('../../lib/welcome', () => ({ verifyInvite: vi.fn(), completeWelcome: vi.fn() }));

const render = (route: string) => renderRoutes([
  { path: '/welcome', element: <WelcomePage /> },
  { path: '/queue', element: <div>queue-page</div> },
], route);

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(verifyInvite).mockResolvedValue();
  vi.mocked(completeWelcome).mockResolvedValue();
});

test('after the link is verified the invitee sets name, password and language, then goes on to the portal', async () => {
  const user = userEvent.setup();
  render('/welcome?token_hash=abc&type=invite');
  const name = await screen.findByLabelText(new RegExp(`^${i18n.t('welcome.name')}`));
  expect(verifyInvite).toHaveBeenCalledWith('abc');
  await user.type(name, '  Anna Expert ');
  await user.type(screen.getByLabelText(new RegExp(`^${i18n.t('welcome.password')}`)), 'longpass1');
  await user.type(screen.getByLabelText(new RegExp(`^${i18n.t('welcome.passwordRepeat')}`)), 'longpass2');
  await user.click(screen.getByRole('button', { name: i18n.t('welcome.submit') }));
  expect(await screen.findByText(i18n.t('welcome.passwordMismatch'))).toBeInTheDocument();
  expect(completeWelcome).not.toHaveBeenCalled();

  const repeat = screen.getByLabelText(new RegExp(`^${i18n.t('welcome.passwordRepeat')}`));
  await user.clear(repeat);
  await user.type(repeat, 'longpass1');
  await user.click(screen.getByRole('button', { name: i18n.t('welcome.submit') }));
  await waitFor(() => expect(completeWelcome).toHaveBeenCalledWith({ fullName: 'Anna Expert', password: 'longpass1', locale: 'en' }));
  expect(await screen.findByText('queue-page')).toBeInTheDocument();
});

test('an expired link explains what to do', async () => {
  vi.mocked(verifyInvite).mockRejectedValue({ code: 'otp_expired', message: 'expired' });
  render('/welcome?token_hash=old&type=invite');
  expect(await screen.findByText(i18n.t('errors.INVITE_EXPIRED'))).toBeInTheDocument();
});

test('without a token nothing is verified', async () => {
  render('/welcome');
  expect(await screen.findByText(i18n.t('errors.INVITE_EXPIRED'))).toBeInTheDocument();
  expect(verifyInvite).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npm run web:test -- welcome WelcomePage errors`
Expected: FAIL.

- [ ] **Step 3: Locale keys**

`en.json` top-level:

```json
  "welcome": {
    "title": "Welcome to the GBR Expert Portal",
    "body": "Set your name and a password. Next you will set up two-factor authentication.",
    "verifying": "Checking the invitation link…",
    "name": "Full name",
    "password": "Password",
    "passwordRepeat": "Repeat the password",
    "passwordShort": "At least 8 characters.",
    "passwordMismatch": "The passwords don't match.",
    "nameRequired": "Enter your name.",
    "language": "Language",
    "submit": "Continue",
    "toLogin": "Go to sign-in"
  },
```

`ru.json`:

```json
  "welcome": {
    "title": "Добро пожаловать в GBR Expert Portal",
    "body": "Укажите имя и задайте пароль. Затем вы настроите двухфакторную защиту.",
    "verifying": "Проверяем ссылку-приглашение…",
    "name": "Полное имя",
    "password": "Пароль",
    "passwordRepeat": "Повторите пароль",
    "passwordShort": "Не меньше 8 символов.",
    "passwordMismatch": "Пароли не совпадают.",
    "nameRequired": "Введите имя.",
    "language": "Язык",
    "submit": "Продолжить",
    "toLogin": "Перейти ко входу"
  },
```

`errors` (en / ru):

```json
    "INVITE_EXPIRED": "The invitation link has expired or was already used. Ask the administrator to send the invitation again.",
    "WEAK_PASSWORD": "The password is too weak. Use a longer one."
```

```json
    "INVITE_EXPIRED": "Ссылка-приглашение устарела или уже использована. Попросите администратора отправить приглашение ещё раз.",
    "WEAK_PASSWORD": "Пароль слишком простой. Используйте более длинный."
```

- [ ] **Step 4: Implement**

In `web/src/lib/errors.ts`, add to `AUTH_CODES`:

```ts
  // invitation links (staff-invite) are single-use and live 24 hours
  otp_expired: 'INVITE_EXPIRED',
  weak_password: 'WEAK_PASSWORD',
```

`web/src/lib/welcome.ts`:

```ts
import { supabase } from './supabase';

const verifications = new Map<string, Promise<void>>();

/** The invite token is single-use: verify it once per page load even if React runs the effect twice. */
export function verifyInvite(tokenHash: string): Promise<void> {
  let p = verifications.get(tokenHash);
  if (!p) {
    p = supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'invite' }).then(({ error }) => {
      if (error) throw error;
    });
    verifications.set(tokenHash, p);
  }
  return p;
}

export async function completeWelcome(input: { fullName: string; password: string; locale: 'en' | 'ru' }): Promise<void> {
  const { data, error } = await supabase.auth.updateUser({ password: input.password });
  if (error) throw error;
  const { error: profileError } = await supabase.from('profiles')
    .update({ full_name: input.fullName.trim(), locale: input.locale }).eq('id', data.user.id);
  if (profileError) throw profileError;
}
```

`web/src/pages/WelcomePage.tsx`:

```tsx
import { Alert, Anchor, Button, Center, Paper, PasswordInput, SegmentedControl, Stack, Text, TextInput, Title } from '@mantine/core';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Brand } from '../components/HeaderControls';
import { Loading } from '../components/LoadState';
import { errorMessage } from '../lib/errors';
import { setLanguage, type Lang } from '../lib/i18n';
import { completeWelcome, verifyInvite } from '../lib/welcome';

export function WelcomePage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('type') === 'invite' ? params.get('token_hash') : null;
  const [state, setState] = useState<'verifying' | 'form' | 'failed'>(token ? 'verifying' : 'failed');
  const [failure, setFailure] = useState<unknown>(token ? null : { message: 'INVITE_EXPIRED' });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [locale, setLocale] = useState<Lang>(i18n.language === 'ru' ? 'ru' : 'en');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    verifyInvite(token).then(
      () => { if (active) setState('form'); },
      (e: unknown) => { if (active) { setFailure(e); setState('failed'); } },
    );
    return () => { active = false; };
  }, [token]);

  const problems = {
    name: !name.trim(),
    password: password.length < 8,
    repeat: repeat !== password,
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problems.name || problems.password || problems.repeat) return;
    setBusy(true);
    setError(null);
    try {
      await completeWelcome({ fullName: name.trim(), password, locale });
      setLanguage(locale);
      navigate('/queue', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Center mih="100vh" p="md">
      <Paper withBorder p="xl" radius="lg" w={440}>
        <Stack>
          <Brand />
          <Title order={3}>{t('welcome.title')}</Title>
          {state === 'verifying' ? (
            <>
              <Text c="dimmed">{t('welcome.verifying')}</Text>
              <Loading />
            </>
          ) : state === 'failed' ? (
            <>
              <Alert color="gbrRed" variant="light">{errorMessage(failure)}</Alert>
              <Anchor component={Link} to="/login">{t('welcome.toLogin')}</Anchor>
            </>
          ) : (
            <form onSubmit={submit}>
              <Stack>
                <Text size="sm" c="dimmed">{t('welcome.body')}</Text>
                <TextInput label={t('welcome.name')} autoComplete="name" value={name} onChange={(e) => setName(e.currentTarget.value)}
                  error={tried && problems.name ? t('welcome.nameRequired') : undefined} />
                <PasswordInput label={t('welcome.password')} autoComplete="new-password" value={password}
                  onChange={(e) => setPassword(e.currentTarget.value)}
                  error={tried && problems.password ? t('welcome.passwordShort') : undefined} />
                <PasswordInput label={t('welcome.passwordRepeat')} autoComplete="new-password" value={repeat}
                  onChange={(e) => setRepeat(e.currentTarget.value)}
                  error={tried && !problems.password && problems.repeat ? t('welcome.passwordMismatch') : undefined} />
                <Stack gap={4}>
                  <Text size="sm" fw={500}>{t('welcome.language')}</Text>
                  <SegmentedControl value={locale} onChange={(v) => setLocale(v as Lang)}
                    data={[{ value: 'ru', label: 'Русский' }, { value: 'en', label: 'English' }]} />
                </Stack>
                {error ? <Alert color="gbrRed" variant="light">{errorMessage(error)}</Alert> : null}
                <Button type="submit" loading={busy}>{t('welcome.submit')}</Button>
              </Stack>
            </form>
          )}
        </Stack>
      </Paper>
    </Center>
  );
}
```

In `web/src/router.tsx`, add next to `/login`:

```tsx
  { path: '/welcome', element: <WelcomePage /> },
```

with `import { WelcomePage } from './pages/WelcomePage';`.

- [ ] **Step 5: Run the tests**

Run: `npm run web:test && npm --prefix web run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add web/src
git commit -m "feat(web): welcome page for invited staff — one-time link, password, name, language

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: Demo data, documentation, full verification and the end-to-end check

**Files:**
- Modify: `scripts/demo-staff.ts`, `web/README.md`
- Create: `docs/superpowers/notes/2026-10-13-control-center-config-handoff.md`

**Interfaces:**
- Consumes: everything above.
- Produces: demo rows (switched-off category `demo-retired`, draft rules `1.1`), docs, a recorded E2E result.

- [ ] **Step 1: Demo data**

In `scripts/demo-staff.ts`, after the demo cases are created and before the final summary output, add:

```ts
// Control Center demo: a switched-off category and a draft rules version to publish
const RETIRED = "20000000-0000-0000-0000-0000000000f1";
{
  const { error } = await svc.from("record_categories").upsert({
    id: RETIRED, slug: "demo-retired",
    name: { en: "Retired demo category", ru: "Выключенная демо-категория" },
    description: { en: "Switched off: not offered to applicants.", ru: "Выключена: заявителям не показывается." },
    fee_individual: 10000, fee_organization: 30000, currency: "USD", min_witnesses: 0, active: false,
  }, { onConflict: "id" });
  if (error) throw error;
}
{
  const { data, error } = await svc.from("rule_versions").select("id").eq("version", "1.1").maybeSingle();
  if (error) throw error;
  if (!data) {
    const ins = await svc.from("rule_versions").insert({
      version: "1.1",
      body: { en: "GBR Rules v1.1 — demo draft. Publish it from the Control Center.", ru: "Правила GBR v1.1 — демо-черновик. Опубликуйте его в Control Center." },
    });
    if (ins.error) throw ins.error;
  }
}
```

Run: `npm run db:reset && npm run demo:staff`
Expected: completes; running it a second time also completes (idempotent).

- [ ] **Step 2: README**

In `web/README.md`:

1. In "Run locally", change the `fn:serve` comment to `# in another terminal: decide, certificate-url, staff-invite` and add after `npm run web:dev`:

```
Set PORTAL_URL=http://localhost:5173 in supabase/functions/.env first: staff-invite builds the /welcome link from it.
```

2. Add a section after "Who sees what":

```markdown
## Control Center (super admin)

`Cases | Control Center` in the header. Everything is audited (`audit_log`).

| Section | What it does |
|---|---|
| Categories | Name and description per language (EN and RU required), fees for individuals and organizations, currency, minimum witnesses, on/off, evidence matrix. Never deleted. Matrix changes apply to drafts and new applications only. |
| Rules | Versions are drafts until published; a published version is immutable. Publishing makes every draft that accepted an older version accept again. |
| Staff | Invite by e-mail with roles (new accounts get a one-time `/welcome` link valid 24 h; existing accounts get the roles and a sign-in link). Change or remove roles; your own super admin role and the last super admin are protected. |
| Countries & settings | Add or rename countries (codes are fixed). Support e-mail. Record ID and certificate number formats — locked after the first record. |

Invited people set a name and password on `/welcome`, then enrol TOTP as usual. Country officers and finance staff can be invited, but the portal has no screens for them yet (2b-2): they see "No access".
```

3. In "Production", replace the Redirect URLs line with:

```
- Supabase Auth → URL configuration: add the portal origin to Redirect URLs. Auth → e-mail OTP expiry 86400 s (24 h): invitation links live that long.
- Edge Function secret `PORTAL_URL=<portal origin>`: assignment and committee e-mails link to `/case/<id>`, invitations to `/welcome`.
```

- [ ] **Step 3: Full automated verification**

Run each and read the output:

```bash
npm run db:reset && npm run db:test
```
Expected: all pgTAP files pass (`20_`, `21_`, `22_` included).

```bash
npm run db:lint
```
Expected: no warnings.

```bash
npm run fn:check && npm run fn:test
```
Expected: no type errors; all tests pass.

```bash
npm run web:test && npm --prefix web run typecheck && npm --prefix web run build
```
Expected: all pass; `web/dist` builds.

```bash
cd mobile && npx jest && npx tsc --noEmit
```
Expected: pass — mobile reads categories and requirements through the policies changed in Task 1.

`fn:test` leaves rows in the local database: run `npm run db:reset && npm run demo:staff` before the manual check.

- [ ] **Step 4: Manual end-to-end check (as Task 15 in 2a)**

With `supabase start`, `npm run fn:serve` (with `PORTAL_URL=http://localhost:5173`), `npm run web:dev`, `npm run demo:start`:

1. Sign in as `admin@demo.gbr.test` (TOTP: `npm run demo:totp -- admin@demo.gbr.test`). Switch to Control Center.
2. Staff → Invite `new.expert@demo.gbr.test` as Expert, e-mail language RU. The `fn:serve` log prints the mail (`[mail:dev]`); open the `/welcome` link in a private window; set name and password; enrol TOTP; the queue opens with the expert's tabs. Back as admin: the row shows MFA on and a last sign-in.
3. Open the same link again: "The invitation link has expired or was already used".
4. Categories → New category with EN+RU name, fees `150,50` / `500`, 1 witness, matrix: Video ×1 required, Photo ×2 required. Save; the list shows `150.50 / 500 USD`.
5. Mobile (applicant): start a draft in the new category — the evidence step lists the two requirements.
6. Control Center: add Document ×1 required to the matrix. Mobile: the draft's pre-check now asks for a document.
7. Rules → open draft `1.1` → Publish: the confirmation counts the drafts that accepted rules. Mobile: the draft must accept the rules again before submitting.
8. Switch the new category off (confirmation shows 1 draft). Mobile: the draft still shows the category name; the wizard no longer offers the category.
9. Open the category in two browser tabs, save in one, then save in the other: "Someone else changed this…", the form reloads.
10. Staff → open your own row: "Remove all roles" is disabled with the reason.
11. Settings: change the support e-mail; the number formats are locked when a demo record exists (otherwise edit and see the example).
12. Repeat 4 and 10 in RU and in the dark theme.

Record the result (date, what passed, what was fixed) in the handoff note.

- [ ] **Step 5: Handoff note**

Create `docs/superpowers/notes/2026-10-13-control-center-config-handoff.md`:

```markdown
# Control Center 2b-1 (configuration) — handoff notes for 2b-2

Built: Control Center section in `web/` (super admin only): categories with fees and the evidence matrix, rule versions (draft → publish, immutable after), staff (directory, invite by e-mail, guarded role changes), countries and settings. Migrations `20261013000100_cc_categories.sql`, `…0200_cc_rules_settings.sql`, `…0300_cc_staff.sql`; Edge Function `staff-invite`; `/welcome` page. Spec: `docs/superpowers/specs/2026-10-13-gbr-control-center-config-design.md`.

## Decisions worth knowing

- `staff_roles` is no longer writable by clients: use `staff_set_roles` (UI) or `staff_apply_roles` (service role). Both refuse self-demotion and removing the last super admin.
- Published `rule_versions` rows are protected by a trigger — Studio cannot edit them either.
- Invite links are `PORTAL_URL/welcome?token_hash=…&type=invite`, verified with `verifyOtp`; Auth OTP expiry is 24 h.
- `admin_settings()` / `settings_update()` own the settings table; only `support_email` and the two number formats are editable.

## Known gaps (for 2b-2 and later)

- Country officers and finance staff can be invited but have no screens ("No access" in the portal).
- No Audit Log viewer; changes are visible only in `audit_log`.
- Extra services and surcharges (TZ §18), dashboard, payments and refunds, records and certificate reissue, reports and exports.
- Rules are plain text; no rich formatting.
- Languages list is fixed (EN, RU, KK, TR) in the UI.
- Carried over: MFA recovery codes, Realtime notifications, mobile staff mode on `staff_queue`, Playwright E2E.

## End-to-end check

<date and result of Task 13 Step 4>
```

- [ ] **Step 6: Commit**

```bash
git add scripts/demo-staff.ts web/README.md docs/superpowers/notes/2026-10-13-control-center-config-handoff.md
git commit -m "docs: Control Center demo data, README section, handoff and E2E result

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 7: Settings copies (CLAUDE.md)**

`web/README.md` and `supabase/functions/.env.example` changed. Offer to update the copies in `~/Desktop/VSC Settings/GBR/` (templates only, no secret values) and the GBR entry in `~/Desktop/VSC Settings/PROJECTS.md` (status: 2b-1 Control Center done, 2b-2 next).
