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
