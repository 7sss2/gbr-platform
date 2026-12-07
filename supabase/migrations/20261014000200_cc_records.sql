-- 2b-2c: records and certificates. The super admin corrects a record (a new certificate replaces the old one)
-- or cancels it; staff list and open records; the public search also finds revoked certificate numbers.

-- ── write path ───────────────────────────────────────────────────────────────

alter table public.certificates
  add column revoke_reason text check (revoke_reason in ('reissued', 'cancelled')),
  add column revoked_by uuid references auth.users (id) on delete set null,
  add column replaced_by uuid references public.certificates (id);
update public.certificates set revoke_reason = 'reissued' where revoked_at is not null and revoke_reason is null;
alter table public.certificates add constraint certificates_revoke_reason_required
  check (revoked_at is null or revoke_reason is not null);

-- Replaces the version from 20261004000900: staff changes run as the service role, so the actor comes from gbr.actor.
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
  values (old.id, to_jsonb(old), coalesce(auth.uid(), nullif(current_setting('gbr.actor', true), '')::uuid));
  return new;
end $$;

-- A staff reason: 5–500 characters after trim.
create or replace function public.record_reason(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v text := btrim(coalesce(p, ''));
begin
  if char_length(v) not between 5 and 500 then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  return v;
end $$;

-- An {en, ru} text object: other keys or non-strings are refused; empty languages are dropped.
create or replace function public.record_i18n(p jsonb, p_max int) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v jsonb := '{}'::jsonb;
  k text;
  s text;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('en', 'ru') or jsonb_typeof(p -> k) <> 'string' then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
    s := btrim(p ->> k);
    if char_length(s) > p_max then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
    if s <> '' then
      v := v || jsonb_build_object(k, s);
    end if;
  end loop;
  return v;
end $$;

-- A short text field: a string up to p_max characters; empty or JSON null clears it when p_nullable.
create or replace function public.record_text(p jsonb, p_max int, p_nullable boolean) returns text
language plpgsql immutable set search_path = '' as $$
declare
  s text;
begin
  if jsonb_typeof(p) = 'null' and p_nullable then
    return null;
  end if;
  if jsonb_typeof(p) is distinct from 'string' then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  s := btrim(p #>> '{}');
  if char_length(s) > p_max or (s = '' and not p_nullable) then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  return nullif(s, '');
end $$;

create or replace function public.record_update(p_record uuid, p_changes jsonb, p_reason text, p_actor uuid)
returns table (record_pk uuid, record_id text, certificate_id uuid, certificate_number text, previous_certificate_number text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v public.records;
  n public.records;
  v_reason text := public.record_reason(p_reason);
  v_old public.certificates;
  v_new public.certificates;
  v_changes jsonb := '{}'::jsonb;
  v_applicant uuid;
  k text;
begin
  select * into v from public.records r where r.id = p_record for update;
  if not found then
    raise exception 'RECORD_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = 'cancelled' then
    raise exception 'RECORD_CANCELLED' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_changes) is distinct from 'object' or exists (
       select 1 from jsonb_object_keys(p_changes) x
       where x not in ('holder_name', 'public_title', 'record_date', 'location', 'result', 'public_summary')) then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;

  n := v;
  if p_changes ? 'holder_name' then n.holder_name := public.record_text(p_changes -> 'holder_name', 200, false); end if;
  if p_changes ? 'location' then n.location := public.record_text(p_changes -> 'location', 200, true); end if;
  if p_changes ? 'result' then n.result := public.record_text(p_changes -> 'result', 200, true); end if;
  if p_changes ? 'public_summary' then n.public_summary := public.record_i18n(p_changes -> 'public_summary', 2000); end if;
  if p_changes ? 'public_title' then
    n.public_title := public.record_i18n(p_changes -> 'public_title', 200);
    if n.public_title = '{}'::jsonb then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
  end if;
  if p_changes ? 'record_date' then
    if jsonb_typeof(p_changes -> 'record_date') is distinct from 'string' then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
    n.record_date := public.iso_date(p_changes ->> 'record_date');
    if n.record_date is null or n.record_date > current_date then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
  end if;

  for k in select jsonb_object_keys(p_changes) loop
    if (to_jsonb(v) -> k) is distinct from (to_jsonb(n) -> k) then
      v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('from', to_jsonb(v) -> k, 'to', to_jsonb(n) -> k));
    end if;
  end loop;
  if v_changes = '{}'::jsonb then
    raise exception 'NO_CHANGES' using errcode = 'P0001';
  end if;

  -- record_history names the staff member although this runs as the service role
  perform set_config('gbr.actor', p_actor::text, true);
  update public.records r set holder_name = n.holder_name, public_title = n.public_title, public_summary = n.public_summary,
    record_date = n.record_date, location = n.location, result = n.result, status = 'updated', status_reason = v_reason
  where r.id = v.id;

  select * into v_old from public.certificates c where c.record_pk = v.id and c.revoked_at is null for update;
  if found then
    update public.certificates c set revoked_at = now(), revoke_reason = 'reissued', revoked_by = p_actor where c.id = v_old.id;
  end if;
  v_new := public.issue_certificate(v.id);
  if v_old.id is not null then
    update public.certificates c set replaced_by = v_new.id where c.id = v_old.id;
  end if;

  perform public.log_action_as('record_update', 'records', v.id::text, p_actor, v_reason,
    jsonb_build_object('changes', v_changes, 'certificate_number', v_new.certificate_number,
                       'previous_certificate_number', v_old.certificate_number));
  select a.applicant_id into v_applicant from public.applications a where a.id = v.application_id;
  insert into public.notifications (user_id, type, payload)
  values (v_applicant, 'record_updated',
          jsonb_build_object('application_id', v.application_id, 'record_id', v.record_id,
                             'certificate_number', v_new.certificate_number,
                             'previous_certificate_number', v_old.certificate_number));
  return query select v.id, v.record_id, v_new.id, v_new.certificate_number, v_old.certificate_number;
end $$;

create or replace function public.record_cancel(p_record uuid, p_reason text, p_actor uuid) returns public.records
language plpgsql security definer set search_path = '' as $$
declare
  v public.records;
  v_reason text := public.record_reason(p_reason);
  v_applicant uuid;
begin
  select * into v from public.records where id = p_record for update;
  if not found then
    raise exception 'RECORD_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = 'cancelled' then
    raise exception 'RECORD_CANCELLED' using errcode = 'P0001';
  end if;
  perform set_config('gbr.actor', p_actor::text, true);
  update public.records set status = 'cancelled', status_reason = v_reason where id = v.id returning * into v;
  update public.certificates set revoked_at = now(), revoke_reason = 'cancelled', revoked_by = p_actor
  where record_pk = v.id and revoked_at is null;
  perform public.log_action_as('record_cancel', 'records', v.id::text, p_actor, v_reason,
    jsonb_build_object('record_id', v.record_id));
  select a.applicant_id into v_applicant from public.applications a where a.id = v.application_id;
  insert into public.notifications (user_id, type, payload)
  values (v_applicant, 'record_cancelled',
          jsonb_build_object('application_id', v.application_id, 'record_id', v.record_id, 'reason', v_reason));
  return v;
end $$;

revoke execute on function public.set_record_status(uuid, public.record_status, text) from authenticated;
revoke execute on function public.record_reason(text), public.record_i18n(jsonb, int), public.record_text(jsonb, int, boolean)
  from public, anon, authenticated;
revoke execute on function public.record_update(uuid, jsonb, text, uuid), public.record_cancel(uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.record_update(uuid, jsonb, text, uuid), public.record_cancel(uuid, text, uuid) to service_role;

-- ── read path ────────────────────────────────────────────────────────────────

create or replace function public.records_list(p_filter jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0)
returns table (
  id uuid, record_id text, application_id uuid, application_number text, public_title jsonb, holder_name text,
  country_code char(2), category_name jsonb, record_date date, status public.record_status, status_changed_at timestamptz,
  registered_at timestamptz, certificate_number text, certificate_has_pdf boolean, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_id uuid;
  v_category uuid;
  v_status public.record_status[];
  v_from date;
  v_to date;
  v_q text := nullif(btrim(f ->> 'q'), '');
begin
  perform public.require_super_admin();
  v_from := public.iso_date(f ->> 'from');
  v_to := public.iso_date(f ->> 'to');
  begin
    v_id := nullif(f ->> 'id', '')::uuid;
    v_category := nullif(f ->> 'category', '')::uuid;
    if f ? 'status' then
      v_status := array(select jsonb_array_elements_text(f -> 'status'))::public.record_status[];
    end if;
  exception when invalid_text_representation or invalid_parameter_value then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end;
  return query
    select r.id, r.record_id, r.application_id, a.application_number, r.public_title, r.holder_name, r.country_code, c.name,
           r.record_date, r.status, r.status_changed_at, r.registered_at, cur.certificate_number, cur.pdf_path is not null,
           count(*) over ()
    from public.records r
    join public.applications a on a.id = r.application_id
    left join public.record_categories c on c.id = r.category_id
    left join public.certificates cur on cur.record_pk = r.id and cur.revoked_at is null
    where (v_id is null or r.id = v_id)
      and (v_status is null or r.status = any (v_status))
      and (nullif(f ->> 'country', '') is null or r.country_code = upper(f ->> 'country'))
      and (v_category is null or r.category_id = v_category)
      and (v_from is null or r.registered_at >= v_from)
      and (v_to is null or r.registered_at < v_to + 1)
      and (v_q is null
           or upper(r.record_id) like public.like_escape(upper(v_q)) || '%'
           or exists (select 1 from public.certificates ce where ce.record_pk = r.id
                      and upper(ce.certificate_number) like public.like_escape(upper(v_q)) || '%')
           or (char_length(v_q) >= 3 and r.holder_name ilike '%' || public.like_escape(v_q) || '%'))
    order by r.registered_at desc, r.id
    limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.record_detail(p_record uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v public.records;
  v_number text;
begin
  perform public.require_super_admin();
  select * into v from public.records where id = p_record;
  if not found then
    raise exception 'RECORD_NOT_FOUND' using errcode = 'P0002';
  end if;
  select a.application_number into v_number from public.applications a where a.id = v.application_id;
  return jsonb_build_object(
    'record', to_jsonb(v),
    'application_number', v_number,
    'certificates', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', ce.id, 'certificate_number', ce.certificate_number, 'issued_at', ce.issued_at,
               'revoked_at', ce.revoked_at, 'revoke_reason', ce.revoke_reason, 'revoked_by_name', pr.full_name,
               'replaced_by_number', rep.certificate_number, 'has_pdf', ce.pdf_path is not null)
             order by ce.issued_at desc, ce.revoked_at nulls first)
      from public.certificates ce
      left join public.profiles pr on pr.id = ce.revoked_by
      left join public.certificates rep on rep.id = ce.replaced_by
      where ce.record_pk = v.id), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('changed_at', h.changed_at, 'changed_by_name', pr.full_name, 'snapshot', h.snapshot)
             order by h.id desc)
      from public.record_history h
      left join public.profiles pr on pr.id = h.changed_by
      where h.record_pk = v.id), '[]'::jsonb));
