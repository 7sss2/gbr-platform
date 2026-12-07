-- Sub-project 2a: notify staff. notifications_dispatch e-mails both types through `notify`.
create or replace function public.applications_notify_assigned_expert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, type, payload)
  values (new.assigned_expert_id, 'case_assigned',
          jsonb_build_object('application_id', new.id, 'application_number', new.application_number));
  return null;
end $$;

create trigger applications_notify_assigned_expert after update of assigned_expert_id on public.applications
  for each row when (new.assigned_expert_id is not null and new.assigned_expert_id is distinct from old.assigned_expert_id)
  execute function public.applications_notify_assigned_expert();

-- Replaces the version from 20261004001000_review.sql: adds committee notifications.
create or replace function public.applications_status_effects() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, type, payload)
  values (new.applicant_id, 'status_changed',
          jsonb_build_object('application_id', new.id, 'from', old.status, 'to', new.status));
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

revoke execute on function public.applications_notify_assigned_expert() from public, anon, authenticated;
