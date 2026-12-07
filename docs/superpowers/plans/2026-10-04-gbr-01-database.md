# GBR Plan 1 — Database (Schema, RLS, Workflow Functions) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local Supabase project whose Postgres schema, Row Level Security, storage buckets and workflow functions implement the GBR data model from the spec, fully covered by pgTAP tests.

**Architecture:** Everything lives in SQL migrations under `supabase/migrations/`. Clients (the mobile app, later the web portal) talk to Postgres through Supabase's auto-generated REST API, so **RLS policies and column-level grants are the security boundary**. State changes that need rules (status transitions, ID allocation, expert actions) are `SECURITY DEFINER` functions that check the caller's role and write the audit log. Every task is verified by pgTAP tests in `supabase/tests/database/`.

**Tech Stack:** Supabase CLI (local stack in Docker), Postgres 17, pgTAP, pgcrypto.

**Spec:** `docs/superpowers/specs/2026-10-04-gbr-mobile-design.md` (sections 4, 5, 12)

**Series:** Plan 1 Database (this) → Plan 2 Edge Functions → Plan 3 Mobile app → Plan 4 Store release. Later plans are written after this one lands, against the real interfaces it produces.

## Global Constraints

- Statuses (enum `application_status`, lowercase): `draft`, `submitted`, `pre_check`, `under_review`, `additional_evidence`, `committee_review`, `approved`, `rejected`, `appeal`, `certified`.
- Staff roles (enum `staff_role`): `expert`, `committee`, `country_officer`, `finance`, `super_admin`. A staff role only counts when the JWT has `aal = 'aal2'` (MFA).
- Clients never write `applications.status` directly; only `public.transition_application(...)`.
- `audit_log`, `evidence_versions`, `witness_statements`, `record_history` are insert-only: UPDATE/DELETE/TRUNCATE raise an exception for every role.
- At most one payment per application with status `pending` or `paid`.
- Default Record ID format `GBR-WR-{YYYY}-{CC}-{SEQ6}` (e.g. `GBR-WR-2027-KZ-000184`), stored in `settings.record_id_format`; certificate format `GBR-C-{YYYY}-{SEQ7}`.
- Money is stored as integer minor units (cents) plus ISO 4217 currency.
- Translatable text is `jsonb` keyed by locale code (`{"en": "...", "ru": "..."}`).
- Locales: `en`, `ru`, `kk`, `tr` seeded in `languages`; new languages are rows, not code.
- Anonymous users can read only: `languages`, `countries`, active `record_categories`, their `category_requirements`, published `rule_versions`, and the `public_records` view.
- "System" actions are performed with the `service_role` JWT (checked via `auth.role() = 'service_role'`), used only by Edge Functions.

## File Structure

```
supabase/
  config.toml                                   # supabase init + storage file size limit
  seed.sql                                      # languages, countries, placeholder categories, rules v1, settings
  migrations/
    20261004000100_reference.sql                # languages, countries, categories, requirements, rules, settings, set_updated_at()
    20261004000200_identity.sql                 # profiles, organizations, staff_roles, has_role(), new-user trigger
    20261004000300_audit.sql                    # audit_log, forbid_mutation(), audit_row(), log_action()
    20261004000400_applications.sql             # applications, access helpers, RLS, column grants
    20261004000500_transitions.sql              # status_transitions, transition_application(), assign_expert()
    20261004000600_evidence.sql                 # evidence_files/versions/comments, storage buckets + policies
    20261004000700_witnesses.sql                # witnesses, witness_statements
    20261004000800_payments.sql                 # payments, stripe_events
    20261004000900_records.sql                  # records, record_history, certificates, ID allocators, public_records view
    20261004001000_review.sql                   # expert_reviews, evidence_requests, committee_reviews, messages, notifications, appeals + functions
  tests/database/
    01_reference.test.sql
    02_identity.test.sql
    03_audit.test.sql
    04_applications.test.sql
    05_transitions.test.sql
    06_evidence.test.sql
    07_witnesses.test.sql
    08_payments.test.sql
    09_records.test.sql
    10_review.test.sql
```

### Test conventions (used by every test file)

Each test file runs in its own transaction and is rolled back. Users are created directly in `auth.users`. Impersonation sets the JWT claims and switches to the `authenticated` (or `anon`) role:

```sql
-- as superuser, inside the test transaction:
create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;
-- usage:
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
-- ... assertions ...
reset role;
```

Service-role impersonation: `select set_config('request.jwt.claims', '{"role":"service_role"}', true); set local role service_role;`

Fixed test UUIDs (reuse everywhere):
- `...0a` applicant A, `...0b` applicant B, `...0e` expert E, `...0f` second expert F, `...0c` committee C, `...0d` super admin D, `...01` country officer O (KZ), `...02` finance N.
  (Full form: `00000000-0000-0000-0000-0000000000XX`.)

---

### Task 0: Tooling and Supabase project skeleton

**Files:**
- Create: `supabase/config.toml` (generated), `.gitignore`, `README.md`

**Interfaces:**
- Produces: a running local stack (`supabase start`) and the commands `supabase db reset` / `supabase test db` used by every later task.

- [ ] **Step 1: Install tooling (user approval needed; macOS arm64, Homebrew present)**

```bash
brew install --cask orbstack
```

Then open OrbStack once so the Docker engine starts. Then:

```bash
brew install supabase/tap/supabase deno
```

Verify:

```bash
docker info --format '{{.ServerVersion}}' && supabase --version && deno --version
```

Expected: three version strings, no errors.

- [ ] **Step 2: Initialise the project**

```bash
cd ~/Desktop/GBR && supabase init
```

Expected: `supabase/config.toml` created. Answer "N" to VS Code Deno settings prompts.

- [ ] **Step 3: Raise the storage upload limit for evidence videos**

In `supabase/config.toml`, under `[storage]`, set:

```toml
file_size_limit = "5GiB"
```

- [ ] **Step 4: Add `.gitignore` and `README.md`**

`.gitignore`:

```gitignore
.DS_Store
node_modules/
.env
.env.local
supabase/.branches
supabase/.temp
supabase/functions/.env
```

`README.md`:

````markdown
# GBR — Digital Record Registration Platform

Backend (Supabase) and mobile app (Expo) for GBR — The World Book of Records for Asia and Africa.

- Spec: `docs/superpowers/specs/2026-10-04-gbr-mobile-design.md`
- Plans: `docs/superpowers/plans/`

## Local backend

Requires OrbStack (or Docker Desktop) running.

```bash
supabase start      # boots local Postgres, Auth, Storage, Studio
supabase db reset   # applies migrations + seed.sql
supabase test db    # runs pgTAP tests in supabase/tests/database
```

Studio: http://127.0.0.1:54323
````

- [ ] **Step 5: Start the stack and run the (empty) test suite**

```bash
supabase start && supabase test db
```

Expected: stack starts; `supabase test db` reports no test files (or "Files=0"). That's the baseline.

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "chore: initialise Supabase project"
```

---

### Task 1: Reference data — languages, countries, categories, requirements, rules, settings

**Files:**
- Create: `supabase/migrations/20261004000100_reference.sql`
- Create: `supabase/seed.sql`
- Test: `supabase/tests/database/01_reference.test.sql`

**Interfaces:**
- Produces: tables `languages(code)`, `countries(code char(2))`, `record_categories(id, slug, name, description, fee_individual, fee_organization, currency, min_witnesses, active)`, `category_requirements(id, category_id, evidence_type, min_count, required, description)`, `rule_versions(id, version, body, published_at)`, `settings(key, value)`; enum `evidence_type`; trigger function `public.set_updated_at()`.

- [ ] **Step 1: Write the failing test**

`supabase/tests/database/01_reference.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

select has_table('public', 'languages', 'languages table exists');
select has_table('public', 'countries', 'countries table exists');
select has_table('public', 'record_categories', 'record_categories table exists');
select has_table('public', 'category_requirements', 'category_requirements table exists');
select has_table('public', 'rule_versions', 'rule_versions table exists');
select has_table('public', 'settings', 'settings table exists');

-- seed fixtures local to this test
insert into public.record_categories (id, slug, name, fee_individual, fee_organization, active)
values ('10000000-0000-0000-0000-000000000001', 't-active', '{"en":"Active"}', 1000, 2000, true),
       ('10000000-0000-0000-0000-000000000002', 't-hidden', '{"en":"Hidden"}', 1000, 2000, false);
insert into public.settings (key, value) values ('t-secret', '"x"');

set local role anon;
select is(
  (select count(*)::int from public.record_categories where slug in ('t-active', 't-hidden')),
  1, 'anon sees only active categories');
select is(
  (select count(*)::int from public.settings where key = 't-secret'),
  0, 'anon cannot read settings');
