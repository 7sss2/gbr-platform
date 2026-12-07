-- 2b-2b: refunds. A refunded payment withdraws an undecided application, whichever path refunded it
-- (the portal through payment-refund, or the Stripe dashboard through the charge.refunded webhook).

create or replace function public.refundable_status(s public.application_status) returns boolean
language sql immutable set search_path = '' as $$
  select s in ('draft', 'submitted', 'pre_check', 'under_review', 'additional_evidence', 'committee_review');
$$;

insert into public.status_transitions (from_status, to_status, actor)
select s, 'withdrawn', 'system'
from unnest(enum_range(null::public.application_status)) s
where public.refundable_status(s);

alter table public.payments
  add column refund_reason text,
  add column refunded_by uuid references auth.users (id) on delete set null,
  add column refunded_at timestamptz,
  add column stripe_refund_id text unique;
update public.payments set refunded_at = updated_at where status = 'refunded' and refunded_at is null;
alter table public.payments add constraint payments_refunded_at_required
  check (status <> 'refunded' or refunded_at is not null);

-- Replaces the version from 20261004000800_payments.sql: stamps refunded_at.
create or replace function public.mark_payment(
  p_session_id text, p_status public.payment_status,
  p_payment_intent text default null, p_receipt_url text default null, p_failure_reason text default null
) returns public.payments
language plpgsql security definer set search_path = '' as $$
declare
  v public.payments;
begin
  select * into v from public.payments where stripe_session_id = p_session_id for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = p_status then
    return v;
  end if;
  if not ((v.status = 'pending' and p_status in ('paid', 'failed'))
          or (v.status = 'paid' and p_status = 'refunded')) then
    raise exception 'INVALID_PAYMENT_TRANSITION' using errcode = 'P0001',
      detail = format('%s -> %s', v.status, p_status);
  end if;
  update public.payments set
    status = p_status,
    stripe_payment_intent = coalesce(p_payment_intent, stripe_payment_intent),
    receipt_url = coalesce(p_receipt_url, receipt_url),
    failure_reason = coalesce(p_failure_reason, failure_reason),
    refunded_at = case when p_status = 'refunded' then now() else refunded_at end
  where id = v.id
  returning * into v;
  return v;
end $$;

create or replace function public.payments_refund_effects() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications;
begin
  select * into v_app from public.applications where id = new.application_id for update;
  if public.refundable_status(v_app.status) then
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

create trigger payments_refund_effects after update of status on public.payments
  for each row when (new.status = 'refunded' and old.status is distinct from 'refunded')
  execute function public.payments_refund_effects();

create or replace function public.payment_refund_check(p_payment uuid)
returns table (payment_intent text, amount integer, currency char(3), application_id uuid)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v public.payments;
  v_status public.application_status;
begin
  select * into v from public.payments p where p.id = p_payment;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = 'refunded' then
    raise exception 'ALREADY_REFUNDED' using errcode = 'P0001';
  end if;
  select a.status into v_status from public.applications a where a.id = v.application_id;
  if v.status <> 'paid' or v.stripe_payment_intent is null or not public.refundable_status(v_status) then
    raise exception 'REFUND_NOT_ALLOWED' using errcode = 'P0001',
      detail = format('payment %s, application %s', v.status, v_status);
  end if;
  return query select v.stripe_payment_intent, v.amount, v.currency, v.application_id;
end $$;

create or replace function public.payment_record_refund(p_payment uuid, p_refund_id text, p_reason text, p_actor uuid)
returns public.payments
language plpgsql security definer set search_path = '' as $$
declare
  v public.payments;
begin
  select * into v from public.payments where id = p_payment for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v.status = 'refunded' then
    if v.stripe_refund_id = p_refund_id then
      return v;
    end if;
    if v.stripe_refund_id is not null then
      raise exception 'ALREADY_REFUNDED' using errcode = 'P0001';
    end if;
    -- charge.refunded got here first: keep its status, add who, why and the refund id
    update public.payments set stripe_refund_id = p_refund_id, refund_reason = p_reason, refunded_by = p_actor
    where id = p_payment returning * into v;
    perform public.log_action_as('refund_reason_added', 'payments', p_payment::text, p_actor, p_reason,
      jsonb_build_object('stripe_refund_id', p_refund_id));
    update public.notifications set payload = payload || jsonb_build_object('reason', p_reason)
    where type = 'application_withdrawn' and emailed_at is null
      and payload ->> 'application_id' = v.application_id::text;
    return v;
  end if;
  if v.status <> 'paid' then
    raise exception 'INVALID_PAYMENT_TRANSITION' using errcode = 'P0001',
      detail = format('%s -> refunded', v.status);
  end if;
  update public.payments set status = 'refunded', refund_reason = p_reason, refunded_by = p_actor,
    refunded_at = now(), stripe_refund_id = p_refund_id
  where id = p_payment returning * into v;
  perform public.log_action_as('refund', 'payments', p_payment::text, p_actor, p_reason,
    jsonb_build_object('stripe_refund_id', p_refund_id, 'amount', v.amount, 'currency', v.currency));
  return v;
