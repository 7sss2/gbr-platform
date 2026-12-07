-- Decision D4: the deadline of an evidence request is informational. The applicant gets one reminder
-- in the 48 hours before it (in-app notification + e-mail); nothing happens automatically afterwards.
alter table public.evidence_requests add column reminded_at timestamptz;

create or replace function public.send_evidence_due_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  with due as (
    update public.evidence_requests r set reminded_at = now()
    from public.applications a
    where a.id = r.application_id and a.status = 'additional_evidence'
      and r.resolved_at is null and r.reminded_at is null
      and r.due_at > now() and r.due_at <= now() + interval '48 hours'
    returning a.applicant_id, r.application_id, r.due_at
  )
  insert into public.notifications (user_id, type, payload)
  select applicant_id, 'evidence_due', jsonb_build_object('application_id', application_id, 'due_at', due_at)
  from due;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke execute on function public.send_evidence_due_reminders() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.schedule('evidence-due-reminders', '0 * * * *', $$select public.send_evidence_due_reminders()$$);
