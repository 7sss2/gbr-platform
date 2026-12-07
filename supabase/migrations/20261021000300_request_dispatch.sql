-- Request e-mails: the staff inbox e-mail is posted to the notify function after a request is created,
-- and notify marks every notification it has finished handling (delivered_at) so a retry job can find the rest.
alter table public.notifications add column delivered_at timestamptz;

create or replace function public.record_requests_dispatch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_key text;
begin
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'notify_url';
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
    if v_url is null or v_key is null then
      return null;
    end if;
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('request_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key)
    );
  exception when others then
    -- the e-mail side channel must never abort the transaction that created the request
    raise warning 'record_requests_dispatch failed: %', sqlerrm;
  end;
  return null;
end $$;

create trigger record_requests_dispatch after insert on public.record_requests
  for each row execute function public.record_requests_dispatch();
