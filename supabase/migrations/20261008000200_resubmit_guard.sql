-- Decision D5: the applicant returns a case only after answering the open evidence request
-- with a new evidence version or a message. Staff and system transitions are not checked.
create or replace function public.applications_resubmit_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_since timestamptz;
begin
  if auth.role() = 'service_role' or public.has_role('super_admin') then
    return new;
  end if;
  select max(r.created_at) into v_since from public.evidence_requests r
  where r.application_id = new.id and r.resolved_at is null;
  if v_since is null then
    return new;
  end if;
  if not exists (
       select 1 from public.evidence_versions v
       join public.evidence_files f on f.id = v.evidence_file_id
       where f.application_id = new.id and v.created_at >= v_since)
     and not exists (
       select 1 from public.messages m
       where m.application_id = new.id and m.sender_id = new.applicant_id and m.created_at >= v_since) then
    raise exception 'RESPONSE_REQUIRED' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger applications_resubmit_guard before update of status on public.applications
  for each row when (old.status = 'additional_evidence' and new.status = 'under_review')
  execute function public.applications_resubmit_guard();
