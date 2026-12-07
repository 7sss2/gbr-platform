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
create trigger record_history_no_truncate before truncate on public.record_history
  for each statement execute function public.forbid_mutation();

create table public.certificates (
  id uuid primary key default gen_random_uuid(),
  certificate_number text not null unique,
  record_pk uuid not null references public.records (id),
  pdf_path text,
  signature text,
  issued_at timestamptz not null default now(),
  revoked_at timestamptz
);

create unique index certificates_one_active_per_record on public.certificates (record_pk)
  where revoked_at is null;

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
create trigger records_no_delete before delete on public.records
  for each row execute function public.forbid_mutation();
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
  v := regexp_replace(v, '\{SEQ\d+\}', lpad(p_seq::text, greatest(v_digits, length(p_seq::text)), '0'));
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
  v_fmt := coalesce(v_fmt, 'GBR-WR-{YYYY}-{CC}-{SEQ6}');
  if position('{YYYY}' in v_fmt) = 0 or position('{CC}' in v_fmt) = 0 or v_fmt !~ '\{SEQ\d+\}' then
    raise exception 'INVALID_ID_FORMAT' using errcode = 'P0001';
  end if;
  return public.format_identifier(v_fmt, p_year, v_cc, v_seq);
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
  v_fmt := coalesce(v_fmt, 'GBR-C-{YYYY}-{SEQ7}');
  if position('{YYYY}' in v_fmt) = 0 or v_fmt !~ '\{SEQ\d+\}' then
    raise exception 'INVALID_ID_FORMAT' using errcode = 'P0001';
  end if;
  return public.format_identifier(v_fmt, p_year, null, v_seq);
end $$;

create or replace function public.create_record(p_app uuid) returns public.records
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications;
  v_rec public.records;
  v_locale text;
begin
  select * into v_rec from public.records where application_id = p_app;
  if found then
    return v_rec;
  end if;

  select * into v_app from public.applications where id = p_app for update;
  if not found then
    raise exception 'RECORD_NOT_APPROVED' using errcode = 'P0001';
  end if;
  -- re-check under the lock: a concurrent call may have registered it meanwhile
  select * into v_rec from public.records where application_id = p_app;
  if found then
    return v_rec;
  end if;
  if v_app.status <> 'approved' then
    raise exception 'RECORD_NOT_APPROVED' using errcode = 'P0001';
  end if;

  -- holder name is the snapshot taken on submit (transition_application)
  if v_app.holder_name is null or btrim(v_app.holder_name) = '' then
    raise exception 'HOLDER_NAME_REQUIRED' using errcode = 'P0001';
  end if;
  select p.locale into v_locale from public.profiles p where p.id = v_app.applicant_id;

  insert into public.records (record_id, application_id, public_title, holder_name, country_code,
                              category_id, record_date, location, result)
  values (
    public.allocate_record_id(v_app.country_code, extract(year from now())::integer),
    p_app,
    jsonb_build_object(coalesce(v_locale, 'en'), v_app.title),
    v_app.holder_name,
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
  perform 1 from public.records where id = p_record_pk for update;
  if not found then
    raise exception 'RECORD_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v from public.certificates where record_pk = p_record_pk and revoked_at is null;
  if found then
    return v;
  end if;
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
revoke truncate on public.records, public.record_history, public.certificates,
  public.record_id_counters, public.certificate_counters from anon, authenticated, service_role;

-- Public registry: runs with the view owner's rights, exposes only public columns of published records
create view public.public_records with (security_invoker = false, security_barrier = true) as
  select r.id, r.record_id, r.public_title, r.public_summary, r.holder_name, r.country_code,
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