select throws_ok(
  $$ insert into public.countries (code, name) values ('ZZ', '{"en":"Nowhere"}') $$,
  '42501', null, 'anon cannot write reference data');
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL — `has_table` assertions fail (tables don't exist) / relation errors.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261004000100_reference.sql`:

```sql
-- Shared trigger: keep updated_at current
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create table public.languages (
  code text primary key check (code ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  name text not null,
  enabled boolean not null default true
);

create table public.countries (
  code char(2) primary key check (code ~ '^[A-Z]{2}$'),
  name jsonb not null
);

create type public.evidence_type as enum ('video', 'photo', 'document', 'protocol', 'other');

create table public.record_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name jsonb not null,
  description jsonb not null default '{}'::jsonb,
  fee_individual integer not null check (fee_individual >= 0),
  fee_organization integer not null check (fee_organization >= 0),
  currency char(3) not null default 'USD',
  min_witnesses integer not null default 0 check (min_witnesses >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger record_categories_updated_at before update on public.record_categories
  for each row execute function public.set_updated_at();

create table public.category_requirements (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.record_categories (id) on delete cascade,
  evidence_type public.evidence_type not null,
  min_count integer not null default 1 check (min_count >= 0),
  required boolean not null default true,
  description jsonb not null default '{}'::jsonb,
  unique (category_id, evidence_type)
);

create table public.rule_versions (
  id uuid primary key default gen_random_uuid(),
  version text not null unique,
  body jsonb not null,
  published_at timestamptz
);

create table public.settings (
  key text primary key,
  value jsonb not null
);

alter table public.languages enable row level security;
alter table public.countries enable row level security;
alter table public.record_categories enable row level security;
alter table public.category_requirements enable row level security;
alter table public.rule_versions enable row level security;
alter table public.settings enable row level security;

create policy "languages readable" on public.languages
  for select to anon, authenticated using (enabled);
create policy "countries readable" on public.countries
  for select to anon, authenticated using (true);
create policy "active categories readable" on public.record_categories
  for select to anon, authenticated using (active);
create policy "requirements of active categories readable" on public.category_requirements
  for select to anon, authenticated
  using (exists (select 1 from public.record_categories c where c.id = category_id and c.active));
create policy "published rules readable" on public.rule_versions
  for select to anon, authenticated using (published_at is not null and published_at <= now());
-- settings: no policies -> only service_role / SECURITY DEFINER functions

revoke insert, update, delete on
  public.languages, public.countries, public.record_categories,
  public.category_requirements, public.rule_versions, public.settings
from anon, authenticated;
```

Note: staff write access to categories/requirements arrives with the Control Center (Plan for sub-project 2); until then GBR edits them in Supabase Studio (service role), as the spec allows.

- [ ] **Step 4: Write `supabase/seed.sql` (placeholder data, flagged for GBR to replace — spec §12)**

```sql
insert into public.languages (code, name) values
  ('en', 'English'), ('ru', 'Русский'), ('kk', 'Қазақша'), ('tr', 'Türkçe');

insert into public.countries (code, name) values
  ('KZ', '{"en":"Kazakhstan","ru":"Казахстан"}'),
  ('UZ', '{"en":"Uzbekistan","ru":"Узбекистан"}'),
  ('KG', '{"en":"Kyrgyzstan","ru":"Кыргызстан"}'),
  ('TR', '{"en":"Türkiye","ru":"Турция"}'),
  ('AE', '{"en":"United Arab Emirates","ru":"ОАЭ"}'),
  ('EG', '{"en":"Egypt","ru":"Египет"}'),
  ('NG', '{"en":"Nigeria","ru":"Нигерия"}'),
  ('ZA', '{"en":"South Africa","ru":"ЮАР"}'),
  ('RU', '{"en":"Russia","ru":"Россия"}'),
  ('US', '{"en":"United States","ru":"США"}');

-- PLACEHOLDER categories and fees: replace with GBR's real list (spec §12.1–12.2)
insert into public.record_categories (id, slug, name, description, fee_individual, fee_organization, currency, min_witnesses) values
  ('20000000-0000-0000-0000-000000000001', 'sport',
   '{"en":"Sport & Fitness","ru":"Спорт и фитнес"}',
   '{"en":"Physical achievements measured by time, distance, count or weight.","ru":"Физические достижения, измеряемые временем, расстоянием, количеством или весом."}',
   15000, 50000, 'USD', 2),
  ('20000000-0000-0000-0000-000000000002', 'mass-participation',
   '{"en":"Mass Participation","ru":"Массовое участие"}',
   '{"en":"Largest gatherings and group activities.","ru":"Крупнейшие собрания и групповые действия."}',
   30000, 100000, 'USD', 2),
  ('20000000-0000-0000-0000-000000000003', 'culture-arts',
   '{"en":"Culture & Arts","ru":"Культура и искусство"}',
   '{"en":"Largest, longest or first in culture, arts and crafts.","ru":"Крупнейшее, самое длинное или первое в культуре и ремёслах."}',
   15000, 50000, 'USD', 1);

insert into public.category_requirements (category_id, evidence_type, min_count, required, description) values
  ('20000000-0000-0000-0000-000000000001', 'video', 1, true, '{"en":"Uncut video of the full attempt","ru":"Видео всей попытки без монтажа"}'),
  ('20000000-0000-0000-0000-000000000001', 'photo', 2, true, '{"en":"Photos of the setup and result","ru":"Фото подготовки и результата"}'),
  ('20000000-0000-0000-0000-000000000001', 'protocol', 1, true, '{"en":"Signed measurement protocol","ru":"Подписанный протокол измерений"}'),
  ('20000000-0000-0000-0000-000000000002', 'video', 1, true, '{"en":"Wide-angle video of the whole group","ru":"Общее видео всей группы"}'),
  ('20000000-0000-0000-0000-000000000002', 'document', 1, true, '{"en":"Participant count log","ru":"Журнал подсчёта участников"}'),
  ('20000000-0000-0000-0000-000000000003', 'photo', 3, true, '{"en":"Photos of the work","ru":"Фото работы"}'),
  ('20000000-0000-0000-0000-000000000003', 'document', 1, false, '{"en":"Expert or venue confirmation","ru":"Подтверждение эксперта или площадки"}');

-- PLACEHOLDER rules text (spec §12.4)
insert into public.rule_versions (version, body, published_at) values
  ('1.0', '{"en":"GBR Rules v1.0 — placeholder. Replace with the official text.","ru":"Правила GBR v1.0 — заглушка. Заменить официальным текстом."}', now());

insert into public.settings (key, value) values
  ('record_id_format', '"GBR-WR-{YYYY}-{CC}-{SEQ6}"'),
  ('certificate_number_format', '"GBR-C-{YYYY}-{SEQ7}"'),
  ('support_email', '"support@example.org"');
```

- [ ] **Step 5: Apply and run the tests**

Run: `supabase db reset && supabase test db`
Expected: `01_reference.test.sql .. ok`, `All tests successful.`

- [ ] **Step 6: Commit**

```bash
git add supabase && git commit -m "feat(db): reference tables, seed data and public read policies"
```

---
### Task 2: Identity — profiles, organizations, staff roles

**Files:**
- Create: `supabase/migrations/20261004000200_identity.sql`
- Test: `supabase/tests/database/02_identity.test.sql`

**Interfaces:**
- Consumes: `languages`, `countries`, `set_updated_at()` (Task 1).
- Produces: enums `applicant_type` (`individual`,`organization`), `staff_role`; tables `profiles(id, full_name, country_code, locale, phone, applicant_type, deleted_at)`, `organizations(id, owner_id, name, registration_number, country_code)`, `staff_roles(user_id, role, country_code)`; functions `public.has_role(r staff_role) returns boolean`, `public.is_staff() returns boolean`, `public.has_country_access(cc char(2)) returns boolean` — all `stable security definer`, all require `aal2`. A trigger creates a `profiles` row for every new `auth.users` row, copying `raw_user_meta_data->>'full_name'` and `->>'locale'`.

- [ ] **Step 1: Write the failing test**

`supabase/tests/database/02_identity.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{"full_name":"Applicant A","locale":"ru"}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local', '{}'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local', '{}');
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert');

select is(
  (select full_name from public.profiles where id = '00000000-0000-0000-0000-00000000000a'),
  'Applicant A', 'profile created from auth metadata');
select is(
  (select locale from public.profiles where id = '00000000-0000-0000-0000-00000000000a'),
  'ru', 'locale copied from metadata');
select is(
  (select locale from public.profiles where id = '00000000-0000-0000-0000-00000000000b'),
  'en', 'locale defaults to en');

-- applicant A sees only own profile
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select count(*)::int from public.profiles), 1, 'applicant sees only own profile');
update public.profiles set full_name = 'Renamed' where id = '00000000-0000-0000-0000-00000000000b';
reset role;
select isnt(
  (select full_name from public.profiles where id = '00000000-0000-0000-0000-00000000000b'),
  'Renamed', 'applicant cannot update another profile');

-- staff role needs MFA
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal1');
set local role authenticated;
select is(public.has_role('expert'), false, 'expert role inactive without aal2');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select is(public.has_role('expert'), true, 'expert role active with aal2');
select is(public.is_staff(), true, 'is_staff true for expert with aal2');
select is((select count(*)::int from public.profiles) >= 3, true, 'staff can read all profiles');
select throws_ok(
  $$ insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000e', 'super_admin') $$,
  '42501', null, 'staff cannot grant themselves roles');
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL in `02_identity.test.sql` — `relation "public.staff_roles" does not exist`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261004000200_identity.sql`:

```sql
create type public.applicant_type as enum ('individual', 'organization');
create type public.staff_role as enum ('expert', 'committee', 'country_officer', 'finance', 'super_admin');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  country_code char(2) references public.countries (code),
  locale text not null default 'en' references public.languages (code),
  phone text,
  applicant_type public.applicant_type not null default 'individual',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null,
  registration_number text,
  country_code char(2) references public.countries (code),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger organizations_updated_at before update on public.organizations
  for each row execute function public.set_updated_at();

create table public.staff_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.staff_role not null,
  country_code char(2) references public.countries (code),
  created_at timestamptz not null default now(),
  primary key (user_id, role),
  check (role <> 'country_officer' or country_code is not null)
);

-- Role helpers. A staff role only counts with MFA (aal2).
create or replace function public.has_role(r public.staff_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.staff_roles s where s.user_id = auth.uid() and s.role = r);
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.staff_roles s where s.user_id = auth.uid());
$$;

create or replace function public.has_country_access(cc char(2)) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.staff_roles s
                 where s.user_id = auth.uid() and s.role = 'country_officer' and s.country_code = cc);
$$;

revoke execute on function public.has_role(public.staff_role), public.is_staff(),
  public.has_country_access(char) from public, anon;
grant execute on function public.has_role(public.staff_role), public.is_staff(),
  public.has_country_access(char) to authenticated, service_role;

-- New auth user -> profile row
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_locale text := new.raw_user_meta_data ->> 'locale';
begin
  if v_locale is null or not exists (select 1 from public.languages l where l.code = v_locale) then
    v_locale := 'en';
  end if;
  insert into public.profiles (id, full_name, locale)
  values (new.id, new.raw_user_meta_data ->> 'full_name', v_locale);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.staff_roles enable row level security;

create policy "own profile or staff" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_staff());
create policy "update own profile" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

revoke insert, delete, update on public.profiles from anon, authenticated;
grant update (full_name, country_code, locale, phone, applicant_type) on public.profiles to authenticated;

create policy "own organizations or staff" on public.organizations
  for select to authenticated using (owner_id = auth.uid() or public.is_staff());
create policy "create own organization" on public.organizations
  for insert to authenticated with check (owner_id = auth.uid());
create policy "update own organization" on public.organizations
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy "see own roles, super admin sees all" on public.staff_roles
  for select to authenticated using (user_id = auth.uid() or public.has_role('super_admin'));
create policy "super admin manages roles" on public.staff_roles
  for all to authenticated using (public.has_role('super_admin')) with check (public.has_role('super_admin'));
```

Note on the "staff cannot grant themselves roles" test: an expert has no INSERT policy match, so RLS raises `42501` (new row violates row-level security policy).

- [ ] **Step 4: Apply and run the tests**

Run: `supabase db reset && supabase test db`
Expected: `01_reference` ok, `02_identity` ok, `All tests successful.`

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(db): profiles, organizations, staff roles with MFA-gated helpers"
```

---

### Task 3: Audit log — insert-only history

**Files:**
- Create: `supabase/migrations/20261004000300_audit.sql`
- Test: `supabase/tests/database/03_audit.test.sql`

**Interfaces:**
- Consumes: `has_role()` (Task 2).
- Produces: table `audit_log(id bigint, actor_id, action, entity, entity_id, old_value, new_value, reason, ip, request_id, created_at)`; trigger functions `public.forbid_mutation()` (raises `IMMUTABLE_ROW` on UPDATE/DELETE/TRUNCATE) and `public.audit_row()` (AFTER INSERT/UPDATE/DELETE row trigger writing one audit entry, action = `TG_OP` lowercased, entity = table name); function `public.log_action(p_action text, p_entity text, p_entity_id text, p_reason text default null, p_data jsonb default null) returns void`.

- [ ] **Step 1: Write the failing test**

`supabase/tests/database/03_audit.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local');
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000d', 'super_admin');

-- profiles are audited: an update writes an entry with old and new values
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
update public.profiles set full_name = 'New Name' where id = '00000000-0000-0000-0000-00000000000a';
reset role;

select is(
  (select count(*)::int from public.audit_log
   where entity = 'profiles' and action = 'update'
     and entity_id = '00000000-0000-0000-0000-00000000000a'
     and new_value ->> 'full_name' = 'New Name'
     and actor_id = '00000000-0000-0000-0000-00000000000a'),
  1, 'profile update is audited with actor and new value');

select lives_ok(
  $$ select public.log_action('test_action', 'thing', '42', 'because', '{"k":1}') $$,
  'log_action writes explicit entries');
select is(
  (select reason from public.audit_log where action = 'test_action'), 'because', 'reason stored');

select throws_ok(
  $$ update public.audit_log set reason = 'tampered' where action = 'test_action' $$,
  'P0001', 'IMMUTABLE_ROW', 'even the owner cannot update audit rows');
select throws_ok(
  $$ delete from public.audit_log where action = 'test_action' $$,
  'P0001', 'IMMUTABLE_ROW', 'even the owner cannot delete audit rows');

-- applicants cannot read the audit log; super admin can
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select count(*)::int from public.audit_log), 0, 'applicant reads nothing');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select ok((select count(*) from public.audit_log) > 0, 'super admin reads audit log');
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL in `03_audit.test.sql` — `relation "public.audit_log" does not exist`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261004000300_audit.sql`:

```sql
create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  old_value jsonb,
  new_value jsonb,
  reason text,
  ip inet,
  request_id text,
  created_at timestamptz not null default now()
);
create index audit_log_entity_idx on public.audit_log (entity, entity_id);
create index audit_log_actor_idx on public.audit_log (actor_id);

-- Generic guard for insert-only tables
create or replace function public.forbid_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'IMMUTABLE_ROW' using errcode = 'P0001',
    detail = format('%s on %s is not allowed', tg_op, tg_table_name);
end $$;

create trigger audit_log_no_update before update or delete on public.audit_log
  for each row execute function public.forbid_mutation();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function public.forbid_mutation();

-- Request metadata forwarded by PostgREST (best effort)
create or replace function public.request_ip() returns inet
language plpgsql stable as $$
declare
  v text := split_part(coalesce(current_setting('request.headers', true)::jsonb ->> 'x-forwarded-for', ''), ',', 1);
begin
  return nullif(trim(v), '')::inet;
exception when others then
  return null;
end $$;

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
begin
  insert into public.audit_log (actor_id, action, entity, entity_id, old_value, new_value, ip)
  values (auth.uid(), lower(tg_op), tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'user_id', v_old ->> 'user_id'),
          v_old, v_new, public.request_ip());
  return null;
end $$;

create or replace function public.log_action(
  p_action text, p_entity text, p_entity_id text,
  p_reason text default null, p_data jsonb default null
) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_id, action, entity, entity_id, new_value, reason, ip)
  values (auth.uid(), p_action, p_entity, p_entity_id, p_data, p_reason, public.request_ip());
