create table public.status_transitions (
  from_status public.application_status not null,
  to_status public.application_status not null,
  actor text not null check (actor in ('applicant', 'expert', 'committee', 'super_admin', 'system')),
  primary key (from_status, to_status, actor)
);
alter table public.status_transitions enable row level security;
create policy "transitions readable" on public.status_transitions for select to authenticated using (true);
revoke insert, update, delete on public.status_transitions from anon, authenticated;

insert into public.status_transitions (from_status, to_status, actor) values
  ('draft', 'submitted', 'system'),
  ('submitted', 'pre_check', 'system'),
  ('pre_check', 'under_review', 'system'),
  ('pre_check', 'draft', 'system'),
  ('under_review', 'additional_evidence', 'expert'),
  ('under_review', 'additional_evidence', 'super_admin'),
  ('additional_evidence', 'under_review', 'applicant'),
  ('additional_evidence', 'under_review', 'super_admin'),
  ('under_review', 'committee_review', 'expert'),
  ('under_review', 'committee_review', 'super_admin'),
  ('under_review', 'approved', 'super_admin'),
  ('under_review', 'rejected', 'super_admin'),
  -- committee votes are advisory: only the super admin decides (spec §11)
  ('committee_review', 'approved', 'super_admin'),
  ('committee_review', 'rejected', 'super_admin'),
  ('approved', 'certified', 'system'),
  ('rejected', 'appeal', 'applicant'),
  ('appeal', 'under_review', 'super_admin'),
  ('appeal', 'rejected', 'super_admin');

create or replace function public.transition_application(
  p_app uuid, p_to public.application_status, p_reason text default null
) returns public.applications
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.applications;
  v_from public.application_status;
  v_allowed boolean;
  v_holder text;
  v_number text;
  v_seq bigint;
begin
  select * into v_app from public.applications where id = p_app for update;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_from := v_app.status;

  select exists (
    select 1 from public.status_transitions t
    where t.from_status = v_from and t.to_status = p_to and (
         (t.actor = 'system' and auth.role() = 'service_role')
      or (t.actor = 'applicant' and v_app.applicant_id = auth.uid())
      or (t.actor = 'expert' and public.has_role('expert') and v_app.assigned_expert_id = auth.uid()
          -- an expert refers to committee only by filing a review (submit_expert_review, same transaction).
          -- expert_reviews is created in a later migration; plpgsql resolves it at run time.
          and (p_to <> 'committee_review' or exists (
                select 1 from public.expert_reviews r
                where r.application_id = p_app and r.expert_id = auth.uid()
                  and r.recommendation = 'committee' and r.created_at = now())))
      or (t.actor = 'committee' and public.has_role('committee'))
      or (t.actor = 'super_admin' and public.has_role('super_admin'))
    )
  ) into v_allowed;

  if not v_allowed then
    raise exception 'TRANSITION_NOT_ALLOWED' using errcode = 'P0001',
      detail = format('%s -> %s', v_from, p_to);
  end if;

  if p_to = 'submitted' then
    -- snapshot the public holder name: organization name, else the applicant's full name
    v_holder := coalesce(
      (select o.name from public.organizations o where o.id = v_app.organization_id),
      (select p.full_name from public.profiles p where p.id = v_app.applicant_id));
    if v_holder is null or btrim(v_holder) = '' then
      raise exception 'HOLDER_NAME_REQUIRED' using errcode = 'P0001';
    end if;
    v_holder := btrim(v_holder);
    if v_app.application_number is null then
      v_seq := nextval('public.application_number_seq');
      v_number := format('APP-%s-%s', to_char(now(), 'YYYY'),
                         lpad(v_seq::text, greatest(6, length(v_seq::text)), '0'));
    end if;
  end if;

  update public.applications a set
    status = p_to,
    submitted_at = case when p_to = 'submitted' then coalesce(a.submitted_at, now()) else a.submitted_at end,
    holder_name = case when p_to = 'submitted' then v_holder else a.holder_name end,
    application_number = coalesce(a.application_number, v_number)
  where a.id = p_app
  returning * into v_app;

  perform public.log_action('status_change', 'applications', p_app::text, p_reason,
    jsonb_build_object('from', v_from, 'to', p_to));
  return v_app;
end $$;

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
  where id = p_app and status not in ('draft', 'approved', 'rejected', 'certified')
  returning * into v_app;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform public.log_action('assign_expert', 'applications', p_app::text, null,
    jsonb_build_object('expert_id', p_expert));
  return v_app;
end $$;

revoke execute on function public.transition_application(uuid, public.application_status, text),
  public.assign_expert(uuid, uuid) from public, anon;
grant execute on function public.transition_application(uuid, public.application_status, text)
  to authenticated, service_role;
grant execute on function public.assign_expert(uuid, uuid) to authenticated;
