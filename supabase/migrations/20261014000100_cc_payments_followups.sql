-- 2b-2b follow-ups: refund reason checks, literal search text, a one-scan export, refund.failed in one call.

-- An ISO date (YYYY-MM-DD) from a filter; empty is null, anything else is BAD_REQUEST.
create or replace function public.iso_date(p text) returns date
language plpgsql stable set search_path = '' as $$
begin
  if nullif(p, '') is null then
    return null;
  end if;
  if p !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  return p::date;
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'BAD_REQUEST' using errcode = 'P0001';
end $$;

-- Search text matches literally: % and _ are not wildcards.
create or replace function public.like_escape(p text) returns text
language sql immutable set search_path = '' as $$
  select replace(replace(replace(p, '\', '\\'), '%', '\%'), '_', '\_');
$$;

-- One payment intent belongs to one payment (the webhook looks payments up by it).
create unique index payments_stripe_payment_intent_key on public.payments (stripe_payment_intent)
  where stripe_payment_intent is not null;

-- Replaces the version from 20261013000700: iso_date and literal search text.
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
  v_from date := public.iso_date(f ->> 'from');
  v_to date := public.iso_date(f ->> 'to');
  v_q text := nullif(btrim(f ->> 'q'), '');
begin
  begin
    v_id := nullif(f ->> 'id', '')::uuid;
    if f ? 'status' then
      v_status := array(select jsonb_array_elements_text(f -> 'status'))::public.payment_status[];
    end if;
  exception when invalid_text_representation or invalid_parameter_value then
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
      and (v_q is null or a.application_number ilike public.like_escape(upper(v_q)) || '%')
    order by p.created_at desc, p.id;
end $$;

-- Replaces the version from 20261013000700: one scan; raising after RETURN QUERY discards the rows.
create or replace function public.payments_export(p_filter jsonb default '{}'::jsonb)
returns table (
  id uuid, application_id uuid, application_number text, application_status public.application_status,
  applicant_name text, applicant_email text, organization_name text, category_name jsonb, country_code char(2),
  amount integer, currency char(3), status public.payment_status, receipt_url text, failure_reason text,
  refund_reason text, refunded_at timestamptz, refunded_by_name text, stripe_refund_id text,
  created_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  n bigint;
begin
  perform public.require_finance();
  return query select * from public.payment_rows(p_filter) limit 10001;
  get diagnostics n = row_count;
  if n > 10000 then
    raise exception 'EXPORT_TOO_LARGE' using errcode = 'P0001';
  end if;
end $$;

-- Replaces the version from 20261013000700: iso_date and a literal actor filter.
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
  v_actor text := '%' || public.like_escape(nullif(btrim(f ->> 'actor'), '')) || '%';
begin
  perform public.require_super_admin();
  v_from := public.iso_date(f ->> 'from');
  v_to := public.iso_date(f ->> 'to');
  return query
    select l.id, l.created_at, l.actor_id, pr.full_name, u.email::text, l.action, l.entity, l.entity_id,
           l.old_value, l.new_value, l.reason, host(l.ip), count(*) over ()
    from public.audit_log l
    left join public.profiles pr on pr.id = l.actor_id
    left join auth.users u on u.id = l.actor_id
    where (nullif(f ->> 'entity', '') is null or l.entity = f ->> 'entity')
      and (nullif(f ->> 'entity_id', '') is null or l.entity_id = f ->> 'entity_id')
      and (nullif(f ->> 'action', '') is null or l.action = f ->> 'action')
      and (v_actor is null or pr.full_name ilike v_actor or u.email ilike v_actor)
      and (v_from is null or l.created_at >= v_from)
      and (v_to is null or l.created_at < v_to + 1)
    order by l.created_at desc, l.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- Replaces the version from 20261013000600: the reason is 5–500 characters and stored trimmed.
create or replace function public.payment_record_refund(p_payment uuid, p_refund_id text, p_reason text, p_actor uuid)
returns public.payments
language plpgsql security definer set search_path = '' as $$
declare
  v public.payments;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into v from public.payments where id = p_payment for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if char_length(v_reason) not between 5 and 500 then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  if v.status = 'refunded' then
    if v.stripe_refund_id = p_refund_id then
      return v;
    end if;
    if v.stripe_refund_id is not null then
      raise exception 'ALREADY_REFUNDED' using errcode = 'P0001';
    end if;
    -- charge.refunded got here first: keep its status, add who, why and the refund id
    update public.payments set stripe_refund_id = p_refund_id, refund_reason = v_reason, refunded_by = p_actor
    where id = p_payment returning * into v;
    perform public.log_action_as('refund_reason_added', 'payments', p_payment::text, p_actor, v_reason,
      jsonb_build_object('stripe_refund_id', p_refund_id));
    update public.notifications set payload = payload || jsonb_build_object('reason', v_reason)
    where type = 'application_withdrawn' and emailed_at is null
      and payload ->> 'application_id' = v.application_id::text;
    return v;
  end if;
  if v.status <> 'paid' then
    raise exception 'INVALID_PAYMENT_TRANSITION' using errcode = 'P0001',
      detail = format('%s -> refunded', v.status);
  end if;
  update public.payments set status = 'refunded', refund_reason = v_reason, refunded_by = p_actor,
    refunded_at = now(), stripe_refund_id = p_refund_id
  where id = p_payment returning * into v;
  perform public.log_action_as('refund', 'payments', p_payment::text, p_actor, v_reason,
    jsonb_build_object('stripe_refund_id', p_refund_id, 'amount', v.amount, 'currency', v.currency));
  return v;
end $$;

-- Replaces the version from 20261013000600: a refund on an already withdrawn case is only logged.
create or replace function public.payments_refund_effects() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications;
begin
  select * into v_app from public.applications where id = new.application_id for update;
  if v_app.status = 'withdrawn' then
    perform public.log_action('refund_after_withdrawal', 'applications', v_app.id::text, null,
      jsonb_build_object('payment_id', new.id));
  elsif public.refundable_status(v_app.status) then
    update public.applications set status = 'withdrawn' where id = v_app.id;
    perform public.log_action('status_change', 'applications', v_app.id::text,
      coalesce(new.refund_reason, 'payment refunded'),
      jsonb_build_object('from', v_app.status, 'to', 'withdrawn', 'payment_id', new.id));
  else
    perform public.log_action('refund_after_decision', 'applications', v_app.id::text, null,
      jsonb_build_object('payment_id', new.id, 'status', v_app.status));
    insert into public.notifications (user_id, type, payload)
    select distinct s.user_id, 'refund_after_decision',
      jsonb_build_object('payment_id', new.id, 'application_id', v_app.id, 'application_number', v_app.application_number)
    from public.staff_roles s where s.role in ('finance', 'super_admin');
  end if;
  return null;
end $$;

-- Stripe refund.failed: one audit row and one notification per finance or super admin user per event,
-- in one transaction; the lock serialises concurrent deliveries of the same event.
create or replace function public.payment_refund_failed(p_intent text, p_event_id text, p_refund_id text, p_reason text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.payments;
  v_number text;
begin
  perform pg_advisory_xact_lock(hashtextextended('refund_failed:' || p_event_id, 0));
  select * into v_pay from public.payments where stripe_payment_intent = p_intent;
  if not found then
    return false;
  end if;
  if exists (select 1 from public.audit_log l where l.action = 'refund_failed' and l.entity = 'payments'
             and l.entity_id = v_pay.id::text and l.new_value ->> 'event_id' = p_event_id) then
    return false;
  end if;
  perform public.log_action_as('refund_failed', 'payments', v_pay.id::text, null, p_reason,
    jsonb_build_object('event_id', p_event_id, 'refund_id', p_refund_id));
  select a.application_number into v_number from public.applications a where a.id = v_pay.application_id;
  insert into public.notifications (user_id, type, payload)
  select distinct s.user_id, 'refund_failed',
    jsonb_build_object('payment_id', v_pay.id, 'application_id', v_pay.application_id,
                       'application_number', v_number, 'reason', p_reason)
  from public.staff_roles s where s.role in ('finance', 'super_admin');
  return true;
end $$;

revoke execute on function public.iso_date(text), public.like_escape(text),
  public.refundable_status(public.application_status) from public, anon, authenticated;
revoke execute on function public.payment_refund_failed(text, text, text, text) from public, anon, authenticated;
grant execute on function public.payment_refund_failed(text, text, text, text) to service_role;
