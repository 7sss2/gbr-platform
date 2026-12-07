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

-- profiles SELECT policy references applications: defined in 20261004000400_applications.sql
create policy "update own profile" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

revoke insert, delete, update on public.profiles from anon, authenticated;
grant update (full_name, country_code, locale, phone, applicant_type) on public.profiles to authenticated;

-- organizations SELECT/UPDATE policies reference applications: defined in 20261004000400_applications.sql
create policy "create own organization" on public.organizations
  for insert to authenticated with check (owner_id = auth.uid());

create policy "see own roles, super admin sees all" on public.staff_roles
  for select to authenticated using (user_id = auth.uid() or public.has_role('super_admin'));
create policy "super admin manages roles" on public.staff_roles
  for all to authenticated using (public.has_role('super_admin')) with check (public.has_role('super_admin'));