$$;
revoke execute on function public.log_action(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.log_action(text, text, text, text, jsonb) to service_role;

alter table public.audit_log enable row level security;
create policy "super admin reads audit log" on public.audit_log
  for select to authenticated using (public.has_role('super_admin'));
revoke insert, update, delete, truncate on public.audit_log from anon, authenticated, service_role;

-- Audit tables created so far
create trigger profiles_audit after insert or update or delete on public.profiles
  for each row execute function public.audit_row();
create trigger organizations_audit after insert or update or delete on public.organizations
  for each row execute function public.audit_row();
create trigger staff_roles_audit after insert or update or delete on public.staff_roles
  for each row execute function public.audit_row();
create trigger record_categories_audit after insert or update or delete on public.record_categories
  for each row execute function public.audit_row();
create trigger category_requirements_audit after insert or update or delete on public.category_requirements
  for each row execute function public.audit_row();
create trigger rule_versions_audit after insert or update or delete on public.rule_versions
  for each row execute function public.audit_row();
create trigger settings_audit after insert or update or delete on public.settings
  for each row execute function public.audit_row();
```

Note: the test calls `log_action` as the superuser (test runner), which is allowed. Other SECURITY DEFINER functions in later tasks call it as owner, so revoking it from `authenticated` does not block them.

- [ ] **Step 4: Apply and run the tests**

Run: `supabase db reset && supabase test db`
Expected: tests 01–03 ok, `All tests successful.`

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(db): insert-only audit log with row triggers and log_action()"
```

---
### Task 4: Applications — table, access helpers, RLS, column grants

**Files:**
- Create: `supabase/migrations/20261004000400_applications.sql`
- Test: `supabase/tests/database/04_applications.test.sql`

**Interfaces:**
- Consumes: `has_role()`, `has_country_access()` (Task 2); `audit_row()` (Task 3); `record_categories`, `rule_versions`, `countries` (Task 1).
- Produces: enum `application_status`; table `applications` (columns below); sequence `application_number_seq`; functions (all `stable security definer`, return boolean):
  - `public.can_read_application(p_app uuid)`: owner, or super_admin, or assigned expert, or committee while `committee_review`, or country officer of the app's country.
  - `public.can_review_application(p_app uuid)`: same minus the owner clause.
  - `public.applicant_can_edit_evidence(p_app uuid)`: owner and status in (`draft`, `additional_evidence`).
- Client-writable columns (INSERT and UPDATE while `draft`): `id` (insert only), `organization_id`, `category_id`, `title`, `description`, `measurement_value`, `measurement_unit`, `record_date`, `city`, `country_code`, `venue`, `previous_record_id`, `previous_record_note`, `current_step`, `rules_version_id`, `rules_accepted_at`, `declaration_accepted_at`. Everything else (status, application_number, assigned_expert_id, precheck_result, submitted_at) is server-only.
- `rules_accepted_at` / `declaration_accepted_at` are normalised to `now()` by trigger when first set (client value ignored).

- [ ] **Step 1: Write the failing test**

`supabase/tests/database/04_applications.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-000000000001', 'o@test.local');
insert into public.staff_roles (user_id, role, country_code) values
  ('00000000-0000-0000-0000-00000000000e', 'expert', null),
  ('00000000-0000-0000-0000-000000000001', 'country_officer', 'KZ');

-- Applicant A creates a draft
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$
  insert into public.applications (id, category_id, title, country_code, rules_accepted_at)
  values ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
          'Most push-ups', 'KZ', '2000-01-01')
$$, 'applicant creates a draft');
select is((select status::text from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  'draft', 'new application is a draft');
select throws_ok($$
  insert into public.applications (category_id, title, status)
  values ('20000000-0000-0000-0000-000000000001', 'Sneaky', 'approved')
$$, '42501', null, 'applicant cannot set status on insert');
select throws_ok($$
  update public.applications set status = 'approved' where id = '30000000-0000-0000-0000-000000000001'
$$, '42501', null, 'applicant cannot update status');
select lives_ok($$
  update public.applications set title = 'Most push-ups in one hour'
  where id = '30000000-0000-0000-0000-000000000001'
$$, 'applicant edits own draft');
reset role;

select ok(
  (select rules_accepted_at > now() - interval '1 minute'
   from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  'rules_accepted_at normalised to server time');

-- Applicant B sees nothing of A
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select count(*)::int from public.applications), 0, 'other applicant sees nothing');
reset role;

-- Expert sees only assigned
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.applications), 0, 'unassigned expert sees nothing');
reset role;
update public.applications set assigned_expert_id = '00000000-0000-0000-0000-00000000000e',
  status = 'under_review' where id = '30000000-0000-0000-0000-000000000001';
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.applications), 1, 'assigned expert sees the case');
reset role;

-- Country officer sees KZ cases
select pg_temp.login('00000000-0000-0000-0000-000000000001', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.applications), 1, 'KZ officer sees KZ case');
reset role;

-- Applicant can no longer edit once out of draft
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
update public.applications set title = 'Changed later' where id = '30000000-0000-0000-0000-000000000001';
select is((select title from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  'Most push-ups in one hour', 'applicant cannot edit after draft');
reset role;

set local role anon;
select is((select count(*)::int from public.applications), 0, 'anon sees nothing');
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL in `04_applications.test.sql` — `relation "public.applications" does not exist`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261004000400_applications.sql`:

```sql
create type public.application_status as enum (
  'draft', 'submitted', 'pre_check', 'under_review', 'additional_evidence',
  'committee_review', 'approved', 'rejected', 'appeal', 'certified'
);

create sequence public.application_number_seq;

create table public.applications (
  id uuid primary key default gen_random_uuid(),
  application_number text unique,
  applicant_id uuid not null default auth.uid() references auth.users (id),
  organization_id uuid references public.organizations (id),
  category_id uuid references public.record_categories (id),
  status public.application_status not null default 'draft',
  title text check (char_length(title) <= 200),
  description text check (char_length(description) <= 5000),
  measurement_value numeric,
  measurement_unit text check (char_length(measurement_unit) <= 50),
  record_date date,
  city text,
  country_code char(2) references public.countries (code),
  venue text,
  previous_record_id uuid,            -- FK to records added in Task 9
  previous_record_note text,
  current_step smallint not null default 1 check (current_step between 1 and 13),
  rules_version_id uuid references public.rule_versions (id),
  rules_accepted_at timestamptz,
  declaration_accepted_at timestamptz,
  precheck_result jsonb,
  assigned_expert_id uuid references auth.users (id),
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index applications_applicant_idx on public.applications (applicant_id);
create index applications_status_idx on public.applications (status);
create index applications_expert_idx on public.applications (assigned_expert_id);
create index applications_country_idx on public.applications (country_code);

create trigger applications_updated_at before update on public.applications
  for each row execute function public.set_updated_at();
create trigger applications_audit after insert or update or delete on public.applications
  for each row execute function public.audit_row();

-- Consent timestamps come from the server clock, not the client
create or replace function public.applications_normalise_consent() returns trigger
language plpgsql as $$
begin
  if new.rules_accepted_at is not null
     and (tg_op = 'INSERT' or old.rules_accepted_at is null) then
    new.rules_accepted_at := now();
  elsif tg_op = 'UPDATE' and new.rules_accepted_at is not null then
    new.rules_accepted_at := old.rules_accepted_at;
  end if;
  if new.declaration_accepted_at is not null
     and (tg_op = 'INSERT' or old.declaration_accepted_at is null) then
    new.declaration_accepted_at := now();
  elsif tg_op = 'UPDATE' and new.declaration_accepted_at is not null then
    new.declaration_accepted_at := old.declaration_accepted_at;
  end if;
  return new;
end $$;
create trigger applications_consent before insert or update on public.applications
  for each row execute function public.applications_normalise_consent();

-- Access helpers (SECURITY DEFINER: read applications without recursing into RLS)
create or replace function public.can_review_application(p_app uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.applications a
    where a.id = p_app and (
      public.has_role('super_admin')
      or (public.has_role('expert') and a.assigned_expert_id = auth.uid())
      or (public.has_role('committee') and a.status = 'committee_review')
      or public.has_country_access(a.country_code)
    ));
$$;

create or replace function public.can_read_application(p_app uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.applications a where a.id = p_app and a.applicant_id = auth.uid())
      or public.can_review_application(p_app);
$$;

create or replace function public.applicant_can_edit_evidence(p_app uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.applications a
    where a.id = p_app and a.applicant_id = auth.uid()
      and a.status in ('draft', 'additional_evidence'));
$$;

revoke execute on function public.can_review_application(uuid), public.can_read_application(uuid),
  public.applicant_can_edit_evidence(uuid) from public, anon;
grant execute on function public.can_review_application(uuid), public.can_read_application(uuid),
  public.applicant_can_edit_evidence(uuid) to authenticated, service_role;

alter table public.applications enable row level security;

create policy "read permitted applications" on public.applications
  for select to authenticated using (public.can_read_application(id));

create policy "create own draft" on public.applications
  for insert to authenticated
  with check (
    applicant_id = auth.uid() and status = 'draft'
    and (organization_id is null
         or exists (select 1 from public.organizations o where o.id = organization_id and o.owner_id = auth.uid()))
  );

create policy "edit own draft" on public.applications
  for update to authenticated
  using (applicant_id = auth.uid() and status = 'draft')
  with check (
    applicant_id = auth.uid() and status = 'draft'
    and (organization_id is null
         or exists (select 1 from public.organizations o where o.id = organization_id and o.owner_id = auth.uid()))
  );

create policy "delete own draft" on public.applications
  for delete to authenticated using (applicant_id = auth.uid() and status = 'draft');

revoke insert, update on public.applications from anon, authenticated;
grant insert (id, organization_id, category_id, title, description, measurement_value, measurement_unit,
              record_date, city, country_code, venue, previous_record_id, previous_record_note,
              current_step, rules_version_id, rules_accepted_at, declaration_accepted_at)
  on public.applications to authenticated;
grant update (organization_id, category_id, title, description, measurement_value, measurement_unit,
              record_date, city, country_code, venue, previous_record_id, previous_record_note,
              current_step, rules_version_id, rules_accepted_at, declaration_accepted_at)
  on public.applications to authenticated;
```

- [ ] **Step 4: Apply and run the tests**

Run: `supabase db reset && supabase test db`
Expected: tests 01–04 ok, `All tests successful.`

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(db): applications with role-scoped RLS and server-only columns"
```

---
### Task 5: Status machine — `transition_application()` and `assign_expert()`

**Files:**
- Create: `supabase/migrations/20261004000500_transitions.sql`
- Test: `supabase/tests/database/05_transitions.test.sql`

**Interfaces:**
- Consumes: `applications`, `application_number_seq` (Task 4); `has_role()` (Task 2); `log_action()` (Task 3).
- Produces:
  - table `status_transitions(from_status, to_status, actor)` with `actor ∈ {applicant, expert, committee, super_admin, system}`;
  - `public.transition_application(p_app uuid, p_to public.application_status, p_reason text default null) returns public.applications` — raises `APPLICATION_NOT_FOUND` (P0002) or `TRANSITION_NOT_ALLOWED` (P0001). On `→ submitted` it sets `submitted_at` and assigns `application_number` = `APP-{YYYY}-{6 digits}`. Writes audit action `status_change` with `{"from","to"}`.
  - `public.assign_expert(p_app uuid, p_expert uuid) returns public.applications` — super_admin only (`FORBIDDEN`), target must hold the `expert` role (`NOT_AN_EXPERT`). Audit action `assign_expert`.

Allowed transitions (seeded):

| from → to | actor |
|---|---|
| draft → submitted | system |
| submitted → pre_check | system |
| pre_check → under_review | system |
| pre_check → draft | system |
| under_review → additional_evidence | expert, super_admin |
| additional_evidence → under_review | applicant, super_admin |
| under_review → committee_review | expert, super_admin |
| under_review → approved / rejected | super_admin |
| committee_review → approved / rejected | committee, super_admin |
| approved → certified | system |
| rejected → appeal | applicant |
| appeal → under_review | super_admin |
| appeal → rejected | super_admin |

- [ ] **Step 1: Write the failing test**

`supabase/tests/database/05_transitions.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'f@test.local'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local');
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-00000000000f', 'expert'),
  ('00000000-0000-0000-0000-00000000000d', 'super_admin');
insert into public.applications (id, applicant_id, category_id, title, country_code)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ');

-- applicant cannot submit directly (payment/pre-check go through the system)
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'submitted') $$,
  'P0001', 'TRANSITION_NOT_ALLOWED', 'applicant cannot submit directly');
reset role;

-- system path
select pg_temp.as_service();
set local role service_role;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'submitted') $$,
  'system submits');
reset role;
select matches((select application_number from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  '^APP-\d{4}-\d{6}$', 'application number assigned on submit');
select isnt((select submitted_at from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  null, 'submitted_at set');

select pg_temp.as_service();
set local role service_role;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'pre_check') $$,
  'system starts pre-check');
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'under_review') $$,
  'system moves to under_review');
reset role;

-- assigning experts
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.assign_expert('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e') $$,
  'P0001', 'FORBIDDEN', 'applicant cannot assign experts');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select throws_ok($$ select public.assign_expert('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a') $$,
  'P0001', 'NOT_AN_EXPERT', 'only experts can be assigned');
select lives_ok($$ select public.assign_expert('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e') $$,
  'super admin assigns expert');
reset role;

