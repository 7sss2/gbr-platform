-- 2b-2b: read models for the Payments page, its CSV export and the Audit Log viewer.

create index if not exists payments_created_at_idx on public.payments (created_at desc);
create index if not exists audit_log_created_at_idx on public.audit_log (created_at desc);

create or replace function public.require_finance() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.has_role('finance') or public.has_role('super_admin')) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
end $$;

-- Shared by payments_list and payments_export; not callable by clients.
create or replace function public.payment_rows(p_filter jsonb)
returns table (
  id uuid, application_id uuid, application_number text, application_status public.application_status,
  applicant_name text, applicant_email text, organization_name text, category_name jsonb, country_code char(2),
  amount integer, currency char(3), status public.payment_status, receipt_url text, failure_reason text,
  refund_reason text, refunded_at timestamptz, refunded_by_name text, stripe_refund_id text,
  created_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_id uuid;
  v_status public.payment_status[];
  v_from date;
  v_to date;
begin
  begin
    v_id := nullif(f ->> 'id', '')::uuid;
    if f ? 'status' then
      v_status := array(select jsonb_array_elements_text(f -> 'status'))::public.payment_status[];
    end if;
    if nullif(f ->> 'from', '') is not null and f ->> 'from' !~ '^\d{4}-\d{2}-\d{2}$' then raise invalid_datetime_format; end if;
    v_from := nullif(f ->> 'from', '')::date;
    if nullif(f ->> 'to', '') is not null and f ->> 'to' !~ '^\d{4}-\d{2}-\d{2}$' then raise invalid_datetime_format; end if;
    v_to := nullif(f ->> 'to', '')::date;
  exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow
                 or invalid_parameter_value then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end;
  return query
    select p.id, p.application_id, a.application_number, a.status,
           pr.full_name, u.email::text, o.name, c.name, a.country_code,
           p.amount, p.currency, p.status, p.receipt_url, p.failure_reason,
           p.refund_reason, p.refunded_at, rb.full_name, p.stripe_refund_id, p.created_at, p.updated_at
    from public.payments p
    join public.applications a on a.id = p.application_id
    left join public.profiles pr on pr.id = a.applicant_id
    left join auth.users u on u.id = a.applicant_id
    left join public.organizations o on o.id = a.organization_id
    left join public.record_categories c on c.id = a.category_id
    left join public.profiles rb on rb.id = p.refunded_by
    where (v_id is null or p.id = v_id)
      and (v_status is null or p.status = any (v_status))
      and (v_from is null or p.created_at >= v_from)
      and (v_to is null or p.created_at < v_to + 1)
      and (nullif(f ->> 'currency', '') is null or p.currency = upper(f ->> 'currency'))
      and (nullif(f ->> 'country', '') is null or a.country_code = upper(f ->> 'country'))
      and (nullif(btrim(f ->> 'q'), '') is null or a.application_number ilike upper(btrim(f ->> 'q')) || '%')
    order by p.created_at desc, p.id;
end $$;

create or replace function public.payments_list(p_filter jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0)
returns table (
  id uuid, application_id uuid, application_number text, application_status public.application_status,
  applicant_name text, applicant_email text, organization_name text, category_name jsonb, country_code char(2),
  amount integer, currency char(3), status public.payment_status, receipt_url text, failure_reason text,
  refund_reason text, refunded_at timestamptz, refunded_by_name text, stripe_refund_id text,
  created_at timestamptz, updated_at timestamptz, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_finance();
  return query
    select r.*, count(*) over () from public.payment_rows(p_filter) r
    order by r.created_at desc, r.id
    limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.payments_export(p_filter jsonb default '{}'::jsonb)
returns table (
  id uuid, application_id uuid, application_number text, application_status public.application_status,
  applicant_name text, applicant_email text, organization_name text, category_name jsonb, country_code char(2),
  amount integer, currency char(3), status public.payment_status, receipt_url text, failure_reason text,
  refund_reason text, refunded_at timestamptz, refunded_by_name text, stripe_refund_id text,
  created_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_finance();
  if (select count(*) from public.payment_rows(p_filter)) > 10000 then
    raise exception 'EXPORT_TOO_LARGE' using errcode = 'P0001';
  end if;
  return query select * from public.payment_rows(p_filter);
end $$;

create or replace function public.audit_log_list(p_filter jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0)
returns table (
  id bigint, created_at timestamptz, actor_id uuid, actor_name text, actor_email text, action text,
  entity text, entity_id text, old_value jsonb, new_value jsonb, reason text, ip text, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_from date;
  v_to date;
  v_actor text := nullif(btrim(f ->> 'actor'), '');
begin
  perform public.require_super_admin();
  begin
    if nullif(f ->> 'from', '') is not null and f ->> 'from' !~ '^\d{4}-\d{2}-\d{2}$' then raise invalid_datetime_format; end if;
    v_from := nullif(f ->> 'from', '')::date;
    if nullif(f ->> 'to', '') is not null and f ->> 'to' !~ '^\d{4}-\d{2}-\d{2}$' then raise invalid_datetime_format; end if;
    v_to := nullif(f ->> 'to', '')::date;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end;
  return query
    select l.id, l.created_at, l.actor_id, pr.full_name, u.email::text, l.action, l.entity, l.entity_id,
           l.old_value, l.new_value, l.reason, host(l.ip), count(*) over ()
    from public.audit_log l
    left join public.profiles pr on pr.id = l.actor_id
    left join auth.users u on u.id = l.actor_id
    where (nullif(f ->> 'entity', '') is null or l.entity = f ->> 'entity')
      and (nullif(f ->> 'entity_id', '') is null or l.entity_id = f ->> 'entity_id')
      and (nullif(f ->> 'action', '') is null or l.action = f ->> 'action')
      and (v_actor is null or pr.full_name ilike '%' || v_actor || '%' or u.email ilike '%' || v_actor || '%')
      and (v_from is null or l.created_at >= v_from)
      and (v_to is null or l.created_at < v_to + 1)
    order by l.created_at desc, l.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.audit_log_entities() returns setof text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return query select distinct l.entity from public.audit_log l order by 1;
end $$;

revoke execute on function public.payment_rows(jsonb) from public, anon, authenticated;
revoke execute on function public.require_finance(), public.payments_list(jsonb, int, int), public.payments_export(jsonb),
  public.audit_log_list(jsonb, int, int), public.audit_log_entities() from public, anon;
grant execute on function public.require_finance(), public.payments_list(jsonb, int, int), public.payments_export(jsonb),
  public.audit_log_list(jsonb, int, int), public.audit_log_entities() to authenticated;
