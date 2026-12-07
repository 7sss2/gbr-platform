-- Decision D3: a message from GBR staff notifies the applicant (and, through notifications_dispatch,
-- e-mails them). A burst of messages yields one unread notification per case, not one per message.
create or replace function public.messages_notify_applicant() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_applicant uuid;
begin
  select a.applicant_id into v_applicant from public.applications a where a.id = new.application_id;
  if v_applicant is null or new.sender_id = v_applicant then
    return null;
  end if;
  if exists (select 1 from public.notifications n
             where n.user_id = v_applicant and n.type = 'message_received' and n.read_at is null
               and n.payload ->> 'application_id' = new.application_id::text) then
    return null;
  end if;
  insert into public.notifications (user_id, type, payload)
  values (v_applicant, 'message_received',
          jsonb_build_object('application_id', new.application_id, 'message_id', new.id));
  return null;
end $$;

create trigger messages_notify_applicant after insert on public.messages
  for each row execute function public.messages_notify_applicant();
