-- KZ data residency, part A: retention by outcome of the application (spec 5.2).
-- A daily cron job calls the `retention` Edge Function, which lists the due applications, removes their evidence
-- objects through the Storage API and then calls retention_apply() with exactly those application ids.
-- Approved, certified and open applications are never touched; application rows, payments, records and
-- audit rows are never deleted.
--
-- "Last status change" of an application is its updated_at: every status change goes through an UPDATE,
-- which stamps updated_at, so updated_at is never earlier than the last status change (a later unrelated
-- update can only postpone the cleanup, never bring it forward).

-- 1. Periods (settings key `retention`, missing keys take the defaults)
create or replace function public.retention_settings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select '{"rejected_months":12,"draft_months":6,"ip_months":12,"notifications_days":90}'::jsonb
         || coalesce((select s.value from public.settings s where s.key = 'retention' and jsonb_typeof(s.value) = 'object'),
                     '{}'::jsonb);
$$;

-- 2. Immutability bypass, only inside retention_apply() (transaction-local flag gbr.retention = 'on').
-- Row-level triggers of the tables retention changes; statement-level TRUNCATE triggers stay strict.
create or replace function public.forbid_mutation() returns trigger
language plpgsql as $$
begin
  if tg_level = 'ROW' and tg_table_name in ('audit_log', 'witness_statements') and current_setting('gbr.retention', true) = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'IMMUTABLE_ROW' using errcode = 'P0001',
    detail = format('%s on %s is not allowed', tg_op, tg_table_name);
end $$;

create or replace function public.evidence_versions_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  if current_setting('gbr.retention', true) = 'on' then
    return old;
  end if;
  if exists (
    select 1 from public.evidence_files f join public.applications a on a.id = f.application_id
    where f.id = old.evidence_file_id and a.status <> 'draft'
  ) then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  return old;
end $$;

create or replace function public.evidence_files_delete_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_status public.application_status;
begin
  if current_setting('gbr.retention', true) = 'on' then
    return old;
  end if;
  select status into v_status from public.applications where id = old.application_id;
  -- application row already gone => cascade from a draft application the guard allowed
  if found and v_status <> 'draft' then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  return old;
end $$;

-- The cleanup must not copy the personal data it removes into new audit snapshots.
-- Same as 20261013000100_cc_categories.sql, plus: no snapshots while retention runs.
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- Secret columns never stored in audit snapshots; add future secrets here.
  v_secret text[] := array['invite_token_hash', 'token_hash'];
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) - v_secret end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) - v_secret end;
  v_retention boolean := coalesce(current_setting('gbr.retention', true) = 'on', false);
begin
  insert into public.audit_log (actor_id, action, entity, entity_id, old_value, new_value, ip)
  values (auth.uid(), lower(tg_op), tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'user_id', v_old ->> 'user_id',
                   v_new ->> 'witness_id', v_old ->> 'witness_id', v_new ->> 'key', v_old ->> 'key',
                   v_new ->> 'code', v_old ->> 'code'),
          case when v_retention then null else v_old end,
          case when v_retention then null else v_new end,
          public.request_ip());
  return null;
end $$;

-- 3. What is due
-- Hard invariants, checked again by retention_apply() for every id it is given:
-- a closed case is rejected / withdrawn with no open appeal and no record;
-- a draft was never submitted and has no payment row, witness statement or witness consent
-- (the same drafts account-delete can delete).
create or replace function public.retention_closed_ok(p_app uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.applications a where a.id = p_app and a.status in ('rejected', 'withdrawn'))
    and not exists (select 1 from public.appeals ap where ap.application_id = p_app and ap.status = 'open')
    and not exists (select 1 from public.records r where r.application_id = p_app);
$$;

create or replace function public.retention_draft_ok(p_app uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.applications a where a.id = p_app and a.status = 'draft' and a.submitted_at is null)
    and not exists (select 1 from public.payments p where p.application_id = p_app)
    and not exists (select 1 from public.witnesses w join public.witness_statements s on s.witness_id = w.id
                    where w.application_id = p_app)
    and not exists (select 1 from public.witnesses w join public.consents c on c.witness_id = w.id
                    where w.application_id = p_app);
$$;

-- (a) closed for rejected_months, with something left to clean
create or replace function public.retention_due_closed() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select a.id from public.applications a
  where a.status in ('rejected', 'withdrawn')
    and a.updated_at < now() - make_interval(months => (public.retention_settings() ->> 'rejected_months')::int)
    and public.retention_closed_ok(a.id)
    and (exists (select 1 from public.evidence_files f where f.application_id = a.id)
      or exists (select 1 from public.messages m where m.application_id = a.id)
      or exists (select 1 from public.witnesses w where w.application_id = a.id
                 and (w.full_name <> 'Removed' or w.email <> 'removed-' || w.id || '@deleted.invalid' or w.phone is not null))
      or exists (select 1 from public.witnesses w join public.witness_statements s on s.witness_id = w.id
                 where w.application_id = a.id
                   and (s.statement is not null or s.witness_name <> 'Removed'
                        or s.witness_email <> 'removed-' || w.id || '@deleted.invalid'
                        or s.id_last4 is not null or s.ip is not null or s.user_agent is not null)));