-- unassigned expert F cannot act; assigned expert E can request more evidence
select pg_temp.login('00000000-0000-0000-0000-00000000000f', 'aal2');
set local role authenticated;
select throws_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'additional_evidence') $$,
  'P0001', 'TRANSITION_NOT_ALLOWED', 'unassigned expert blocked');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'additional_evidence', 'Need full video') $$,
  'assigned expert requests evidence');
reset role;

-- applicant returns the case
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'under_review') $$,
  'applicant returns case after uploading');
reset role;

-- expert cannot approve; super admin can
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select throws_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'approved') $$,
  'P0001', 'TRANSITION_NOT_ALLOWED', 'expert cannot approve');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'approved') $$,
  'super admin approves');
reset role;

select is(
  (select count(*)::int from public.audit_log
   where action = 'status_change' and entity_id = '30000000-0000-0000-0000-000000000001'),
  6, 'every successful transition audited (6), failed attempts write nothing');

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL in `05_transitions.test.sql` — `function public.transition_application(...) does not exist`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261004000500_transitions.sql`:

```sql
create table public.status_transitions (
  from_status public.application_status not null,
  to_status public.application_status not null,
  actor text not null check (actor in ('applicant', 'expert', 'committee', 'super_admin', 'system')),
  primary key (from_status, to_status, actor)
);
alter table public.status_transitions enable row level security;
create policy "transitions readable" on public.status_transitions for select to authenticated using (true);
revoke insert, update, delete on public.status_transitions from anon, authenticated;

insert into public.status_transitions (from_status, to_status, actor) values
  ('draft', 'submitted', 'system'),
  ('submitted', 'pre_check', 'system'),
  ('pre_check', 'under_review', 'system'),
  ('pre_check', 'draft', 'system'),
  ('under_review', 'additional_evidence', 'expert'),
  ('under_review', 'additional_evidence', 'super_admin'),
  ('additional_evidence', 'under_review', 'applicant'),
  ('additional_evidence', 'under_review', 'super_admin'),
  ('under_review', 'committee_review', 'expert'),
  ('under_review', 'committee_review', 'super_admin'),
  ('under_review', 'approved', 'super_admin'),
  ('under_review', 'rejected', 'super_admin'),
  ('committee_review', 'approved', 'committee'),
  ('committee_review', 'approved', 'super_admin'),
  ('committee_review', 'rejected', 'committee'),
  ('committee_review', 'rejected', 'super_admin'),
  ('approved', 'certified', 'system'),
  ('rejected', 'appeal', 'applicant'),
  ('appeal', 'under_review', 'super_admin'),
  ('appeal', 'rejected', 'super_admin');

create or replace function public.transition_application(
  p_app uuid, p_to public.application_status, p_reason text default null
) returns public.applications
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications;
  v_from public.application_status;
  v_allowed boolean;
begin
  select * into v_app from public.applications where id = p_app for update;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_from := v_app.status;

  select exists (
    select 1 from public.status_transitions t
    where t.from_status = v_from and t.to_status = p_to and (
         (t.actor = 'system' and auth.role() = 'service_role')
      or (t.actor = 'applicant' and v_app.applicant_id = auth.uid())
      or (t.actor = 'expert' and public.has_role('expert') and v_app.assigned_expert_id = auth.uid())
      or (t.actor = 'committee' and public.has_role('committee'))
      or (t.actor = 'super_admin' and public.has_role('super_admin'))
    )
  ) into v_allowed;

  if not v_allowed then
    raise exception 'TRANSITION_NOT_ALLOWED' using errcode = 'P0001',
      detail = format('%s -> %s', v_from, p_to);
  end if;

  update public.applications a set
    status = p_to,
    submitted_at = case when p_to = 'submitted' then coalesce(a.submitted_at, now()) else a.submitted_at end,
    application_number = case
      when p_to = 'submitted' and a.application_number is null
        then format('APP-%s-%s', to_char(now(), 'YYYY'),
                    lpad(nextval('public.application_number_seq')::text, 6, '0'))
      else a.application_number end
  where a.id = p_app
  returning * into v_app;

  perform public.log_action('status_change', 'applications', p_app::text, p_reason,
    jsonb_build_object('from', v_from, 'to', p_to));
  return v_app;
end $$;

create or replace function public.assign_expert(p_app uuid, p_expert uuid) returns public.applications
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications;
begin
  if not public.has_role('super_admin') then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.staff_roles s where s.user_id = p_expert and s.role = 'expert') then
    raise exception 'NOT_AN_EXPERT' using errcode = 'P0001';
  end if;
  update public.applications set assigned_expert_id = p_expert
  where id = p_app and status not in ('draft', 'approved', 'rejected', 'certified')
  returning * into v_app;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform public.log_action('assign_expert', 'applications', p_app::text, null,
    jsonb_build_object('expert_id', p_expert));
  return v_app;
end $$;

revoke execute on function public.transition_application(uuid, public.application_status, text),
  public.assign_expert(uuid, uuid) from public, anon;
grant execute on function public.transition_application(uuid, public.application_status, text)
  to authenticated, service_role;
grant execute on function public.assign_expert(uuid, uuid) to authenticated;
```

Note: pgTAP's `throws_ok` runs the call in a subtransaction, so failed transitions roll back and write no audit rows — hence exactly 6 `status_change` rows.

- [ ] **Step 4: Apply and run the tests**

Run: `supabase db reset && supabase test db`
Expected: tests 01–05 ok, `All tests successful.`

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(db): status machine with role-checked transitions and expert assignment"
```

---
### Task 6: Evidence — files, immutable versions, comments, storage buckets

**Files:**
- Create: `supabase/migrations/20261004000600_evidence.sql`
- Test: `supabase/tests/database/06_evidence.test.sql`

**Interfaces:**
- Consumes: `applications`, `can_read_application()`, `can_review_application()`, `applicant_can_edit_evidence()` (Task 4); `forbid_mutation()`, `audit_row()` (Task 3); enum `evidence_type` (Task 1).
- Produces:
  - enum `evidence_status` (`uploaded`, `processing`, `accepted`, `rejected`, `superseded`);
  - `evidence_files(id, evidence_number 'EV-XXXXXXXX', application_id, evidence_type, title, status, current_version_id, created_by)` — client inserts `id, application_id, evidence_type, title`; reviewers update `status` to `accepted`/`rejected`;
  - `evidence_versions(id, evidence_file_id, version, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by, created_at)` — no client writes; UPDATE always forbidden; DELETE only via cascade of a draft;
  - `evidence_comments(id, evidence_file_id, author_id, body, created_at)` — reviewers insert;
  - `public.register_evidence_version(p_file uuid, p_storage_path text, p_file_name text, p_mime text, p_size bigint, p_sha256 text, p_uploaded_by uuid) returns public.evidence_versions` — **service_role only** (called by the `evidence-finalize` Edge Function in Plan 2 after it re-hashes the object). Assigns `version = max+1`, sets `current_version_id`, resets file `status` to `uploaded`. Raises `EVIDENCE_LOCKED` unless the application is `draft` or `additional_evidence`.
  - Storage buckets `evidence` (private, 5 GiB, video/image/pdf/office MIME types) and `certificates` (private, PDF, no client policies). Evidence object path: `{application_id}/{evidence_file_id}/{random}-{file_name}`. Clients may INSERT (owner, editable app, file belongs to app) and SELECT (`can_read_application`); never UPDATE/DELETE, so a reviewed file can't be silently replaced.

- [ ] **Step 1: Write the failing test**

`supabase/tests/database/06_evidence.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local');
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000e', 'expert');
insert into public.applications (id, applicant_id, category_id, title, country_code)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ');

-- applicant adds an evidence item to own draft
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$
  insert into public.evidence_files (id, application_id, evidence_type, title)
  values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'video', 'Full attempt')
$$, 'applicant adds evidence to own draft');
select matches((select evidence_number from public.evidence_files where id = '40000000-0000-0000-0000-000000000001'),
  '^EV-\d{8}$', 'evidence number assigned');
select throws_ok($$
  insert into public.evidence_versions (evidence_file_id, version, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
  values ('40000000-0000-0000-0000-000000000001', 1, 'x', 'x.mp4', 'video/mp4', 1, repeat('a', 64), auth.uid())
$$, '42501', null, 'applicant cannot write versions directly');
select lives_ok($$
  insert into storage.objects (bucket_id, name, owner)
  values ('evidence', '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-attempt.mp4', auth.uid())
$$, 'applicant uploads object under own application');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select throws_ok($$
  insert into public.evidence_files (application_id, evidence_type) values ('30000000-0000-0000-0000-000000000001', 'photo')
$$, '42501', null, 'other applicant cannot add evidence');
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner)
  values ('evidence', '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/evil.mp4', auth.uid())
$$, '42501', null, 'other applicant cannot upload into foreign case');
select is((select count(*)::int from storage.objects where bucket_id = 'evidence'), 0,
  'other applicant cannot see foreign objects');
reset role;

-- system registers versions
select pg_temp.as_service();
set local role service_role;
select is((public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-attempt.mp4',
  'attempt.mp4', 'video/mp4', 1048576, repeat('a', 64), '00000000-0000-0000-0000-00000000000a')).version,
  1, 'first version is 1');
select is((public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r2-attempt.mp4',
  'attempt.mp4', 'video/mp4', 2097152, repeat('b', 64), '00000000-0000-0000-0000-00000000000a')).version,
  2, 'replacement becomes version 2');
reset role;
select is(
  (select v.version from public.evidence_files f join public.evidence_versions v on v.id = f.current_version_id
   where f.id = '40000000-0000-0000-0000-000000000001'),
  2, 'current version points at latest');
select throws_ok($$ update public.evidence_versions set sha256 = repeat('c', 64) $$,
  'P0001', 'IMMUTABLE_ROW', 'versions are immutable');

-- case goes under review: evidence locked for the applicant
update public.applications set status = 'under_review', assigned_expert_id = '00000000-0000-0000-0000-00000000000e'
where id = '30000000-0000-0000-0000-000000000001';
select pg_temp.as_service();
set local role service_role;
select throws_ok($$ select public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  'p3', 'x.mp4', 'video/mp4', 1, repeat('d', 64), '00000000-0000-0000-0000-00000000000a') $$,
  'P0001', 'EVIDENCE_LOCKED', 'no new versions while under review');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
update public.evidence_files set status = 'accepted' where id = '40000000-0000-0000-0000-000000000001';
reset role;
select is((select status::text from public.evidence_files where id = '40000000-0000-0000-0000-000000000001'),
  'uploaded', 'applicant cannot accept own evidence');

-- assigned expert reviews
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select lives_ok($$ update public.evidence_files set status = 'accepted' where id = '40000000-0000-0000-0000-000000000001' $$,
  'expert accepts evidence');
select lives_ok($$ insert into public.evidence_comments (evidence_file_id, body)
  values ('40000000-0000-0000-0000-000000000001', 'Timer visible throughout') $$, 'expert comments');
reset role;
select is((select status::text from public.evidence_files where id = '40000000-0000-0000-0000-000000000001'),
  'accepted', 'status updated by expert');

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL in `06_evidence.test.sql` — `relation "public.evidence_files" does not exist`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261004000600_evidence.sql`:

