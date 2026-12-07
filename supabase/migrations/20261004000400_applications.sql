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
  holder_name text,                   -- server-only snapshot taken on submit (organization or applicant name)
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

-- Who may change evidence status / comment: super admin, or the assigned expert while the case is open
-- for review. Country officers and committee members stay read-only.
create or replace function public.can_assess_application(p_app uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.applications a
    where a.id = p_app and (
      public.has_role('super_admin')
      or (public.has_role('expert') and a.assigned_expert_id = auth.uid()
          and a.status in ('under_review', 'additional_evidence'))
    ));
$$;

revoke execute on function public.can_review_application(uuid), public.can_read_application(uuid),
  public.applicant_can_edit_evidence(uuid), public.can_assess_application(uuid) from public, anon;
grant execute on function public.can_review_application(uuid), public.can_read_application(uuid),
  public.applicant_can_edit_evidence(uuid), public.can_assess_application(uuid) to authenticated, service_role;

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

-- Staff see profiles / organizations only of cases they may review; super admin sees all.
create policy "own profile, reviewed applicants, super admin" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.has_role('super_admin') or exists (
    select 1 from public.applications a
    where a.applicant_id = profiles.id and public.can_review_application(a.id)));

create policy "own organizations, reviewed cases, super admin" on public.organizations
  for select to authenticated
  using (owner_id = auth.uid() or public.has_role('super_admin') or exists (
    select 1 from public.applications a
    where a.organization_id = organizations.id and public.can_review_application(a.id)));

-- An organization used by a submitted (non-draft) application is frozen.
-- SECURITY DEFINER so the check sees every application regardless of the caller's RLS.
create or replace function public.organization_in_use(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.applications a where a.organization_id = p_org and a.status <> 'draft');
$$;
revoke execute on function public.organization_in_use(uuid) from public, anon;
grant execute on function public.organization_in_use(uuid) to authenticated, service_role;

create policy "update own organization while unused" on public.organizations
  for update to authenticated
  using (owner_id = auth.uid() and not public.organization_in_use(id))
  with check (owner_id = auth.uid() and not public.organization_in_use(id));