$$;

-- (b) drafts without activity for draft_months
create or replace function public.retention_due_drafts() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select a.id from public.applications a
  where a.status = 'draft' and a.submitted_at is null
    and greatest(a.updated_at,
                 (select max(f.updated_at) from public.evidence_files f where f.application_id = a.id),
                 (select max(w.updated_at) from public.witnesses w where w.application_id = a.id))
        < now() - make_interval(months => (public.retention_settings() ->> 'draft_months')::int)
    and public.retention_draft_ok(a.id);
$$;

-- The due applications and their evidence objects (bucket `evidence`): one row per path, path null for an
-- application without evidence versions. The Edge Function removes the objects (these paths and everything
-- under `<application_id>/`), then passes the ids to retention_apply().
create or replace function public.retention_due_files() returns table (application_id uuid, path text)
language sql stable security definer set search_path = '' as $$
  select d.id, v.storage_path
  from (select public.retention_due_closed() as id union select public.retention_due_drafts()) d
  left join (public.evidence_files f join public.evidence_versions v on v.evidence_file_id = f.id)
    on f.application_id = d.id;
$$;

-- 4. The cleanup, in one transaction, on exactly the ids whose objects were removed.
-- Ids that no longer meet the hard invariants (e.g. an appeal was filed after the listing) keep their rows;
-- they are counted as `skipped` and named in the audit row (their evidence objects are already gone).
-- IP and notification retention do not depend on the ids.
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

  perform set_config('gbr.retention', '', true);

  v_counts := jsonb_build_object('drafts', v_drafts, 'rejected', cardinality(v_closed),
                                 'ips', v_ips, 'notifications', v_notifications, 'skipped', cardinality(v_skipped));
  if cardinality(v_skipped) > 0 then
    raise warning 'retention: kept rows of % (evidence objects already removed)', v_skipped;
  end if;
  perform public.log_action('retention_run', 'retention', null, null,
    v_counts || jsonb_build_object('skipped_ids', to_jsonb(v_skipped)));
  return v_counts;
end $$;

-- 5. Daily dispatch to the Edge Function (same Vault pattern as notifications_dispatch)
create or replace function public.retention_dispatch() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'retention_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
  if v_url is null or v_key is null then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key)
  );
end $$;

revoke execute on function public.retention_settings(), public.retention_closed_ok(uuid),
  public.retention_draft_ok(uuid), public.retention_due_closed(), public.retention_due_drafts(),
  public.retention_due_files(), public.retention_apply(uuid[]), public.retention_dispatch()
  from public, anon, authenticated;
grant execute on function public.retention_settings(), public.retention_due_files(), public.retention_apply(uuid[]),
  public.retention_dispatch() to service_role;

select cron.schedule('retention', '30 2 * * *', $$select public.retention_dispatch()$$);

-- 6. Super admin edits the periods (same as 20261013000200_cc_rules_settings.sql, plus `retention`)
create or replace function public.settings_update(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v text := case when jsonb_typeof(p_value) = 'string' then btrim(p_value #>> '{}') end;
  v_value jsonb := to_jsonb(v);
begin
  perform public.require_super_admin();
  if p_key = 'support_email' then
    if v is null or v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'BAD_FORMAT' using errcode = 'P0001';
    end if;
  elsif p_key in ('record_id_format', 'certificate_number_format') then
    if exists (select 1 from public.records) then
      raise exception 'FORMAT_LOCKED' using errcode = 'P0001';
    end if;
    if v is null or position('{YYYY}' in v) = 0 or v !~ '\{SEQ[1-9]\d*\}'
       or (p_key = 'record_id_format' and position('{CC}' in v) = 0) then
      raise exception 'BAD_FORMAT' using errcode = 'P0001';
    end if;
  elsif p_key = 'retention' then
    -- whole months / days, 1..1200
    if jsonb_typeof(p_value) is distinct from 'object' or exists (
         select 1 from jsonb_each(p_value) e
         where e.key not in ('rejected_months', 'draft_months', 'ip_months', 'notifications_days')
            or case when jsonb_typeof(e.value) = 'number'
                    then (e.value #>> '{}')::numeric <> trunc((e.value #>> '{}')::numeric)
                         or (e.value #>> '{}')::numeric not between 1 and 1200
                    else true end) then
      raise exception 'BAD_FORMAT' using errcode = 'P0001';
    end if;
    v_value := p_value;
  else
    raise exception 'SETTING_UNKNOWN' using errcode = 'P0001';
  end if;
  insert into public.settings (key, value) values (p_key, v_value)
  on conflict (key) do update set value = excluded.value;
end $$;

create or replace function public.admin_settings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return jsonb_build_object(
    'support_email', (select value #>> '{}' from public.settings where key = 'support_email'),
    'record_id_format', (select value #>> '{}' from public.settings where key = 'record_id_format'),
    'certificate_number_format', (select value #>> '{}' from public.settings where key = 'certificate_number_format'),
    'formats_locked', exists (select 1 from public.records),
    'retention', public.retention_settings());
end $$;