```sql
create type public.evidence_status as enum ('uploaded', 'processing', 'accepted', 'rejected', 'superseded');
create sequence public.evidence_number_seq;

create table public.evidence_files (
  id uuid primary key default gen_random_uuid(),
  evidence_number text not null unique
    default ('EV-' || lpad(nextval('public.evidence_number_seq')::text, 8, '0')),
  application_id uuid not null references public.applications (id) on delete cascade,
  evidence_type public.evidence_type not null,
  title text check (char_length(title) <= 200),
  status public.evidence_status not null default 'uploaded',
  current_version_id uuid,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index evidence_files_app_idx on public.evidence_files (application_id);

create table public.evidence_versions (
  id uuid primary key default gen_random_uuid(),
  evidence_file_id uuid not null references public.evidence_files (id) on delete cascade,
  version integer not null check (version > 0),
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  unique (evidence_file_id, version)
);

alter table public.evidence_files
  add constraint evidence_files_current_version_fk
  foreign key (current_version_id) references public.evidence_versions (id) deferrable initially deferred;

create table public.evidence_comments (
  id uuid primary key default gen_random_uuid(),
  evidence_file_id uuid not null references public.evidence_files (id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users (id),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create trigger evidence_files_updated_at before update on public.evidence_files
  for each row execute function public.set_updated_at();

-- Versions: never updated; deleted only when a draft application is deleted (cascade)
create or replace function public.evidence_versions_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.evidence_files f join public.applications a on a.id = f.application_id
    where f.id = old.evidence_file_id and a.status <> 'draft'
  ) then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  return old;
end $$;
create trigger evidence_versions_guard before update or delete on public.evidence_versions
  for each row execute function public.evidence_versions_guard();

create trigger evidence_files_audit after insert or update or delete on public.evidence_files
  for each row execute function public.audit_row();
create trigger evidence_versions_audit after insert on public.evidence_versions
  for each row execute function public.audit_row();
create trigger evidence_comments_audit after insert on public.evidence_comments
  for each row execute function public.audit_row();

create or replace function public.register_evidence_version(
  p_file uuid, p_storage_path text, p_file_name text, p_mime text,
  p_size bigint, p_sha256 text, p_uploaded_by uuid
) returns public.evidence_versions
language plpgsql security definer set search_path = '' as $$
declare
  v_status public.application_status;
  v_next integer;
  v_row public.evidence_versions;
begin
  select a.status into v_status
  from public.evidence_files f join public.applications a on a.id = f.application_id
  where f.id = p_file
  for update of f;
  if not found then
    raise exception 'EVIDENCE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_status not in ('draft', 'additional_evidence') then
    raise exception 'EVIDENCE_LOCKED' using errcode = 'P0001';
  end if;

  select coalesce(max(version), 0) + 1 into v_next
  from public.evidence_versions where evidence_file_id = p_file;

  insert into public.evidence_versions
    (evidence_file_id, version, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
  values (p_file, v_next, p_storage_path, p_file_name, p_mime, p_size, lower(p_sha256), p_uploaded_by)
  returning * into v_row;

  update public.evidence_files
  set current_version_id = v_row.id, status = 'uploaded'
  where id = p_file;

  return v_row;
end $$;
revoke execute on function public.register_evidence_version(uuid, text, text, text, bigint, text, uuid)
  from public, anon, authenticated;
grant execute on function public.register_evidence_version(uuid, text, text, text, bigint, text, uuid)
  to service_role;

alter table public.evidence_files enable row level security;
alter table public.evidence_versions enable row level security;
alter table public.evidence_comments enable row level security;

create policy "read evidence of readable cases" on public.evidence_files
  for select to authenticated using (public.can_read_application(application_id));
create policy "applicant adds evidence while editable" on public.evidence_files
  for insert to authenticated
  with check (public.applicant_can_edit_evidence(application_id) and created_by = auth.uid() and status = 'uploaded');
create policy "reviewers set evidence status" on public.evidence_files
  for update to authenticated
  using (public.can_review_application(application_id))
  with check (public.can_review_application(application_id) and status in ('accepted', 'rejected'));
create policy "applicant removes evidence from draft" on public.evidence_files
  for delete to authenticated
  using (exists (select 1 from public.applications a
                 where a.id = application_id and a.applicant_id = auth.uid() and a.status = 'draft'));

revoke insert, update on public.evidence_files from anon, authenticated;
grant insert (id, application_id, evidence_type, title) on public.evidence_files to authenticated;
grant update (status) on public.evidence_files to authenticated;

create policy "read versions of readable cases" on public.evidence_versions
  for select to authenticated
  using (exists (select 1 from public.evidence_files f
                 where f.id = evidence_file_id and public.can_read_application(f.application_id)));
revoke insert, update, delete on public.evidence_versions from anon, authenticated;

create policy "read comments of readable cases" on public.evidence_comments
  for select to authenticated
  using (exists (select 1 from public.evidence_files f
                 where f.id = evidence_file_id and public.can_read_application(f.application_id)));
create policy "reviewers comment" on public.evidence_comments
  for insert to authenticated
  with check (author_id = auth.uid() and exists (
    select 1 from public.evidence_files f
    where f.id = evidence_file_id and public.can_review_application(f.application_id)));
revoke update, delete on public.evidence_comments from anon, authenticated;

-- Storage buckets
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('evidence', 'evidence', false, 5368709120, array[
    'video/mp4', 'video/quicktime', 'video/webm',
    'image/jpeg', 'image/png', 'image/webp', 'image/heic',
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('certificates', 'certificates', false, 10485760, array['application/pdf']);

-- Path: {application_id}/{evidence_file_id}/{random}-{file_name}
create or replace function public.evidence_path_app(p_name text) returns uuid
language plpgsql immutable as $$
begin
  return (storage.foldername(p_name))[1]::uuid;
exception when others then
  return null;
end $$;

create or replace function public.evidence_path_file(p_name text) returns uuid
language plpgsql immutable as $$
begin
  return (storage.foldername(p_name))[2]::uuid;
exception when others then
  return null;
end $$;

create policy "applicant uploads evidence objects" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'evidence'
    and public.applicant_can_edit_evidence(public.evidence_path_app(name))
    and exists (select 1 from public.evidence_files f
                where f.id = public.evidence_path_file(name)
                  and f.application_id = public.evidence_path_app(name))
  );
create policy "read evidence objects of readable cases" on storage.objects
  for select to authenticated
  using (bucket_id = 'evidence' and public.can_read_application(public.evidence_path_app(name)));
-- No update/delete policies on storage.objects: objects can't be overwritten or removed by clients.
```

- [ ] **Step 4: Apply and run the tests**

Run: `supabase db reset && supabase test db`
Expected: tests 01–06 ok, `All tests successful.`

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(db): evidence files with immutable versions and private storage buckets"
```

---
### Task 7: Witnesses — invitations and immutable statements

**Files:**
- Create: `supabase/migrations/20261004000700_witnesses.sql`
- Test: `supabase/tests/database/07_witnesses.test.sql`

**Interfaces:**
- Consumes: `applications`, `can_read_application()` (Task 4); `forbid_mutation()`, `audit_row()` (Task 3).
- Produces:
  - enum `witness_status` (`pending`, `verified`, `declined`);
  - `witnesses(id, application_id, full_name, email, phone, status, invite_token_hash, invite_expires_at, invited_at)` — applicant inserts `id, application_id, full_name, email, phone` and updates `full_name, email, phone` while the case is `draft` and the witness is `pending`; clients can never select `invite_token_hash`;
  - `witness_statements(id, witness_id unique, statement, confirmed_presence, id_last4, ip, user_agent, signed_at)` — insert-only;
  - `public.witness_invite_details(p_token_hash text) returns jsonb` — **service_role only**; returns `{"witness_name","record_title","record_date","city","country_code","venue","applicant_name"}` for a valid (pending, unexpired) invite, else raises `INVITE_INVALID`;
  - `public.confirm_witness(p_token_hash text, p_confirmed boolean, p_statement text, p_id_last4 text, p_ip inet, p_user_agent text) returns public.witnesses` — **service_role only**; `p_confirmed = true` → `verified`, `false` → `declined`; raises `INVITE_INVALID`.
  - Plan 2's `witness-invite` Edge Function sets `invite_token_hash = encode(sha256(token), 'hex')`, `invite_expires_at = now() + 14 days`, `invited_at = now()` using the service role.

- [ ] **Step 1: Write the failing test**

`supabase/tests/database/07_witnesses.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{"full_name":"Applicant A"}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local', '{}');
insert into public.applications (id, applicant_id, category_id, title, country_code, city)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ', 'Astana');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$
  insert into public.witnesses (id, application_id, full_name, email)
  values ('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Witness One', 'w1@test.local'),
         ('50000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'Witness Two', 'w2@test.local')
$$, 'applicant adds witnesses');
select throws_ok($$ select invite_token_hash from public.witnesses $$,
  '42501', null, 'applicant cannot read token hashes');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select count(*)::int from public.witnesses), 0, 'other applicant sees no witnesses');
reset role;

select pg_temp.as_service();
set local role service_role;
select lives_ok($$
  update public.witnesses set invite_token_hash = encode(extensions.digest('tok-1', 'sha256'), 'hex'),
    invite_expires_at = now() + interval '14 days', invited_at = now()
  where id = '50000000-0000-0000-0000-000000000001';
  update public.witnesses set invite_token_hash = encode(extensions.digest('tok-2', 'sha256'), 'hex'),
    invite_expires_at = now() - interval '1 day', invited_at = now() - interval '15 days'
  where id = '50000000-0000-0000-0000-000000000002';
$$, 'system issues invites');
select throws_ok($$ select public.witness_invite_details(encode(extensions.digest('wrong', 'sha256'), 'hex')) $$,
  'P0001', 'INVITE_INVALID', 'unknown token rejected');
select is(public.witness_invite_details(encode(extensions.digest('tok-1', 'sha256'), 'hex')) ->> 'record_title',
  'Most push-ups', 'invite shows limited case details');
select lives_ok($$ select public.confirm_witness(encode(extensions.digest('tok-1', 'sha256'), 'hex'),
  true, 'I counted every push-up', '1234', '203.0.113.7', 'test-agent') $$, 'witness confirms');
select throws_ok($$ select public.confirm_witness(encode(extensions.digest('tok-1', 'sha256'), 'hex'),
  true, 'again', null, null, null) $$, 'P0001', 'INVITE_INVALID', 'invite cannot be reused');
select throws_ok($$ select public.confirm_witness(encode(extensions.digest('tok-2', 'sha256'), 'hex'),
  true, 'late', null, null, null) $$, 'P0001', 'INVITE_INVALID', 'expired invite rejected');
reset role;

select is((select status::text from public.witnesses where id = '50000000-0000-0000-0000-000000000001'),
  'verified', 'witness verified');
select throws_ok($$ update public.witness_statements set statement = 'edited' $$,
  'P0001', 'IMMUTABLE_ROW', 'statements are immutable');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
delete from public.witnesses where id = '50000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.witnesses where id = '50000000-0000-0000-0000-000000000001'), 1,
  'verified witness cannot be removed');
select throws_ok($$ select public.confirm_witness('x', true, 'x', null, null, null) $$,
  '42501', null, 'clients cannot call confirm_witness');
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL in `07_witnesses.test.sql` — `relation "public.witnesses" does not exist`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261004000700_witnesses.sql`:

```sql
create type public.witness_status as enum ('pending', 'verified', 'declined');

create table public.witnesses (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 1 and 200),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text,
  status public.witness_status not null default 'pending',
  invite_token_hash text unique,
  invite_expires_at timestamptz,
  invited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index witnesses_app_idx on public.witnesses (application_id);

create table public.witness_statements (
  id uuid primary key default gen_random_uuid(),
  witness_id uuid not null unique references public.witnesses (id),
  statement text check (char_length(statement) <= 5000),
  confirmed_presence boolean not null,
  id_last4 text check (id_last4 ~ '^[0-9A-Za-z]{1,4}$'),
  ip inet,
  user_agent text,
  signed_at timestamptz not null default now()
);

create trigger witnesses_updated_at before update on public.witnesses
  for each row execute function public.set_updated_at();
create trigger witness_statements_immutable before update or delete on public.witness_statements
  for each row execute function public.forbid_mutation();
create trigger witnesses_audit after insert or update or delete on public.witnesses
  for each row execute function public.audit_row();
create trigger witness_statements_audit after insert on public.witness_statements
  for each row execute function public.audit_row();

