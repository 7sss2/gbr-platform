create type public.payment_status as enum ('pending', 'paid', 'failed', 'refunded');

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id),
  amount integer not null check (amount > 0),
  currency char(3) not null,
  status public.payment_status not null default 'pending',
  stripe_session_id text unique,
  stripe_payment_intent text,
  receipt_url text,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index payments_one_active_per_application
  on public.payments (application_id) where status in ('pending', 'paid');

create table public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);

create trigger payments_updated_at before update on public.payments
  for each row execute function public.set_updated_at();
create trigger payments_audit after insert or update or delete on public.payments
  for each row execute function public.audit_row();

create or replace function public.application_fee(p_app uuid)
returns table (amount integer, currency char(3))
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' and not public.can_read_application(p_app) then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  return query
    select case when a.organization_id is not null then c.fee_organization else c.fee_individual end,
           c.currency
    from public.applications a join public.record_categories c on c.id = a.category_id
    where a.id = p_app;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
end $$;

create or replace function public.record_stripe_event(p_event_id text, p_type text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.stripe_events (id, type) values (p_event_id, p_type) on conflict (id) do nothing;
  return found;
end $$;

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
    failure_reason = coalesce(p_failure_reason, failure_reason)
  where id = v.id
  returning * into v;
  return v;
end $$;

revoke execute on function public.application_fee(uuid) from public, anon;
grant execute on function public.application_fee(uuid) to authenticated, service_role;
revoke execute on function public.record_stripe_event(text, text),
  public.mark_payment(text, public.payment_status, text, text, text) from public, anon, authenticated;
grant execute on function public.record_stripe_event(text, text),
  public.mark_payment(text, public.payment_status, text, text, text) to service_role;

alter table public.payments enable row level security;
alter table public.stripe_events enable row level security;

create policy "applicant, finance and super admin read payments" on public.payments
  for select to authenticated
  using (
    exists (select 1 from public.applications a where a.id = application_id and a.applicant_id = auth.uid())
    or public.has_role('finance') or public.has_role('super_admin')
  );
revoke insert, update, delete on public.payments from anon, authenticated;
revoke all on public.stripe_events from anon, authenticated;
revoke truncate on public.payments, public.stripe_events from anon, authenticated, service_role;
