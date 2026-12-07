-- The records list shows and filters the hidden state: the owner hides records from this screen.
-- The return type changes, so the function is dropped and made again with its grants.
drop function public.records_list(jsonb, int, int);
create function public.records_list(p_filter jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0)
returns table (
  id uuid, record_id text, application_id uuid, application_number text, public_title jsonb, holder_name text,
  country_code char(2), category_name jsonb, record_date date, status public.record_status, status_changed_at timestamptz,
  registered_at timestamptz, certificate_number text, certificate_has_pdf boolean, published boolean, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_id uuid;
  v_category uuid;
  v_status public.record_status[];
  v_published boolean;
  v_from date;
  v_to date;
  v_q text := nullif(btrim(f ->> 'q'), '');
begin
  perform public.require_super_admin();
  v_from := public.iso_date(f ->> 'from');
  v_to := public.iso_date(f ->> 'to');
  if f ? 'published' then
    if jsonb_typeof(f -> 'published') <> 'boolean' then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
    v_published := (f ->> 'published')::boolean;
  end if;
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
           r.published, count(*) over ()
    from public.records r
    join public.applications a on a.id = r.application_id
    left join public.record_categories c on c.id = r.category_id
    left join public.certificates cur on cur.record_pk = r.id and cur.revoked_at is null
    where (v_id is null or r.id = v_id)
      and (v_status is null or r.status = any (v_status))
      and (v_published is null or r.published = v_published)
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

revoke execute on function public.records_list(jsonb, int, int) from public, anon;
grant execute on function public.records_list(jsonb, int, int) to authenticated;
