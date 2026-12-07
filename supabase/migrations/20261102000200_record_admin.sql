-- The admin panel creates records, hides them from the public registry and edits their presentation.
-- Presentation edits (summary, photo, date text) do not touch the signed certificate: no new number is issued.

-- A localised text: an {en, ru} object, or a plain string meaning the English text.
create or replace function public.record_i18n_input(p jsonb, p_max int) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  if jsonb_typeof(p) = 'string' then
    return public.record_i18n(jsonb_build_object('en', p #>> '{}'), p_max);
  end if;
  return public.record_i18n(p, p_max);
end $$;

-- New record made by staff: a legacy-style system application (as in supabase/import/irwr_records.sql),
-- the record with an id from the normal format, and its certificate.
create or replace function public.record_create(p_input jsonb, p_actor uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c_system constant uuid := '10000000-0000-4000-8000-0000000000ff';
  v_title jsonb;
  v_summary jsonb := '{}'::jsonb;
  v_holder text;
  v_country char(2);
  v_category uuid;
  v_location text;
  v_result text;
  v_date date;
  v_date_text text;
  v_photo text;
  v_app uuid := gen_random_uuid();
  v_rec public.records;
begin
  if jsonb_typeof(p_input) is distinct from 'object' or exists (
       select 1 from jsonb_object_keys(p_input) x
       where x not in ('title', 'summary', 'holder_name', 'country_code', 'category_id', 'location', 'result',
                       'record_date', 'date_text', 'photo_path')) then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  if not (p_input ? 'title' and p_input ? 'holder_name') then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;

  v_title := public.record_i18n_input(p_input -> 'title', 200);
  if v_title = '{}'::jsonb then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  if p_input ? 'summary' and jsonb_typeof(p_input -> 'summary') <> 'null' then
    v_summary := public.record_i18n_input(p_input -> 'summary', 2000);
  end if;
  v_holder := public.record_text(p_input -> 'holder_name', 200, false);
  if p_input ? 'location' then v_location := public.record_text(p_input -> 'location', 200, true); end if;
  if p_input ? 'result' then v_result := public.record_text(p_input -> 'result', 200, true); end if;
  if p_input ? 'date_text' then v_date_text := public.record_text(p_input -> 'date_text', 100, true); end if;
  if p_input ? 'photo_path' then v_photo := public.record_text(p_input -> 'photo_path', 300, true); end if;

  if p_input ? 'country_code' and jsonb_typeof(p_input -> 'country_code') <> 'null' then
    v_country := upper(public.record_text(p_input -> 'country_code', 2, false));
    if char_length(v_country) <> 2 or not exists (select 1 from public.countries c where c.code = v_country) then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
  end if;
  if p_input ? 'category_id' and jsonb_typeof(p_input -> 'category_id') <> 'null' then
    begin
      v_category := (p_input ->> 'category_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end;
    if jsonb_typeof(p_input -> 'category_id') <> 'string'
       or not exists (select 1 from public.record_categories c where c.id = v_category) then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
  end if;
  if p_input ? 'record_date' and jsonb_typeof(p_input -> 'record_date') <> 'null' then
    if jsonb_typeof(p_input -> 'record_date') <> 'string' then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
    v_date := public.iso_date(p_input ->> 'record_date');
    if v_date is null or v_date > current_date then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
  end if;

  -- the owner of every staff-created application; the holder name is public through its consent
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at, is_anonymous, confirmation_token, recovery_token,
                          email_change_token_new, email_change, email_change_token_current, phone_change,
                          phone_change_token, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', c_system, 'authenticated', 'authenticated',
          'irwr-legacy@import.gbr.invalid', '{"provider":"email","providers":["email"]}'::jsonb,
          '{"full_name":"IRWR legacy import","locale":"en"}'::jsonb,
          now(), now(), false, '', '', '', '', '', '', '', '')
  on conflict (id) do nothing;
  insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
  select 'user', c_system, 'public_registry', public.current_policy_version(), now()
  where not exists (select 1 from public.consents k where k.user_id = c_system and k.purpose = 'public_registry');

  insert into public.applications (id, applicant_id, category_id, status, title, description, country_code,
                                   current_step, holder_name, submitted_at)
  values (v_app, c_system, v_category, 'approved', left(coalesce(v_title ->> 'en', v_title ->> 'ru'), 200),
          left(coalesce(v_summary ->> 'en', v_summary ->> 'ru'), 5000), v_country, 13, v_holder, now());

  perform set_config('gbr.actor', p_actor::text, true);
  insert into public.records (record_id, application_id, public_title, public_summary, holder_name,
                              country_code, category_id, location, result, record_date, date_text, photo_path)
  values (public.allocate_record_id(v_country, extract(year from now())::integer), v_app, v_title, v_summary,
          v_holder, v_country, v_category, v_location, v_result, v_date, v_date_text, v_photo)
  returning * into v_rec;

  update public.applications set status = 'certified' where id = v_app and status = 'approved';
  perform public.issue_certificate(v_rec.id);

  -- the status changes notify the system user, whose address does not exist
  delete from public.notifications where user_id = c_system;

  perform public.log_action_as('record_create', 'records', v_rec.id::text, p_actor, null,
    jsonb_build_object('record_id', v_rec.record_id, 'application_id', v_app));
  return v_rec.id;
end $$;

-- Shows or hides a record in the public registry. The certificate stays as it is.
create or replace function public.record_set_published(p_record uuid, p_published boolean, p_reason text, p_actor uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.records;
  v_reason text := public.record_reason(p_reason);
begin
  if p_published is null then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  select * into v from public.records r where r.id = p_record for update;
  if not found then
    raise exception 'RECORD_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.published = p_published then
    raise exception 'NO_CHANGES' using errcode = 'P0001';
  end if;
  perform set_config('gbr.actor', p_actor::text, true);
  update public.records r set published = p_published where r.id = v.id;
  perform public.log_action_as('record_set_published', 'records', v.id::text, p_actor, v_reason,
    jsonb_build_object('record_id', v.record_id, 'published', jsonb_build_object('from', v.published, 'to', p_published)));
end $$;

-- Presentation fields only (summary, photo, date text): the certificate and its number are not touched.
create or replace function public.record_set_presentation(p_record uuid, p_changes jsonb, p_reason text, p_actor uuid)
returns void
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v public.records;
  n public.records;
  v_reason text := public.record_reason(p_reason);
  v_changes jsonb := '{}'::jsonb;
  k text;
begin
  if jsonb_typeof(p_changes) is distinct from 'object' or exists (
       select 1 from jsonb_object_keys(p_changes) x where x not in ('public_summary', 'photo_path', 'date_text')) then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  select * into v from public.records r where r.id = p_record for update;
  if not found then
    raise exception 'RECORD_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = 'cancelled' then
    raise exception 'RECORD_CANCELLED' using errcode = 'P0001';
  end if;

  n := v;
  if p_changes ? 'public_summary' then n.public_summary := public.record_i18n_input(p_changes -> 'public_summary', 2000); end if;
  if p_changes ? 'photo_path' then n.photo_path := public.record_text(p_changes -> 'photo_path', 300, true); end if;
  if p_changes ? 'date_text' then n.date_text := public.record_text(p_changes -> 'date_text', 100, true); end if;

  for k in select jsonb_object_keys(p_changes) loop
    if (to_jsonb(v) -> k) is distinct from (to_jsonb(n) -> k) then
      v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('from', to_jsonb(v) -> k, 'to', to_jsonb(n) -> k));
    end if;
  end loop;
  if v_changes = '{}'::jsonb then
    raise exception 'NO_CHANGES' using errcode = 'P0001';
  end if;

  perform set_config('gbr.actor', p_actor::text, true);
  update public.records r set public_summary = n.public_summary, photo_path = n.photo_path, date_text = n.date_text
  where r.id = v.id;
  perform public.log_action_as('record_set_presentation', 'records', v.id::text, p_actor, v_reason,
    jsonb_build_object('record_id', v.record_id, 'changes', v_changes));
end $$;

revoke execute on function public.record_i18n_input(jsonb, int) from public, anon, authenticated;
revoke execute on function public.record_create(jsonb, uuid), public.record_set_published(uuid, boolean, text, uuid),
  public.record_set_presentation(uuid, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.record_create(jsonb, uuid), public.record_set_published(uuid, boolean, text, uuid),
  public.record_set_presentation(uuid, jsonb, text, uuid) to service_role;