end $$;

-- Replaces the version from 20261004000900: a revoked certificate number also finds its record, and the
-- result says which number matched and whether it is revoked. Definer: anon cannot read certificates.
drop function public.search_public_records(text);
create function public.search_public_records(p_query text)
returns table (
  id uuid, record_id text, public_title jsonb, public_summary jsonb, holder_name text, country_code char(2),
  category_slug text, category_name jsonb, record_date date, location text, result text, status public.record_status,
  status_changed_at timestamptz, registered_at timestamptz, certificate_number text,
  matched_certificate text, matched_revoked boolean)
language sql stable security definer set search_path = '' as $$
  select pr.id, pr.record_id, pr.public_title, pr.public_summary, pr.holder_name, pr.country_code, pr.category_slug,
         pr.category_name, pr.record_date, pr.location, pr.result, pr.status, pr.status_changed_at, pr.registered_at,
         pr.certificate_number, m.certificate_number, coalesce(m.revoked_at is not null, false)
  from public.public_records pr
  left join lateral (
    select ce.certificate_number, ce.revoked_at from public.certificates ce
    where ce.record_pk = pr.id and upper(ce.certificate_number) = upper(trim(p_query))
    limit 1
  ) m on true
  where upper(pr.record_id) = upper(trim(p_query))
     or m.certificate_number is not null
     or (char_length(trim(p_query)) >= 3 and pr.holder_name ilike '%' || trim(p_query) || '%')
  order by pr.registered_at desc
  limit 20;
$$;

revoke execute on function public.records_list(jsonb, int, int), public.record_detail(uuid) from public, anon;
grant execute on function public.records_list(jsonb, int, int), public.record_detail(uuid) to authenticated;
revoke execute on function public.search_public_records(text) from public;
grant execute on function public.search_public_records(text) to anon, authenticated, service_role;
