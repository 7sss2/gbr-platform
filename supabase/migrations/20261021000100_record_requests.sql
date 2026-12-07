-- Simple record requests: six fields from an applicant, reviewed by a super admin.
-- A request is NOT an official or registered record.
create type public.request_status as enum ('unseen', 'in_review', 'accepted', 'rejected');

create table public.record_requests (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references auth.users (id),
  first_name text not null,
  last_name text not null,
  age integer not null,
  phone text not null,
  email text not null,
  description text not null,
  status public.request_status not null default 'unseen',
  staff_note text,
  inbox_emailed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  anonymised_at timestamptz,
  constraint record_requests_first_name_check check (char_length(first_name) between 1 and 100),
  constraint record_requests_last_name_check check (char_length(last_name) between 1 and 100),
  constraint record_requests_age_check check (age between 1 and 120),
  constraint record_requests_phone_check check (
    phone ~ '^[0-9 +()-]{7,20}$' and char_length(regexp_replace(phone, '[^0-9]', '', 'g')) >= 7),
  constraint record_requests_email_check check (
    char_length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  constraint record_requests_description_check check (char_length(description) between 20 and 2000)
);
create index record_requests_applicant_idx on public.record_requests (applicant_id, created_at desc);
create index record_requests_status_idx on public.record_requests (status, created_at desc);

create trigger record_requests_updated_at before update on public.record_requests
  for each row execute function public.set_updated_at();
create trigger record_requests_audit after insert or update on public.record_requests
  for each row execute function public.audit_row();

alter table public.record_requests enable row level security;
create policy "read own or all as admin" on public.record_requests
  for select to authenticated
  using (applicant_id = (select auth.uid()) or public.has_role('super_admin'));
revoke all on public.record_requests from anon;
revoke insert, update, delete, truncate on public.record_requests from authenticated;

-- Status change notifies the applicant; shared by open and set functions
create or replace function public.record_requests_status_effects() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, type, payload)
  values (new.applicant_id, 'request_status_changed',
          jsonb_build_object('request_id', new.id, 'from', old.status, 'to', new.status));
  return null;
end $$;
create trigger record_requests_status_effects after update of status on public.record_requests
  for each row when (old.status is distinct from new.status)
  execute function public.record_requests_status_effects();

create or replace function public.submit_record_request(
  p_first_name text, p_last_name text, p_age integer, p_phone text, p_email text, p_description text
) returns public.record_requests
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_first text := btrim(coalesce(p_first_name, ''));
  v_last text := btrim(coalesce(p_last_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_email text := btrim(coalesce(p_email, ''));
  v_desc text := btrim(coalesce(p_description, ''));
  v public.record_requests;
begin
  if v_uid is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if char_length(v_first) not between 1 and 100 then
    raise exception 'INVALID_FIRST_NAME' using errcode = '22023';
  end if;
  if char_length(v_last) not between 1 and 100 then
    raise exception 'INVALID_LAST_NAME' using errcode = '22023';
  end if;
  if p_age is null or p_age not between 1 and 120 then
    raise exception 'INVALID_AGE' using errcode = '22023';
  end if;
  if v_phone !~ '^[0-9 +()-]{7,20}$'
     or char_length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 7 then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;
  if char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'INVALID_EMAIL' using errcode = '22023';
  end if;
  if char_length(v_desc) not between 20 and 2000 then
    raise exception 'INVALID_DESCRIPTION' using errcode = '22023';
  end if;

  if not public.hit_rate_limit('record_request:' || v_uid, 5, 86400) then
    raise exception 'RATE_LIMITED' using errcode = 'P0001';
  end if;

  insert into public.record_requests (applicant_id, first_name, last_name, age, phone, email, description)
  values (v_uid, v_first, v_last, p_age, v_phone, v_email, v_desc)
  returning * into v;

  insert into public.notifications (user_id, type, payload)
  values (v_uid, 'request_received', jsonb_build_object('request_id', v.id));
  insert into public.notifications (user_id, type, payload)
  select s.user_id, 'request_new', jsonb_build_object('request_id', v.id)
  from public.staff_roles s where s.role = 'super_admin';
  return v;
end $$;

create or replace function public.open_record_request(p_id uuid) returns public.record_requests
language plpgsql security definer set search_path = '' as $$
declare
  v public.record_requests;
begin
  if not public.has_role('super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update public.record_requests set status = 'in_review'
  where id = p_id and status = 'unseen'
  returning * into v;
  if not found then
    select * into v from public.record_requests where id = p_id;
    if not found then
      raise exception 'NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;
  return v;
end $$;

create or replace function public.set_record_request_status(
  p_id uuid, p_status public.request_status, p_note text default null
) returns public.record_requests
language plpgsql security definer set search_path = '' as $$
declare
  v public.record_requests;
  v_note text := nullif(btrim(p_note), '');
begin
  if not public.has_role('super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_status = 'unseen' then
    raise exception 'INVALID_STATUS' using errcode = '22023';
  end if;
  select * into v from public.record_requests where id = p_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = p_status and (p_note is null or v_note is not distinct from v.staff_note) then
    return v;
  end if;
  update public.record_requests
  set status = p_status, staff_note = case when p_note is null then staff_note else v_note end
  where id = p_id
  returning * into v;
  return v;
end $$;

revoke execute on function public.submit_record_request(text, text, integer, text, text, text),
  public.open_record_request(uuid),
  public.set_record_request_status(uuid, public.request_status, text) from public, anon;
grant execute on function public.submit_record_request(text, text, integer, text, text, text),
  public.open_record_request(uuid),
  public.set_record_request_status(uuid, public.request_status, text) to authenticated;
