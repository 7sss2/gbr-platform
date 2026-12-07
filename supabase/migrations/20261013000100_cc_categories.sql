-- 2b-1 Control Center: categories, evidence matrix, countries.

create or replace function public.require_super_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role('super_admin') then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
end $$;

-- Reads: super admin sees everything; an applicant keeps seeing the category of their own application
-- after it is switched off (the existing "active ... readable" policies still serve everyone else).
create policy "super admin reads all categories" on public.record_categories
  for select to authenticated using (public.has_role('super_admin'));
create policy "applicant reads categories of own applications" on public.record_categories
  for select to authenticated
  using (exists (select 1 from public.applications a
                 where a.category_id = record_categories.id and a.applicant_id = auth.uid()));
create policy "super admin reads all requirements" on public.category_requirements
  for select to authenticated using (public.has_role('super_admin'));
create policy "applicant reads requirements of own applications" on public.category_requirements
  for select to authenticated
  using (exists (select 1 from public.applications a
                 where a.category_id = category_requirements.category_id and a.applicant_id = auth.uid()));

-- Countries: written directly by the super admin; the code is fixed after insert (no update grant on it).
create policy "super admin adds countries" on public.countries
  for insert to authenticated with check (public.has_role('super_admin'));
create policy "super admin renames countries" on public.countries
  for update to authenticated using (public.has_role('super_admin')) with check (public.has_role('super_admin'));
grant insert (code, name) on public.countries to authenticated;
grant update (name) on public.countries to authenticated;
-- NOT VALID: new and updated rows are checked; existing hosted rows (possibly without `ru`) are not.
alter table public.countries add constraint countries_name_required
  check (coalesce(btrim(name ->> 'en'), '') <> '' and coalesce(btrim(name ->> 'ru'), '') <> '') not valid;

-- audit_row: countries are keyed by `code`
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- Secret columns never stored in audit snapshots; add future secrets here.
  v_secret text[] := array['invite_token_hash', 'token_hash'];
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) - v_secret end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) - v_secret end;
begin
  insert into public.audit_log (actor_id, action, entity, entity_id, old_value, new_value, ip)
  values (auth.uid(), lower(tg_op), tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'user_id', v_old ->> 'user_id',
                   v_new ->> 'witness_id', v_old ->> 'witness_id', v_new ->> 'key', v_old ->> 'key',
                   v_new ->> 'code', v_old ->> 'code'),
          v_old, v_new, public.request_ip());
  return null;
end $$;

create trigger countries_audit after insert or update or delete on public.countries
  for each row execute function public.audit_row();

-- Strips empty translations; requires en and ru when p_required.
create or replace function public.clean_text(p jsonb, p_required boolean) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v jsonb := '{}'::jsonb;
  k text;
  t text;
begin
  if p is not null and jsonb_typeof(p) <> 'object' then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  for k, t in select key, btrim(value) from jsonb_each_text(coalesce(p, '{}'::jsonb)) loop
    if t <> '' then v := v || jsonb_build_object(k, t); end if;
  end loop;
  if p_required and (v ->> 'en' is null or v ->> 'ru' is null) then
    raise exception 'TRANSLATION_MISSING' using errcode = 'P0001';
  end if;
  return v;
end $$;

create or replace function public.category_save(p_id uuid, p_row jsonb, p_expected timestamptz)
returns public.record_categories
language plpgsql security definer set search_path = '' as $$
declare
  v public.record_categories;
  v_name jsonb;
  v_description jsonb;
begin
  perform public.require_super_admin();
  v_name := public.clean_text(p_row -> 'name', true);
  v_description := public.clean_text(p_row -> 'description', false);
  begin
    if p_id is null then
      if coalesce(p_row ->> 'slug', '') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
        raise exception 'BAD_REQUEST' using errcode = 'P0001';
      end if;
      insert into public.record_categories
        (slug, name, description, fee_individual, fee_organization, currency, min_witnesses, active)
      values (p_row ->> 'slug', v_name, v_description,
              (p_row ->> 'fee_individual')::integer, (p_row ->> 'fee_organization')::integer,
              upper(coalesce(p_row ->> 'currency', 'USD')), coalesce((p_row ->> 'min_witnesses')::integer, 0),
              coalesce((p_row ->> 'active')::boolean, true))
      returning * into v;
    else
      update public.record_categories set
        name = v_name,
        description = v_description,
        fee_individual = (p_row ->> 'fee_individual')::integer,
        fee_organization = (p_row ->> 'fee_organization')::integer,
        currency = upper(coalesce(p_row ->> 'currency', currency)),
        min_witnesses = coalesce((p_row ->> 'min_witnesses')::integer, min_witnesses),
        active = coalesce((p_row ->> 'active')::boolean, active)
      where id = p_id and updated_at = p_expected
      returning * into v;
      if not found then
        if exists (select 1 from public.record_categories where id = p_id) then
          raise exception 'CONFLICT' using errcode = 'P0001';
        end if;
        raise exception 'CATEGORY_NOT_FOUND' using errcode = 'P0002';
      end if;
    end if;
  exception
    when unique_violation then raise exception 'SLUG_TAKEN' using errcode = 'P0001';
    when check_violation or not_null_violation or invalid_text_representation
      or numeric_value_out_of_range or string_data_right_truncation then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end;
  return v;
end $$;

create or replace function public.category_requirements_replace(p_category uuid, p_rows jsonb, p_expected timestamptz)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_updated timestamptz;
begin
  perform public.require_super_admin();
  if jsonb_typeof(coalesce(p_rows, 'null'::jsonb)) <> 'array' then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  select updated_at into v_updated from public.record_categories where id = p_category for update;
  if not found then
    raise exception 'CATEGORY_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_updated is distinct from p_expected then
    raise exception 'CONFLICT' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e
             group by e ->> 'evidence_type' having count(*) > 1) then
    raise exception 'DUPLICATE_EVIDENCE_TYPE' using errcode = 'P0001';
  end if;
  begin
    delete from public.category_requirements where category_id = p_category;
    insert into public.category_requirements (category_id, evidence_type, min_count, required, description)
    select p_category, (e ->> 'evidence_type')::public.evidence_type, (e ->> 'min_count')::integer,
           coalesce((e ->> 'required')::boolean, true), public.clean_text(e -> 'description', false)
    from jsonb_array_elements(p_rows) e;
  exception
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end;
  update public.record_categories set updated_at = now() where id = p_category returning updated_at into v_updated;
  return v_updated;
end $$;

create or replace function public.category_drafts_count(p_category uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return (select count(*)::integer from public.applications where category_id = p_category and status = 'draft');
end $$;

revoke execute on function public.require_super_admin(), public.clean_text(jsonb, boolean),
  public.category_save(uuid, jsonb, timestamptz), public.category_requirements_replace(uuid, jsonb, timestamptz),
  public.category_drafts_count(uuid) from public, anon;
grant execute on function public.require_super_admin(), public.clean_text(jsonb, boolean),
  public.category_save(uuid, jsonb, timestamptz), public.category_requirements_replace(uuid, jsonb, timestamptz),
  public.category_drafts_count(uuid) to authenticated;