end $$;

-- Replaces the version from 20261008000600_staff_notifications.sql: withdrawn gets its own notification.
create or replace function public.applications_status_effects() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.payments;
begin
  if new.status = 'withdrawn' then
    select * into v_pay from public.payments
    where application_id = new.id and status = 'refunded' order by refunded_at desc nulls last limit 1;
    insert into public.notifications (user_id, type, payload)
    values (new.applicant_id, 'application_withdrawn',
            jsonb_build_object('application_id', new.id, 'application_number', new.application_number,
                               'amount', v_pay.amount, 'currency', v_pay.currency, 'reason', v_pay.refund_reason));
  else
    insert into public.notifications (user_id, type, payload)
    values (new.applicant_id, 'status_changed',
            jsonb_build_object('application_id', new.id, 'from', old.status, 'to', new.status));
  end if;
  if old.status = 'additional_evidence' then
    update public.evidence_requests set resolved_at = now()
    where application_id = new.id and resolved_at is null;
  end if;
  if new.status = 'committee_review' then
    insert into public.notifications (user_id, type, payload)
    select distinct s.user_id, 'committee_review',
           jsonb_build_object('application_id', new.id, 'application_number', new.application_number)
    from public.staff_roles s
    where s.role = 'committee' and s.user_id <> new.applicant_id;
  end if;
  return null;
end $$;

-- Replaces the version from 20261008000500_staff_queue.sql: withdrawn is finished.
create or replace function public.staff_bucket(
  p_status public.application_status, p_assigned uuid, p_uid uuid, p_latest public.review_recommendation,
  p_voted boolean, p_is_admin boolean, p_is_expert boolean, p_is_committee boolean
) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_status in ('draft', 'submitted', 'pre_check') then null
    when p_is_expert and p_assigned = p_uid and p_status = 'under_review' then 'todo'
    when p_status in ('approved', 'rejected', 'certified', 'withdrawn') then 'finished'
    when p_is_admin then case
      when p_status in ('under_review', 'additional_evidence') and p_assigned is null then 'unassigned'
      when p_status = 'committee_review' then 'decision'
      when p_status = 'under_review' and p_latest in ('approve', 'reject') then 'decision'
      when p_status = 'additional_evidence' then 'waiting'
      else 'review' end
    when p_is_expert and p_assigned = p_uid then
      case when p_status = 'additional_evidence' then 'waiting' else 'finished' end
    when p_is_committee and p_status = 'committee_review' then
      case when p_voted then 'voted' else 'vote' end
    else null end;
$$;

-- Replaces the version from 20261004000500_transitions.sql: a withdrawn case cannot be assigned.
create or replace function public.assign_expert(p_app uuid, p_expert uuid) returns public.applications
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications;
begin
  if not public.has_role('super_admin') then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.staff_roles s where s.user_id = p_expert and s.role = 'expert') then
    raise exception 'NOT_AN_EXPERT' using errcode = 'P0001';
  end if;
  -- nobody reviews their own case
  if exists (select 1 from public.applications a where a.id = p_app and a.applicant_id = p_expert) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  update public.applications set assigned_expert_id = p_expert
  where id = p_app and status not in ('draft', 'approved', 'rejected', 'certified', 'withdrawn')
  returning * into v_app;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform public.log_action('assign_expert', 'applications', p_app::text, null,
    jsonb_build_object('expert_id', p_expert));
  return v_app;
end $$;

revoke execute on function public.payments_refund_effects() from public, anon, authenticated;
revoke execute on function public.payment_refund_check(uuid), public.payment_record_refund(uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.payment_refund_check(uuid), public.payment_record_refund(uuid, text, text, uuid)
  to service_role;
