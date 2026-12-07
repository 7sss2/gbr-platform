-- Applicants write to GBR only after submitting (decision D6); a draft has nobody to answer.
create or replace function public.application_accepts_messages(p_app uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.applications a where a.id = p_app and a.status <> 'draft');
$$;
revoke execute on function public.application_accepts_messages(uuid) from public, anon;
grant execute on function public.application_accepts_messages(uuid) to authenticated;

drop policy "post messages on readable cases" on public.messages;
create policy "post messages on submitted cases" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.can_read_application(application_id)
              and public.application_accepts_messages(application_id));
