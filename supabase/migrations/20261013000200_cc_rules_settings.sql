-- 2b-1 Control Center: rule versions and settings.

create policy "super admin reads all rule versions" on public.rule_versions
  for select to authenticated using (public.has_role('super_admin'));

-- A published version is the text applicants accepted: nobody edits or deletes it, Studio included.
create trigger rule_versions_published_immutable before update or delete on public.rule_versions
  for each row when (old.published_at is not null) execute function public.forbid_mutation();

create or replace function public.rule_version_save(p_id uuid, p_version text, p_body jsonb)
returns public.rule_versions
language plpgsql security definer set search_path = '' as $$
declare
  v public.rule_versions;
  v_version text := btrim(coalesce(p_version, ''));
  v_body jsonb := public.clean_text(p_body, false);
begin
  perform public.require_super_admin();
  if v_version = '' or length(v_version) > 20 then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  begin
    if p_id is null then
      insert into public.rule_versions (version, body) values (v_version, v_body) returning * into v;
    else
      select * into v from public.rule_versions where id = p_id for update;
      if not found then
        raise exception 'RULES_NOT_FOUND' using errcode = 'P0002';
      end if;
      if v.published_at is not null then
        raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
      end if;
      update public.rule_versions set version = v_version, body = v_body where id = p_id returning * into v;
    end if;
  exception when unique_violation then
    raise exception 'VERSION_TAKEN' using errcode = 'P0001';
  end;
  return v;
end $$;

create or replace function public.rule_drafts_affected() returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return (select count(*)::integer from public.applications
          where status = 'draft' and rules_version_id is not null);
end $$;

create or replace function public.rule_version_publish(p_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v public.rule_versions;
begin
  perform public.require_super_admin();
  select * into v from public.rule_versions where id = p_id for update;
  if not found then
    raise exception 'RULES_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.published_at is not null then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  if coalesce(btrim(v.body ->> 'en'), '') = '' or coalesce(btrim(v.body ->> 'ru'), '') = '' then
    raise exception 'RULES_TEXT_MISSING' using errcode = 'P0001';
  end if;
  update public.rule_versions set published_at = now() where id = p_id;
  return public.rule_drafts_affected();
end $$;

create or replace function public.settings_update(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v text := case when jsonb_typeof(p_value) = 'string' then btrim(p_value #>> '{}') end;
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
  else
    raise exception 'SETTING_UNKNOWN' using errcode = 'P0001';
  end if;
  insert into public.settings (key, value) values (p_key, to_jsonb(v))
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
    'formats_locked', exists (select 1 from public.records));
end $$;

revoke execute on function public.rule_version_save(uuid, text, jsonb), public.rule_drafts_affected(),
  public.rule_version_publish(uuid), public.settings_update(text, jsonb), public.admin_settings() from public, anon;
grant execute on function public.rule_version_save(uuid, text, jsonb), public.rule_drafts_affected(),
  public.rule_version_publish(uuid), public.settings_update(text, jsonb), public.admin_settings() to authenticated;