create or replace function public.witness_invite_details(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  select jsonb_build_object(
    'witness_name', w.full_name,
    'record_title', a.title,
    'record_date', a.record_date,
    'city', a.city,
    'country_code', a.country_code,
    'venue', a.venue,
    'applicant_name', p.full_name)
  into v
  from public.witnesses w
  join public.applications a on a.id = w.application_id
  left join public.profiles p on p.id = a.applicant_id
  where w.invite_token_hash = p_token_hash
    and w.status = 'pending'
    and w.invite_expires_at > now();
  if v is null then
    raise exception 'INVITE_INVALID' using errcode = 'P0001';
  end if;
  return v;
end $$;

create or replace function public.confirm_witness(
  p_token_hash text, p_confirmed boolean, p_statement text,
  p_id_last4 text, p_ip inet, p_user_agent text
) returns public.witnesses
language plpgsql security definer set search_path = '' as $$
declare
  v_w public.witnesses;
begin
  select * into v_w from public.witnesses
  where invite_token_hash = p_token_hash and status = 'pending' and invite_expires_at > now()
  for update;
  if not found then
    raise exception 'INVITE_INVALID' using errcode = 'P0001';
  end if;

  insert into public.witness_statements (witness_id, statement, confirmed_presence, id_last4, ip, user_agent)
  values (v_w.id, p_statement, p_confirmed, p_id_last4, p_ip, p_user_agent);

  update public.witnesses
  set status = case when p_confirmed then 'verified'::public.witness_status else 'declined'::public.witness_status end
  where id = v_w.id
  returning * into v_w;
  return v_w;
end $$;

revoke execute on function public.witness_invite_details(text),
  public.confirm_witness(text, boolean, text, text, inet, text) from public, anon, authenticated;
grant execute on function public.witness_invite_details(text),
  public.confirm_witness(text, boolean, text, text, inet, text) to service_role;

alter table public.witnesses enable row level security;
alter table public.witness_statements enable row level security;

create policy "read witnesses of readable cases" on public.witnesses
  for select to authenticated using (public.can_read_application(application_id));
create policy "applicant adds witnesses to draft" on public.witnesses
  for insert to authenticated
  with check (status = 'pending' and exists (
    select 1 from public.applications a
    where a.id = application_id and a.applicant_id = auth.uid() and a.status = 'draft'));
create policy "applicant edits pending witnesses in draft" on public.witnesses
  for update to authenticated
  using (status = 'pending' and exists (
    select 1 from public.applications a
    where a.id = application_id and a.applicant_id = auth.uid() and a.status = 'draft'))
  with check (status = 'pending');
create policy "applicant removes pending witnesses in draft" on public.witnesses
  for delete to authenticated
  using (status = 'pending' and exists (
    select 1 from public.applications a
    where a.id = application_id and a.applicant_id = auth.uid() and a.status = 'draft'));

revoke select, insert, update on public.witnesses from anon, authenticated;
grant select (id, application_id, full_name, email, phone, status, invite_expires_at, invited_at, created_at, updated_at)
  on public.witnesses to authenticated;
grant insert (id, application_id, full_name, email, phone) on public.witnesses to authenticated;
grant update (full_name, email, phone) on public.witnesses to authenticated;

create policy "read statements of readable cases" on public.witness_statements
  for select to authenticated
  using (exists (select 1 from public.witnesses w
                 where w.id = witness_id and public.can_read_application(w.application_id)));
revoke insert, update, delete on public.witness_statements from anon, authenticated;
```

Note: `witness_statements.witness_id` has no `on delete cascade`, so a witness with a statement can't be deleted at all — the evidence trail stays intact.

- [ ] **Step 4: Apply and run the tests**

Run: `supabase db reset && supabase test db`
Expected: tests 01–07 ok, `All tests successful.`

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(db): witnesses with hashed invite tokens and immutable statements"
```

---
### Task 8: Payments — one active payment per application, idempotent webhook support

**Files:**
- Create: `supabase/migrations/20261004000800_payments.sql`
- Test: `supabase/tests/database/08_payments.test.sql`

**Interfaces:**
- Consumes: `applications`, `can_read_application()` (Task 4); `organizations`, `has_role()` (Task 2); `record_categories` (Task 1); `audit_row()` (Task 3).
- Produces:
  - enum `payment_status` (`pending`, `paid`, `failed`, `refunded`);
  - `payments(id, application_id, amount, currency, status, stripe_session_id, stripe_payment_intent, receipt_url, failure_reason)` with partial unique index: one row per application where `status in ('pending','paid')`. No client writes.
  - `stripe_events(id text pk, type, received_at)` — no client access.
  - `public.application_fee(p_app uuid) returns table (amount integer, currency char(3))` — callable by the applicant (and service role); organization applications pay `fee_organization`, others `fee_individual`. Raises `APPLICATION_NOT_FOUND` if the caller can't read the case.
  - `public.record_stripe_event(p_event_id text, p_type text) returns boolean` — service_role; `true` the first time an event id is seen, `false` on replays.
  - `public.mark_payment(p_session_id text, p_status public.payment_status, p_payment_intent text default null, p_receipt_url text default null, p_failure_reason text default null) returns public.payments` — service_role; allowed: `pending→paid`, `pending→failed`, `paid→refunded`; same-status call is a no-op (idempotent); otherwise `INVALID_PAYMENT_TRANSITION`; unknown session `PAYMENT_NOT_FOUND`.

- [ ] **Step 1: Write the failing test**

`supabase/tests/database/08_payments.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local'),
  ('00000000-0000-0000-0000-000000000002', 'n@test.local');
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000000002', 'finance');
insert into public.organizations (id, owner_id, name)
values ('60000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Org A');
insert into public.applications (id, applicant_id, category_id, title, organization_id) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Individual attempt', null),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a',
   '20000000-0000-0000-0000-000000000001', 'Org attempt', '60000000-0000-0000-0000-000000000001');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select amount from public.application_fee('30000000-0000-0000-0000-000000000001')), 15000,
  'individual fee');
select is((select amount from public.application_fee('30000000-0000-0000-0000-000000000002')), 50000,
  'organization fee');
select throws_ok($$ insert into public.payments (application_id, amount, currency)
  values ('30000000-0000-0000-0000-000000000001', 1, 'USD') $$, '42501', null, 'clients cannot create payments');
reset role;

select pg_temp.as_service();
set local role service_role;
select lives_ok($$ insert into public.payments (application_id, amount, currency, stripe_session_id)
  values ('30000000-0000-0000-0000-000000000001', 15000, 'USD', 'cs_1') $$, 'system creates pending payment');
select throws_ok($$ insert into public.payments (application_id, amount, currency, stripe_session_id)
  values ('30000000-0000-0000-0000-000000000001', 15000, 'USD', 'cs_2') $$, '23505', null,
  'second pending payment blocked');
select is((public.mark_payment('cs_1', 'paid', 'pi_1', 'https://receipt')).status::text, 'paid', 'payment marked paid');
select is((public.mark_payment('cs_1', 'paid')).status::text, 'paid', 'repeat webhook is a no-op');
select throws_ok($$ insert into public.payments (application_id, amount, currency, stripe_session_id)
  values ('30000000-0000-0000-0000-000000000001', 15000, 'USD', 'cs_3') $$, '23505', null,
  'paid application cannot be charged again');
select throws_ok($$ select public.mark_payment('cs_1', 'failed') $$, 'P0001', 'INVALID_PAYMENT_TRANSITION',
  'paid cannot become failed');
select is(public.record_stripe_event('evt_1', 'checkout.session.completed'), true, 'first event recorded');
select is(public.record_stripe_event('evt_1', 'checkout.session.completed'), false, 'replayed event detected');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select count(*)::int from public.payments), 1, 'applicant sees own payment');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select count(*)::int from public.payments), 0, 'other applicant sees none');
reset role;
select pg_temp.login('00000000-0000-0000-0000-000000000002', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.payments), 1, 'finance sees all payments');
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL in `08_payments.test.sql` — `function public.application_fee(uuid) does not exist`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261004000800_payments.sql`:

```sql
create type public.payment_status as enum ('pending', 'paid', 'failed', 'refunded');

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id),
  amount integer not null check (amount > 0),
  currency char(3) not null,
  status public.payment_status not null default 'pending',
  stripe_session_id text unique,
  stripe_payment_intent text,
  receipt_url text,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index payments_one_active_per_application
  on public.payments (application_id) where status in ('pending', 'paid');

create table public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);

create trigger payments_updated_at before update on public.payments
  for each row execute function public.set_updated_at();
create trigger payments_audit after insert or update or delete on public.payments
  for each row execute function public.audit_row();

create or replace function public.application_fee(p_app uuid)
returns table (amount integer, currency char(3))
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.role() <> 'service_role' and not public.can_read_application(p_app) then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  return query
    select case when a.organization_id is not null then c.fee_organization else c.fee_individual end,
           c.currency
    from public.applications a join public.record_categories c on c.id = a.category_id
    where a.id = p_app;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
end $$;

create or replace function public.record_stripe_event(p_event_id text, p_type text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.stripe_events (id, type) values (p_event_id, p_type) on conflict (id) do nothing;
  return found;
end $$;

create or replace function public.mark_payment(
  p_session_id text, p_status public.payment_status,
  p_payment_intent text default null, p_receipt_url text default null, p_failure_reason text default null
) returns public.payments
language plpgsql security definer set search_path = '' as $$
declare
  v public.payments;
begin
  select * into v from public.payments where stripe_session_id = p_session_id for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = p_status then
    return v;
  end if;
  if not ((v.status = 'pending' and p_status in ('paid', 'failed'))
          or (v.status = 'paid' and p_status = 'refunded')) then
    raise exception 'INVALID_PAYMENT_TRANSITION' using errcode = 'P0001',
      detail = format('%s -> %s', v.status, p_status);
  end if;
  update public.payments set
    status = p_status,
    stripe_payment_intent = coalesce(p_payment_intent, stripe_payment_intent),
    receipt_url = coalesce(p_receipt_url, receipt_url),
    failure_reason = coalesce(p_failure_reason, failure_reason)
  where id = v.id
  returning * into v;
  return v;
end $$;

revoke execute on function public.application_fee(uuid) from public, anon;
grant execute on function public.application_fee(uuid) to authenticated, service_role;
revoke execute on function public.record_stripe_event(text, text),
  public.mark_payment(text, public.payment_status, text, text, text) from public, anon, authenticated;
grant execute on function public.record_stripe_event(text, text),
  public.mark_payment(text, public.payment_status, text, text, text) to service_role;

alter table public.payments enable row level security;
alter table public.stripe_events enable row level security;

create policy "applicant, finance and super admin read payments" on public.payments
  for select to authenticated
  using (
    exists (select 1 from public.applications a where a.id = application_id and a.applicant_id = auth.uid())
    or public.has_role('finance') or public.has_role('super_admin')
  );
revoke insert, update, delete on public.payments from anon, authenticated;
revoke all on public.stripe_events from anon, authenticated;
```

Note: `application_fee` raises `APPLICATION_NOT_FOUND` for the service role when the id is unknown, and for clients who can't read the case — the same error in both cases, so it doesn't leak whether an application exists.

- [ ] **Step 4: Apply and run the tests**

Run: `supabase db reset && supabase test db`
Expected: tests 01–08 ok, `All tests successful.`

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(db): payments with single-active constraint and idempotent webhook helpers"
```

---
### Task 9: Records registry — Record ID allocation, certificates, history, public view

**Files:**
- Create: `supabase/migrations/20261004000900_records.sql`
- Test: `supabase/tests/database/09_records.test.sql`

**Interfaces:**
- Consumes: `applications` (Task 4); `organizations`, `profiles`, `has_role()`, `is_staff()` (Task 2); `settings`, `record_categories` (Task 1); `forbid_mutation()`, `audit_row()`, `log_action()` (Task 3).
- Produces:
  - enum `record_status` (`verified`, `active`, `updated`, `superseded`, `cancelled`);
  - `records(id, record_id, application_id, status, status_changed_at, status_reason, public_title jsonb, public_summary jsonb, holder_name, country_code, category_id, record_date, location, result, published, registered_at)` — `record_id` can never change (`RECORD_ID_IMMUTABLE`); every update snapshots the old row into `record_history`;
  - `certificates(id, certificate_number, record_pk, pdf_path, signature, issued_at, revoked_at)`;
  - `public.allocate_record_id(p_country char(2), p_year integer) returns text` — service_role; format from `settings.record_id_format`, tokens `{YYYY}`, `{CC}` (`XX` if null), `{SEQn}` (zero-padded per year+country counter);
  - `public.allocate_certificate_number(p_year integer) returns text` — service_role; `settings.certificate_number_format`, tokens `{YYYY}`, `{SEQn}`;
  - `public.create_record(p_app uuid) returns public.records` — service_role; requires status `approved` (`RECORD_NOT_APPROVED`); idempotent (returns the existing record);
  - `public.issue_certificate(p_record_pk uuid) returns public.certificates` — service_role; allocates the number; Plan 2's `certificate-generate` then sets `pdf_path` and `signature`;
  - `public.set_record_status(p_record_pk uuid, p_status public.record_status, p_reason text) returns public.records` — super_admin only (`FORBIDDEN`);
  - view `public.public_records(record_id, public_title, public_summary, holder_name, country_code, category_slug, category_name, record_date, location, result, status, status_changed_at, registered_at, certificate_number)` — published records only, readable by `anon`;
  - `public.search_public_records(p_query text) returns setof public.public_records` — exact match on Record ID or certificate number (case-insensitive), or holder name contains; max 20 rows; callable by `anon`.
  - FK `applications.previous_record_id → records.id`.

- [ ] **Step 1: Write the failing test**

`supabase/tests/database/09_records.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{"full_name":"Aigerim Applicant"}'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test.local', '{}');
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-00000000000d', 'super_admin');
insert into public.applications (id, applicant_id, category_id, title, country_code, city, venue,
                                 measurement_value, measurement_unit, record_date, status)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups in one hour', 'KZ', 'Astana', 'Barys Arena',
        2806, 'push-ups', '2026-09-01', 'under_review');

-- allocators
select pg_temp.as_service();
set local role service_role;
select is(public.allocate_record_id('KZ', 2027), 'GBR-WR-2027-KZ-000001', 'first KZ 2027 id');
select is(public.allocate_record_id('KZ', 2027), 'GBR-WR-2027-KZ-000002', 'sequence increments');
select is(public.allocate_record_id('TR', 2027), 'GBR-WR-2027-TR-000001', 'separate sequence per country');
select throws_ok($$ select public.create_record('30000000-0000-0000-0000-000000000001') $$,
  'P0001', 'RECORD_NOT_APPROVED', 'cannot register an unapproved case');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select throws_ok($$ select public.allocate_record_id('KZ', 2027) $$, '42501', null,
  'clients cannot allocate ids');
reset role;

update public.applications set status = 'approved' where id = '30000000-0000-0000-0000-000000000001';

select pg_temp.as_service();
set local role service_role;
select matches((public.create_record('30000000-0000-0000-0000-000000000001')).record_id,
  '^GBR-WR-\d{4}-KZ-\d{6}$', 'record created with formatted id');
