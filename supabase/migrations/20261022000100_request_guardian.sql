-- Record requests from minors (Civil Code of RK, arts. 22-23; Law 94-V, arts. 7-8):
-- under 18 a request needs a parent or legal guardian — their name, phone and a confirmed consent.
-- Under 14 the guardian submits on the child's behalf, from 14 to 17 the minor submits with the guardian's consent;
-- both cases store the same three fields, the apps word the checkbox differently.
-- 1. guardian_name, guardian_phone, guardian_consent on record_requests; the format checks apply only to filled values,
--    so rows from before this migration (and anonymised rows) stay valid. The "required under 18" rule lives in the RPC.
-- 2. submit_record_request takes the guardian fields; for an adult they are ignored and stored as null.
-- 3. Account deletion and the retention cleanup clear the guardian contacts too, from the row and from the audit trail.

-- 1. columns
alter table public.record_requests
  add column guardian_name text,
  add column guardian_phone text,
  add column guardian_consent boolean not null default false,
  add constraint record_requests_guardian_name_check check (
    guardian_name is null or char_length(guardian_name) between 1 and 100),
  add constraint record_requests_guardian_phone_check check (
    guardian_phone is null
    or (guardian_phone ~ '^[0-9 +()-]{7,20}$' and char_length(regexp_replace(guardian_phone, '[^0-9]', '', 'g')) >= 7));

grant select (guardian_name, guardian_phone, guardian_consent) on public.record_requests to authenticated;

-- 2. submit
drop function public.submit_record_request(text, text, integer, text, text, text);

create or replace function public.submit_record_request(
  p_first_name text, p_last_name text, p_age integer, p_phone text, p_email text, p_description text,
  p_guardian_name text default null, p_guardian_phone text default null, p_guardian_consent boolean default false
) returns public.record_requests
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_first text := btrim(coalesce(p_first_name, ''));
  v_last text := btrim(coalesce(p_last_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_email text := btrim(coalesce(p_email, ''));
  v_desc text := btrim(coalesce(p_description, ''));
  v_g_name text := btrim(coalesce(p_guardian_name, ''));
  v_g_phone text := btrim(coalesce(p_guardian_phone, ''));
  v_minor boolean;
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

  v_minor := p_age < 18;
  if v_minor then
    if char_length(v_g_name) not between 1 and 100 then
      raise exception 'INVALID_GUARDIAN_NAME' using errcode = '22023';
    end if;
    if v_g_phone !~ '^[0-9 +()-]{7,20}$'
       or char_length(regexp_replace(v_g_phone, '[^0-9]', '', 'g')) < 7 then
      raise exception 'INVALID_GUARDIAN_PHONE' using errcode = '22023';
    end if;
    if p_guardian_consent is not true then
      raise exception 'GUARDIAN_CONSENT_REQUIRED' using errcode = '22023';
    end if;
  end if;

  if not public.hit_rate_limit('record_request:' || v_uid, 5, 86400) then
    raise exception 'RATE_LIMITED' using errcode = 'P0001';
  end if;

  insert into public.record_requests (applicant_id, first_name, last_name, age, phone, email, description,
                                      guardian_name, guardian_phone, guardian_consent)
  values (v_uid, v_first, v_last, p_age, v_phone, v_email, v_desc,
          case when v_minor then v_g_name end, case when v_minor then v_g_phone end, v_minor)
  returning * into v;

  insert into public.notifications (user_id, type, payload)
  values (v_uid, 'request_received', jsonb_build_object('request_id', v.id));
  insert into public.notifications (user_id, type, payload)
  select s.user_id, 'request_new', jsonb_build_object('request_id', v.id)
  from public.staff_roles s where s.role = 'super_admin';
  return v;
end $$;

revoke execute on function public.submit_record_request(text, text, integer, text, text, text, text, text, boolean)
  from public, anon;
grant execute on function public.submit_record_request(text, text, integer, text, text, text, text, text, boolean)
  to authenticated;

-- 3. anonymisation and audit redaction, as in 20261021000600_request_privacy.sql plus the guardian contacts
create or replace function public.redact_request_audit(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_keys text[] := array['first_name', 'last_name', 'phone', 'email', 'age', 'guardian_name', 'guardian_phone'];
begin
  if coalesce(current_setting('gbr.retention', true), '') <> 'on' then
    raise exception 'RETENTION_ONLY' using errcode = 'P0001';
  end if;
  update public.audit_log
  set old_value = old_value - v_keys, new_value = new_value - v_keys
  where entity = 'record_requests'
    and entity_id = any (select unnest(coalesce(p_ids, '{}'))::text)
    and (coalesce(old_value ?| v_keys, false) or coalesce(new_value ?| v_keys, false));
end $$;
revoke execute on function public.redact_request_audit(uuid[]) from public, anon, authenticated, service_role;

create or replace function public.anonymise_record_requests(p_user uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_n integer;
begin
  perform set_config('gbr.retention', 'on', true);
  update public.record_requests
  set first_name = '', last_name = '', age = null, phone = '', email = '',
      guardian_name = null, guardian_phone = null, anonymised_at = now()
  where applicant_id = p_user and anonymised_at is null;
  get diagnostics v_n = row_count;
  -- every request of the user, so an earlier anonymisation is covered too
  perform public.redact_request_audit(array(select id from public.record_requests where applicant_id = p_user));
  perform set_config('gbr.retention', '', true);
  return v_n;
end $$;
revoke execute on function public.anonymise_record_requests(uuid) from public, anon, authenticated;
grant execute on function public.anonymise_record_requests(uuid) to service_role;
