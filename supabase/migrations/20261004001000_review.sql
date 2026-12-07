create type public.review_recommendation as enum ('approve', 'reject', 'committee');
create type public.committee_vote as enum ('approve', 'reject', 'abstain');

create table public.evidence_requests (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete cascade,
  requested_by uuid not null references auth.users (id),
  message text not null check (char_length(message) between 1 and 5000),
  due_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.expert_reviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id),
  expert_id uuid not null references auth.users (id),
  assessment text not null check (char_length(assessment) between 1 and 20000),
  recommendation public.review_recommendation not null,
  created_at timestamptz not null default now()
);
create trigger expert_reviews_immutable before update or delete on public.expert_reviews
  for each row execute function public.forbid_mutation();
create trigger expert_reviews_no_truncate before truncate on public.expert_reviews
  for each statement execute function public.forbid_mutation();

create table public.committee_reviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id),
  member_id uuid not null default auth.uid() references auth.users (id),
  vote public.committee_vote not null,
  comment text check (char_length(comment) <= 5000),
  created_at timestamptz not null default now(),
  unique (application_id, member_id)
);
create trigger committee_reviews_immutable before update or delete on public.committee_reviews
  for each row execute function public.forbid_mutation();
create trigger committee_reviews_no_truncate before truncate on public.committee_reviews
  for each statement execute function public.forbid_mutation();

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete cascade,
  sender_id uuid not null default auth.uid() references auth.users (id),
  body text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index messages_app_idx on public.messages (application_id, created_at);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

create table public.appeals (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id),
  reason text not null check (char_length(reason) between 1 and 10000),
  status text not null default 'open' check (status in ('open', 'accepted', 'dismissed')),
  created_at timestamptz not null default now()
);

create trigger evidence_requests_audit after insert or update on public.evidence_requests
  for each row execute function public.audit_row();
create trigger expert_reviews_audit after insert on public.expert_reviews
  for each row execute function public.audit_row();
create trigger committee_reviews_audit after insert on public.committee_reviews
  for each row execute function public.audit_row();
create trigger messages_audit after insert on public.messages
  for each row execute function public.audit_row();
create trigger appeals_audit after insert or update on public.appeals
  for each row execute function public.audit_row();

-- Status change side effects: notify applicant, resolve evidence requests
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
  return null;
end $$;
create trigger applications_status_effects after update of status on public.applications
  for each row when (old.status is distinct from new.status)
  execute function public.applications_status_effects();

create or replace function public.request_additional_evidence(
  p_app uuid, p_message text, p_due_at timestamptz default null
) returns public.evidence_requests
language plpgsql security definer set search_path = '' as $$
declare
  v public.evidence_requests;
begin
  perform public.transition_application(p_app, 'additional_evidence', p_message);
  insert into public.evidence_requests (application_id, requested_by, message, due_at)
  values (p_app, auth.uid(), p_message, p_due_at)
  returning * into v;
  return v;
end $$;

create or replace function public.submit_expert_review(
  p_app uuid, p_assessment text, p_recommendation public.review_recommendation
) returns public.expert_reviews
language plpgsql security definer set search_path = '' as $$
declare
  v public.expert_reviews;
begin
  if not (public.has_role('expert') and exists (
            select 1 from public.applications a
            where a.id = p_app and a.assigned_expert_id = auth.uid() and a.status = 'under_review')) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  insert into public.expert_reviews (application_id, expert_id, assessment, recommendation)
  values (p_app, auth.uid(), p_assessment, p_recommendation)
  returning * into v;
  if p_recommendation = 'committee' then
    perform public.transition_application(p_app, 'committee_review', 'Referred by expert');
  end if;
  return v;
end $$;

revoke execute on function public.request_additional_evidence(uuid, text, timestamptz),
  public.submit_expert_review(uuid, text, public.review_recommendation) from public, anon;
grant execute on function public.request_additional_evidence(uuid, text, timestamptz),
  public.submit_expert_review(uuid, text, public.review_recommendation) to authenticated;

alter table public.evidence_requests enable row level security;
alter table public.expert_reviews enable row level security;
alter table public.committee_reviews enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;
alter table public.appeals enable row level security;

create policy "read evidence requests of readable cases" on public.evidence_requests
  for select to authenticated using (public.can_read_application(application_id));
create policy "reviewers read expert reviews" on public.expert_reviews
  for select to authenticated using (public.can_review_application(application_id));
create policy "reviewers read committee reviews" on public.committee_reviews
  for select to authenticated using (public.can_review_application(application_id));
create policy "committee votes on referred cases" on public.committee_reviews
  for insert to authenticated
  with check (member_id = auth.uid() and public.has_role('committee') and exists (
    select 1 from public.applications a where a.id = application_id and a.status = 'committee_review'
      and a.applicant_id <> auth.uid()));

create policy "read messages of readable cases" on public.messages
  for select to authenticated using (public.can_read_application(application_id));
create policy "post messages on readable cases" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.can_read_application(application_id));
create policy "recipients mark messages read" on public.messages
  for update to authenticated
  using (sender_id <> auth.uid() and public.can_read_application(application_id));

create policy "own notifications" on public.notifications
  for select to authenticated using (user_id = auth.uid());
create policy "mark own notifications read" on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "read appeals of readable cases" on public.appeals
  for select to authenticated using (public.can_read_application(application_id));
create policy "applicant appeals own rejected case" on public.appeals
  for insert to authenticated
  with check (status = 'open' and exists (
    select 1 from public.applications a
    where a.id = application_id and a.applicant_id = auth.uid() and a.status = 'rejected'));

revoke insert, update, delete on public.evidence_requests, public.expert_reviews,
  public.notifications from anon, authenticated;
revoke insert, update, delete on public.committee_reviews, public.appeals from anon, authenticated;
revoke insert, update, delete on public.messages from anon, authenticated;
revoke truncate on public.evidence_requests, public.expert_reviews, public.committee_reviews,
  public.messages, public.notifications, public.appeals from anon, authenticated, service_role;
grant insert (application_id, vote, comment) on public.committee_reviews to authenticated;
grant insert (application_id, reason) on public.appeals to authenticated;
grant insert (application_id, body) on public.messages to authenticated;
grant update (read_at) on public.messages to authenticated;
grant update (read_at) on public.notifications to authenticated;
