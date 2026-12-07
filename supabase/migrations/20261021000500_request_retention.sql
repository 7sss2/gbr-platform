-- Retention and account deletion for record requests (spec 10).
-- 1. The column checks allow the anonymised state (names, phone and e-mail '' and age null, anonymised_at set);
--    they stay strict for every other row.
-- 2. anonymise_record_requests(user) clears an applicant's contact data; description and status stay.
--    It runs with gbr.retention = 'on', so audit_row() writes no old/new snapshots of the cleared contacts
--    (same rule as the retention cleanup).
-- 3. retention_apply() also deletes rejected requests after rejected_months and reports `requests`.

alter table public.record_requests alter column age drop not null;
alter table public.record_requests
  drop constraint record_requests_first_name_check,
  drop constraint record_requests_last_name_check,
  drop constraint record_requests_phone_check,
  drop constraint record_requests_email_check;
alter table public.record_requests
  add constraint record_requests_first_name_check check (
    anonymised_at is not null and first_name = '' or char_length(first_name) between 1 and 100),
  add constraint record_requests_last_name_check check (
    anonymised_at is not null and last_name = '' or char_length(last_name) between 1 and 100),
  add constraint record_requests_age_required check (anonymised_at is not null and age is null or age is not null),
  add constraint record_requests_phone_check check (
    anonymised_at is not null and phone = ''
    or (phone ~ '^[0-9 +()-]{7,20}$' and char_length(regexp_replace(phone, '[^0-9]', '', 'g')) >= 7)),
  add constraint record_requests_email_check check (
    anonymised_at is not null and email = ''
    or (char_length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'));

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
  perform set_config('gbr.retention', '', true);
  return v_n;
end $$;
revoke execute on function public.anonymise_record_requests(uuid) from public, anon, authenticated;
grant execute on function public.anonymise_record_requests(uuid) to service_role;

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

  -- rejected record requests: same period as rejected applications (spec 10); accepted and in-review are kept
  delete from public.record_requests
  where status = 'rejected'
    and updated_at < now() - make_interval(months => (v_settings ->> 'rejected_months')::int);
  get diagnostics v_requests = row_count;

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
