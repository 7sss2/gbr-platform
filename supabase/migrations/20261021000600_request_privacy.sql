-- Record requests: privacy fixes from the final review.
-- 1. staff_note and inbox_emailed_at are staff-only (spec 4). Applicants keep SELECT on every other column;
--    the two columns are readable only through the admin RPCs (list_record_requests, open_record_request,
--    set_record_request_status), which check has_role('super_admin') (aal2). The service role is unaffected.
-- 2. Contacts leave the audit trail too: anonymise_record_requests() and the rejected-request retention delete
--    strip first_name, last_name, phone, email and age from the old/new snapshots of those requests
--    (audit_log is mutable only while gbr.retention = 'on'). Existing anonymised or deleted requests are redacted here.
-- 3. A new request needs a current pd_processing consent, like every other personal-data write.

-- 1. column-level read access
revoke select on public.record_requests from authenticated;
grant select (id, applicant_id, first_name, last_name, age, phone, email, description, status,
              created_at, updated_at, anonymised_at) on public.record_requests to authenticated;

-- the admin list: every column, newest first
create or replace function public.list_record_requests() returns setof public.record_requests
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role('super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return query select * from public.record_requests order by created_at desc, id;
end $$;
revoke execute on function public.list_record_requests() from public, anon;
grant execute on function public.list_record_requests() to authenticated;

-- 2. audit redaction
create or replace function public.redact_request_audit(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_keys text[] := array['first_name', 'last_name', 'phone', 'email', 'age'];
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
  set first_name = '', last_name = '', age = null, phone = '', email = '', anonymised_at = now()
  where applicant_id = p_user and anonymised_at is null;
  get diagnostics v_n = row_count;
  -- every request of the user, so an earlier anonymisation is covered too
  perform public.redact_request_audit(array(select id from public.record_requests where applicant_id = p_user));
  perform set_config('gbr.retention', '', true);
  return v_n;
end $$;
revoke execute on function public.anonymise_record_requests(uuid) from public, anon, authenticated;
grant execute on function public.anonymise_record_requests(uuid) to service_role;

-- same as 20261021000500_request_retention.sql, plus the audit redaction of the deleted requests
create or replace function public.retention_apply(p_application_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_settings jsonb := public.retention_settings();
  v_ip_cutoff timestamptz := now() - make_interval(months => (v_settings ->> 'ip_months')::int);
  v_closed uuid[] := '{}'::uuid[];
  v_skipped uuid[] := '{}'::uuid[];
  v_app record;
  v_drafts integer := 0;
  v_ips integer := 0;
  v_n integer;
  v_notifications integer;
  v_requests integer;
  v_request_ids uuid[];
  v_counts jsonb;
begin
  perform set_config('gbr.retention', 'on', true);

  for v_app in
    select a.id, a.status from public.applications a
    where a.id = any (coalesce(p_application_ids, '{}')) order by a.id for update
  loop
    if v_app.status = 'draft' and public.retention_draft_ok(v_app.id) then
      -- (b) the application row cascades to evidence, witnesses, messages
      begin
        delete from public.applications where id = v_app.id;
        v_drafts := v_drafts + 1;
      exception when foreign_key_violation then
        v_skipped := v_skipped || v_app.id;
      end;
    elsif v_app.status <> 'draft' and public.retention_closed_ok(v_app.id) then
      v_closed := v_closed || v_app.id;
    else
      v_skipped := v_skipped || v_app.id;
    end if;
  end loop;

  -- (a) rejected / withdrawn: evidence (cascades versions, comments, hash checks) and messages go,
  -- witnesses and their statements are anonymised
  delete from public.evidence_files where application_id = any (v_closed);
  delete from public.messages where application_id = any (v_closed);
  update public.witness_statements s
  set statement = null, witness_name = 'Removed', witness_email = 'removed-' || s.witness_id || '@deleted.invalid',
      id_last4 = null, ip = null, user_agent = null
  from public.witnesses w
  where w.id = s.witness_id and w.application_id = any (v_closed);
  update public.witnesses
  set full_name = 'Removed', email = 'removed-' || id || '@deleted.invalid', phone = null
  where application_id = any (v_closed)
    and (full_name <> 'Removed' or email <> 'removed-' || id || '@deleted.invalid' or phone is not null);

  -- IP addresses
  update public.audit_log set ip = null where ip is not null and created_at < v_ip_cutoff;
  get diagnostics v_n = row_count;
  v_ips := v_ips + v_n;
  update public.consents set ip = null where ip is not null and granted_at < v_ip_cutoff;
  get diagnostics v_n = row_count;
  v_ips := v_ips + v_n;
  update public.witness_statements set ip = null where ip is not null and signed_at < v_ip_cutoff;
  get diagnostics v_n = row_count;
  v_ips := v_ips + v_n;

  delete from public.notifications
  where created_at < now() - make_interval(days => (v_settings ->> 'notifications_days')::int);
  get diagnostics v_notifications = row_count;

  -- rejected record requests: same period as rejected applications (spec 10); accepted and in-review are kept.
  -- Their audit snapshots lose the contacts as well.
  with d as (
    delete from public.record_requests
    where status = 'rejected'
      and updated_at < now() - make_interval(months => (v_settings ->> 'rejected_months')::int)
    returning id
  )
  select coalesce(array_agg(id), '{}'), count(*) into v_request_ids, v_requests from d;
  perform public.redact_request_audit(v_request_ids);

  perform set_config('gbr.retention', '', true);

  v_counts := jsonb_build_object('drafts', v_drafts, 'rejected', cardinality(v_closed),
                                 'ips', v_ips, 'notifications', v_notifications, 'requests', v_requests,
                                 'skipped', cardinality(v_skipped));
  if cardinality(v_skipped) > 0 then
    raise warning 'retention: kept rows of % (evidence objects already removed)', v_skipped;
  end if;
  perform public.log_action('retention_run', 'retention', null, null,
    v_counts || jsonb_build_object('skipped_ids', to_jsonb(v_skipped)));
  return v_counts;
end $$;

revoke execute on function public.retention_apply(uuid[]) from public, anon, authenticated;
grant execute on function public.retention_apply(uuid[]) to service_role;

-- backfill: requests anonymised or deleted before this migration
select set_config('gbr.retention', 'on', true);
select public.redact_request_audit(array(
  select distinct a.entity_id::uuid from public.audit_log a
  where a.entity = 'record_requests'
    and (not exists (select 1 from public.record_requests r where r.id::text = a.entity_id)
         or exists (select 1 from public.record_requests r where r.id::text = a.entity_id and r.anonymised_at is not null))));
select set_config('gbr.retention', '', true);

-- 3. consent gate
create trigger record_requests_require_consent before insert on public.record_requests
  for each row execute function public.require_current_consent();