select is((select count(*)::int from public.records), 1, 'one record');
select is((public.create_record('30000000-0000-0000-0000-000000000001')).id,
  (select id from public.records), 'create_record is idempotent');
select matches((public.issue_certificate((select id from public.records))).certificate_number,
  '^GBR-C-\d{4}-\d{7}$', 'certificate number allocated');
reset role;

-- public view
set local role anon;
select is((select holder_name from public.public_records), 'Aigerim Applicant', 'anon sees published record');
select isnt((select certificate_number from public.public_records), null, 'public record shows certificate number');
select is((select count(*)::int from public.records), 0, 'anon cannot read the records table directly');
select is((select count(*)::int from public.search_public_records('aigerim')), 1, 'search by holder name');
reset role;

-- immutability and status changes
select throws_ok($$ update public.records set record_id = 'HACKED' $$, 'P0001', 'RECORD_ID_IMMUTABLE',
  'record id never changes');
select pg_temp.login('00000000-0000-0000-0000-00000000000d', 'aal2');
set local role authenticated;
select lives_ok($$ select public.set_record_status((select id from public.records), 'cancelled', 'Evidence found falsified') $$,
  'super admin cancels record');
reset role;
select is((select status::text from public.public_records), 'cancelled', 'public view shows cancelled status');

-- configurable format
update public.settings set value = '"X-{YYYY}-{SEQ4}"' where key = 'record_id_format';
select pg_temp.as_service();
set local role service_role;
select is(public.allocate_record_id('KZ', 2027), 'X-2027-0003', 'format comes from settings');
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL in `09_records.test.sql` — `function public.allocate_record_id(...) does not exist`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261004000900_records.sql`:

```sql
create type public.record_status as enum ('verified', 'active', 'updated', 'superseded', 'cancelled');

create table public.records (
  id uuid primary key default gen_random_uuid(),
  record_id text not null unique,
  application_id uuid not null unique references public.applications (id),
  status public.record_status not null default 'verified',
  status_changed_at timestamptz not null default now(),
  status_reason text,
  public_title jsonb not null,
  public_summary jsonb not null default '{}'::jsonb,
  holder_name text not null,
  country_code char(2) references public.countries (code),
  category_id uuid references public.record_categories (id),
  record_date date,
  location text,
  result text,
  published boolean not null default true,
  registered_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.applications
  add constraint applications_previous_record_fk
  foreign key (previous_record_id) references public.records (id);

create table public.record_history (
  id bigint generated always as identity primary key,
  record_pk uuid not null references public.records (id),
  snapshot jsonb not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create trigger record_history_immutable before update or delete on public.record_history
  for each row execute function public.forbid_mutation();

create table public.certificates (
  id uuid primary key default gen_random_uuid(),
  certificate_number text not null unique,
  record_pk uuid not null references public.records (id),
  pdf_path text,
  signature text,
  issued_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table public.record_id_counters (
  year integer not null,
  country_code text not null,
  last_value integer not null,
  primary key (year, country_code)
);
create table public.certificate_counters (
  year integer primary key,
  last_value integer not null
);

create or replace function public.records_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.record_id <> old.record_id then
    raise exception 'RECORD_ID_IMMUTABLE' using errcode = 'P0001';
  end if;
  if new.status is distinct from old.status then
    new.status_changed_at := now();
  end if;
  new.updated_at := now();
  insert into public.record_history (record_pk, snapshot, changed_by)
  values (old.id, to_jsonb(old), auth.uid());
  return new;
end $$;
create trigger records_guard before update on public.records
  for each row execute function public.records_guard();
create trigger records_audit after insert or update or delete on public.records
  for each row execute function public.audit_row();
create trigger certificates_audit after insert or update or delete on public.certificates
  for each row execute function public.audit_row();

-- Format helper: replaces {YYYY}, {CC} and {SEQn}
create or replace function public.format_identifier(p_fmt text, p_year integer, p_cc text, p_seq integer)
returns text language plpgsql immutable as $$
declare
  v_digits integer := coalesce((regexp_match(p_fmt, '\{SEQ(\d+)\}'))[1]::integer, 6);
  v text := p_fmt;
begin
  v := replace(v, '{YYYY}', p_year::text);
  v := replace(v, '{CC}', coalesce(p_cc, 'XX'));
  v := regexp_replace(v, '\{SEQ\d+\}', lpad(p_seq::text, v_digits, '0'));
  return v;
end $$;

create or replace function public.allocate_record_id(p_country char(2), p_year integer) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_cc text := coalesce(p_country, 'XX');
  v_seq integer;
  v_fmt text;
begin
  insert into public.record_id_counters (year, country_code, last_value) values (p_year, v_cc, 1)
  on conflict (year, country_code) do update set last_value = public.record_id_counters.last_value + 1
  returning last_value into v_seq;
  select value #>> '{}' into v_fmt from public.settings where key = 'record_id_format';
  return public.format_identifier(coalesce(v_fmt, 'GBR-WR-{YYYY}-{CC}-{SEQ6}'), p_year, v_cc, v_seq);
end $$;

create or replace function public.allocate_certificate_number(p_year integer) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_seq integer;
  v_fmt text;
begin
  insert into public.certificate_counters (year, last_value) values (p_year, 1)
  on conflict (year) do update set last_value = public.certificate_counters.last_value + 1
  returning last_value into v_seq;
  select value #>> '{}' into v_fmt from public.settings where key = 'certificate_number_format';
  return public.format_identifier(coalesce(v_fmt, 'GBR-C-{YYYY}-{SEQ7}'), p_year, null, v_seq);
end $$;

create or replace function public.create_record(p_app uuid) returns public.records
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications;
  v_rec public.records;
  v_holder text;
begin
  select * into v_rec from public.records where application_id = p_app;
  if found then
    return v_rec;
  end if;

  select * into v_app from public.applications where id = p_app for update;
  if not found or v_app.status <> 'approved' then
    raise exception 'RECORD_NOT_APPROVED' using errcode = 'P0001';
  end if;

  if v_app.organization_id is not null then
    select o.name into v_holder from public.organizations o where o.id = v_app.organization_id;
  else
    select p.full_name into v_holder from public.profiles p where p.id = v_app.applicant_id;
  end if;

  insert into public.records (record_id, application_id, public_title, holder_name, country_code,
                              category_id, record_date, location, result)
  values (
    public.allocate_record_id(v_app.country_code, extract(year from now())::integer),
    p_app,
    jsonb_build_object('original', v_app.title),
    coalesce(v_holder, 'Unknown'),
    v_app.country_code,
    v_app.category_id,
    v_app.record_date,
    nullif(concat_ws(', ', v_app.venue, v_app.city, v_app.country_code), ''),
    nullif(concat_ws(' ', v_app.measurement_value::text, v_app.measurement_unit), '')
  )
  returning * into v_rec;

  perform public.log_action('create_record', 'records', v_rec.id::text, null,
    jsonb_build_object('record_id', v_rec.record_id, 'application_id', p_app));
  return v_rec;
end $$;

create or replace function public.issue_certificate(p_record_pk uuid) returns public.certificates
language plpgsql security definer set search_path = '' as $$
declare
  v public.certificates;
begin
  if not exists (select 1 from public.records where id = p_record_pk) then
    raise exception 'RECORD_NOT_FOUND' using errcode = 'P0002';
  end if;
  insert into public.certificates (certificate_number, record_pk)
  values (public.allocate_certificate_number(extract(year from now())::integer), p_record_pk)
  returning * into v;
  return v;
end $$;

create or replace function public.set_record_status(
  p_record_pk uuid, p_status public.record_status, p_reason text
) returns public.records
language plpgsql security definer set search_path = '' as $$
declare
  v public.records;
begin
  if not public.has_role('super_admin') then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  update public.records set status = p_status, status_reason = p_reason
  where id = p_record_pk returning * into v;
  if not found then
    raise exception 'RECORD_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform public.log_action('set_record_status', 'records', p_record_pk::text, p_reason,
    jsonb_build_object('status', p_status));
  return v;
end $$;

revoke execute on function public.allocate_record_id(char, integer), public.allocate_certificate_number(integer),
  public.create_record(uuid), public.issue_certificate(uuid) from public, anon, authenticated;
grant execute on function public.allocate_record_id(char, integer), public.allocate_certificate_number(integer),
  public.create_record(uuid), public.issue_certificate(uuid) to service_role;
revoke execute on function public.set_record_status(uuid, public.record_status, text) from public, anon;
grant execute on function public.set_record_status(uuid, public.record_status, text) to authenticated;

alter table public.records enable row level security;
alter table public.record_history enable row level security;
alter table public.certificates enable row level security;
alter table public.record_id_counters enable row level security;
alter table public.certificate_counters enable row level security;

create policy "staff or owner read records" on public.records
  for select to authenticated
  using (public.is_staff() or exists (
    select 1 from public.applications a where a.id = application_id and a.applicant_id = auth.uid()));
create policy "staff read record history" on public.record_history
  for select to authenticated using (public.is_staff());
create policy "staff or owner read certificates" on public.certificates
  for select to authenticated
  using (public.is_staff() or exists (
    select 1 from public.records r join public.applications a on a.id = r.application_id
    where r.id = record_pk and a.applicant_id = auth.uid()));
revoke insert, update, delete on public.records, public.record_history, public.certificates,
  public.record_id_counters, public.certificate_counters from anon, authenticated;

-- Public registry: runs with the view owner's rights, exposes only public columns of published records
create view public.public_records with (security_invoker = false) as
  select r.record_id, r.public_title, r.public_summary, r.holder_name, r.country_code,
         c.slug as category_slug, c.name as category_name,
         r.record_date, r.location, r.result, r.status, r.status_changed_at, r.registered_at,
         cert.certificate_number
  from public.records r
  left join public.record_categories c on c.id = r.category_id
  left join lateral (
    select ce.certificate_number from public.certificates ce
    where ce.record_pk = r.id and ce.revoked_at is null
    order by ce.issued_at desc limit 1
  ) cert on true
  where r.published;
revoke all on public.public_records from anon, authenticated;
grant select on public.public_records to anon, authenticated;

create or replace function public.search_public_records(p_query text)
returns setof public.public_records
language sql stable as $$
  select * from public.public_records pr
  where upper(pr.record_id) = upper(trim(p_query))
     or upper(pr.certificate_number) = upper(trim(p_query))
     or (char_length(trim(p_query)) >= 3 and pr.holder_name ilike '%' || trim(p_query) || '%')
  order by pr.registered_at desc
  limit 20;
$$;
grant execute on function public.search_public_records(text) to anon, authenticated;
```

- [ ] **Step 4: Apply and run the tests**

Run: `supabase db reset && supabase test db`
Expected: tests 01–09 ok, `All tests successful.`

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(db): records registry, configurable IDs, certificates and public view"
```

---
### Task 10: Review workflow — evidence requests, expert reviews, committee votes, messages, notifications, appeals

**Files:**
- Create: `supabase/migrations/20261004001000_review.sql`
- Test: `supabase/tests/database/10_review.test.sql`

**Interfaces:**
- Consumes: `applications`, `can_read_application()`, `can_review_application()` (Task 4); `transition_application()` (Task 5); `has_role()` (Task 2); `forbid_mutation()`, `audit_row()`, `log_action()` (Task 3).
- Produces:
  - enums `review_recommendation` (`approve`, `reject`, `committee`), `committee_vote` (`approve`, `reject`, `abstain`);
  - `evidence_requests(id, application_id, requested_by, message, due_at, resolved_at, created_at)` — open requests are resolved automatically when the case goes `additional_evidence → under_review`;
  - `expert_reviews(id, application_id, expert_id, assessment, recommendation, created_at)` — insert-only;
  - `committee_reviews(id, application_id, member_id, vote, comment, created_at)` — one vote per member per case; committee members insert while the case is `committee_review`;
  - `messages(id, application_id, sender_id, body, created_at, read_at)` — anyone who can read the case can post and read; recipients set `read_at`;
  - `notifications(id, user_id, type, payload, created_at, read_at)` — owner reads and sets `read_at`; written by triggers/service role only. Every application status change inserts `type = 'status_changed'`, `payload = {"application_id", "from", "to"}` for the applicant. Plan 2 sends the matching emails from this table.
  - `appeals(id, application_id, reason, status, created_at)` — applicant inserts for own `rejected` case (UI in phase 2);
  - `public.request_additional_evidence(p_app uuid, p_message text, p_due_at timestamptz default null) returns public.evidence_requests` — via `transition_application(... 'additional_evidence')`, so the same role rules apply;
  - `public.submit_expert_review(p_app uuid, p_assessment text, p_recommendation public.review_recommendation) returns public.expert_reviews` — assigned expert (aal2) on an `under_review` case, else `FORBIDDEN`; `committee` recommendation also moves the case to `committee_review`.

- [ ] **Step 1: Write the failing test**

`supabase/tests/database/10_review.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local'),
  ('00000000-0000-0000-0000-00000000000f', 'f@test.local'),
  ('00000000-0000-0000-0000-00000000000c', 'c@test.local');
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', 'expert'),
  ('00000000-0000-0000-0000-00000000000f', 'expert'),
  ('00000000-0000-0000-0000-00000000000c', 'committee');
insert into public.applications (id, applicant_id, category_id, title, country_code, status, assigned_expert_id)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ', 'under_review',
        '00000000-0000-0000-0000-00000000000e');

-- expert requests more evidence
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select lives_ok($$ select public.request_additional_evidence('30000000-0000-0000-0000-000000000001',
  'Please upload the uncut video', now() + interval '14 days') $$, 'expert requests evidence');
reset role;
select is((select status::text from public.applications where id = '30000000-0000-0000-0000-000000000001'),
  'additional_evidence', 'case waits for evidence');
select is((select count(*)::int from public.evidence_requests where resolved_at is null), 1, 'open request exists');
select is((select count(*)::int from public.notifications
           where user_id = '00000000-0000-0000-0000-00000000000a' and type = 'status_changed'
             and payload ->> 'to' = 'additional_evidence'), 1, 'applicant notified');

-- messaging
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ insert into public.messages (application_id, body)
  values ('30000000-0000-0000-0000-000000000001', 'Uploading now') $$, 'applicant writes message');
select throws_ok($$ insert into public.notifications (user_id, type) values (auth.uid(), 'fake') $$,
  '42501', null, 'clients cannot create notifications');
select lives_ok($$ update public.notifications set read_at = now() where user_id = auth.uid() $$,
  'applicant marks notifications read');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.messages), 1, 'assigned expert reads messages');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select is((select count(*)::int from public.messages), 0, 'outsider reads nothing');
reset role;

-- applicant returns the case; request resolved
select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$ select public.transition_application('30000000-0000-0000-0000-000000000001', 'under_review') $$,
  'applicant returns case after uploading');
reset role;
select is((select count(*)::int from public.evidence_requests where resolved_at is null), 0, 'request resolved');

-- unassigned expert cannot review; assigned expert refers to committee
select pg_temp.login('00000000-0000-0000-0000-00000000000f', 'aal2');
set local role authenticated;
select throws_ok($$ select public.submit_expert_review('30000000-0000-0000-0000-000000000001', 'x', 'approve') $$,
  'P0001', 'FORBIDDEN', 'unassigned expert cannot review');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000e', 'aal2');
set local role authenticated;
select lives_ok($$ select public.submit_expert_review('30000000-0000-0000-0000-000000000001',
  'Evidence consistent; result exceeds previous best.', 'committee') $$, 'expert refers to committee');
reset role;
select throws_ok($$ update public.expert_reviews set recommendation = 'reject' $$,
  'P0001', 'IMMUTABLE_ROW', 'expert reviews are immutable');

-- committee votes once
select pg_temp.login('00000000-0000-0000-0000-00000000000c', 'aal2');
set local role authenticated;
select lives_ok($$ insert into public.committee_reviews (application_id, vote, comment)
  values ('30000000-0000-0000-0000-000000000001', 'approve', 'Agree') $$, 'committee member votes');
reset role;

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL in `10_review.test.sql` — `function public.request_additional_evidence(...) does not exist`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261004001000_review.sql`:

```sql
create type public.review_recommendation as enum ('approve', 'reject', 'committee');
create type public.committee_vote as enum ('approve', 'reject', 'abstain');

create table public.evidence_requests (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete cascade,
  requested_by uuid not null references auth.users (id),
  message text not null check (char_length(message) between 1 and 5000),
  due_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.expert_reviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id),
  expert_id uuid not null references auth.users (id),
  assessment text not null check (char_length(assessment) between 1 and 20000),
  recommendation public.review_recommendation not null,
  created_at timestamptz not null default now()
);
create trigger expert_reviews_immutable before update or delete on public.expert_reviews
  for each row execute function public.forbid_mutation();

create table public.committee_reviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id),
  member_id uuid not null default auth.uid() references auth.users (id),
  vote public.committee_vote not null,
  comment text check (char_length(comment) <= 5000),
  created_at timestamptz not null default now(),
  unique (application_id, member_id)
);
create trigger committee_reviews_immutable before update or delete on public.committee_reviews
  for each row execute function public.forbid_mutation();

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete cascade,
  sender_id uuid not null default auth.uid() references auth.users (id),
  body text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index messages_app_idx on public.messages (application_id, created_at);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

create table public.appeals (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id),
  reason text not null check (char_length(reason) between 1 and 10000),
  status text not null default 'open' check (status in ('open', 'accepted', 'dismissed')),
  created_at timestamptz not null default now()
);

create trigger evidence_requests_audit after insert or update on public.evidence_requests
  for each row execute function public.audit_row();
create trigger expert_reviews_audit after insert on public.expert_reviews
  for each row execute function public.audit_row();
create trigger committee_reviews_audit after insert on public.committee_reviews
  for each row execute function public.audit_row();
create trigger messages_audit after insert on public.messages
  for each row execute function public.audit_row();
create trigger appeals_audit after insert or update on public.appeals
  for each row execute function public.audit_row();

-- Status change side effects: notify applicant, resolve evidence requests
create or replace function public.applications_status_effects() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, type, payload)
  values (new.applicant_id, 'status_changed',
          jsonb_build_object('application_id', new.id, 'from', old.status, 'to', new.status));
  if old.status = 'additional_evidence' and new.status = 'under_review' then
    update public.evidence_requests set resolved_at = now()
    where application_id = new.id and resolved_at is null;
  end if;
  return null;
end $$;
create trigger applications_status_effects after update of status on public.applications
  for each row when (old.status is distinct from new.status)
  execute function public.applications_status_effects();

create or replace function public.request_additional_evidence(
  p_app uuid, p_message text, p_due_at timestamptz default null
) returns public.evidence_requests
language plpgsql security definer set search_path = '' as $$
declare
  v public.evidence_requests;
begin
  perform public.transition_application(p_app, 'additional_evidence', p_message);
  insert into public.evidence_requests (application_id, requested_by, message, due_at)
  values (p_app, auth.uid(), p_message, p_due_at)
  returning * into v;
  return v;
end $$;

create or replace function public.submit_expert_review(
  p_app uuid, p_assessment text, p_recommendation public.review_recommendation
) returns public.expert_reviews
language plpgsql security definer set search_path = '' as $$
declare
  v public.expert_reviews;
begin
  if not (public.has_role('expert') and exists (
            select 1 from public.applications a
            where a.id = p_app and a.assigned_expert_id = auth.uid() and a.status = 'under_review')) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  insert into public.expert_reviews (application_id, expert_id, assessment, recommendation)
  values (p_app, auth.uid(), p_assessment, p_recommendation)
  returning * into v;
  if p_recommendation = 'committee' then
    perform public.transition_application(p_app, 'committee_review', 'Referred by expert');
  end if;
  return v;
end $$;

revoke execute on function public.request_additional_evidence(uuid, text, timestamptz),
  public.submit_expert_review(uuid, text, public.review_recommendation) from public, anon;
grant execute on function public.request_additional_evidence(uuid, text, timestamptz),
  public.submit_expert_review(uuid, text, public.review_recommendation) to authenticated;

alter table public.evidence_requests enable row level security;
alter table public.expert_reviews enable row level security;
alter table public.committee_reviews enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;
alter table public.appeals enable row level security;

create policy "read evidence requests of readable cases" on public.evidence_requests
  for select to authenticated using (public.can_read_application(application_id));
create policy "reviewers read expert reviews" on public.expert_reviews
  for select to authenticated using (public.can_review_application(application_id));
create policy "reviewers read committee reviews" on public.committee_reviews
  for select to authenticated using (public.can_review_application(application_id));
create policy "committee votes on referred cases" on public.committee_reviews
  for insert to authenticated
  with check (member_id = auth.uid() and public.has_role('committee') and exists (
    select 1 from public.applications a where a.id = application_id and a.status = 'committee_review'));

create policy "read messages of readable cases" on public.messages
  for select to authenticated using (public.can_read_application(application_id));
create policy "post messages on readable cases" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.can_read_application(application_id));
create policy "recipients mark messages read" on public.messages
  for update to authenticated
  using (sender_id <> auth.uid() and public.can_read_application(application_id));

create policy "own notifications" on public.notifications
  for select to authenticated using (user_id = auth.uid());
create policy "mark own notifications read" on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "read appeals of readable cases" on public.appeals
  for select to authenticated using (public.can_read_application(application_id));
create policy "applicant appeals own rejected case" on public.appeals
  for insert to authenticated
  with check (status = 'open' and exists (
    select 1 from public.applications a
    where a.id = application_id and a.applicant_id = auth.uid() and a.status = 'rejected'));

revoke insert, update, delete on public.evidence_requests, public.expert_reviews,
  public.notifications from anon, authenticated;
revoke update, delete on public.committee_reviews, public.appeals from anon, authenticated;
revoke insert, update, delete on public.messages from anon, authenticated;
grant insert (application_id, vote, comment) on public.committee_reviews to authenticated;
grant insert (application_id, reason) on public.appeals to authenticated;
grant insert (application_id, body) on public.messages to authenticated;
grant update (read_at) on public.messages to authenticated;
grant update (read_at) on public.notifications to authenticated;
```

- [ ] **Step 4: Apply and run the tests**

Run: `supabase db reset && supabase test db`
Expected: tests 01–10 ok, `All tests successful.`

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(db): review workflow, messaging and status notifications"
```

---
### Task 11: Full verification, security lint, generated types

**Files:**
- Create: `shared/database.types.ts` (generated)
- Modify: `README.md` (add "Generated types" section)
- Create: `package.json` (root, scripts only)

**Interfaces:**
- Consumes: all migrations (Tasks 1–10).
- Produces: `shared/database.types.ts` exporting the `Database` type, which Plans 2 and 3 import (`import type { Database } from '../shared/database.types'`); root npm scripts `db:reset`, `db:test`, `db:lint`, `db:types`.

- [ ] **Step 1: Add root `package.json` with scripts**

```json
{
  "name": "gbr",
  "private": true,
  "scripts": {
    "db:reset": "supabase db reset",
    "db:test": "supabase test db",
    "db:lint": "supabase db lint --level warning",
    "db:types": "supabase gen types typescript --local --schema public > shared/database.types.ts"
  }
}
```

- [ ] **Step 2: Run the whole suite from a clean database**

Run: `npm run db:reset && npm run db:test`
Expected: `01_reference` … `10_review` all `ok`, `All tests successful.`, `Result: PASS`.

- [ ] **Step 3: Run the Postgres linter**

Run: `npm run db:lint`
Expected: no errors. A warning about `public_records` being a security-definer view is expected and intentional (it is the only public window onto `records` and exposes public columns of published rows only). Any other warning: fix it in a **new** migration `supabase/migrations/20261004001100_lint_fixes.sql`, then re-run Steps 2–3.

- [ ] **Step 4: Generate TypeScript types**

Run: `mkdir -p shared && npm run db:types`
Expected: `shared/database.types.ts` exists and contains `applications`, `evidence_files`, `public_records`, `transition_application`:

```bash
grep -c -E "applications:|evidence_files:|public_records:|transition_application:" shared/database.types.ts
```

Expected output: `4` or more.

- [ ] **Step 5: Document in README**

Append to `README.md`:

````markdown
## Generated types

After any migration change:

```bash
npm run db:types
```

This rewrites `shared/database.types.ts`, used by Edge Functions and the mobile app.

## Database rules worth knowing

- Clients never change `applications.status`; call `transition_application(app, to, reason)`.
- `audit_log`, `evidence_versions`, `witness_statements`, `record_history`, `expert_reviews`, `committee_reviews` are insert-only.
- Staff roles only work with MFA (`aal2`).
- Placeholder categories, fees and rules are in `supabase/seed.sql` — replace with GBR's official data before launch.
````

- [ ] **Step 6: Commit**

```bash
git add package.json shared README.md supabase && git commit -m "chore(db): scripts, lint pass and generated types"
```

---

## What comes next (not in this plan)

- **Plan 2 — Edge Functions** (written after this plan lands, against `shared/database.types.ts`): `precheck` (incl. duplicate detection), `evidence-finalize`, `payment-create-checkout`, `stripe-webhook`, `witness-invite`, `witness-confirm`, `decide`, `certificate-generate`, `verify` (rate-limited), `notify` (emails from `notifications`), `account-delete`.
- **Plan 3 — Mobile app** (Expo): public registry/verify/QR, auth, 13-step wizard, evidence upload, witnesses, payments, certificates, messages, staff mode.
- **Plan 4 — Store release**: EAS build profiles, app icons/splash, store listings RU/EN, privacy labels, review notes, demo accounts, submission.
