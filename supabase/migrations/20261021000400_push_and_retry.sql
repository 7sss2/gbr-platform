-- Expo push for record requests (request_new to admins, request_status_changed to the applicant) and a retry job:
-- every 10 minutes the notifications and inbox e-mails that notify did not finish are posted to it again.
alter table public.notifications add column pushed_at timestamptz;

create table public.push_tokens (
  token text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  updated_at timestamptz not null default now()
);
create index push_tokens_user_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;
create policy "own push tokens" on public.push_tokens
  for select to authenticated using (user_id = (select auth.uid()));
create policy "delete own push tokens" on public.push_tokens
  for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.push_tokens from anon;
revoke insert, update, truncate on public.push_tokens from authenticated;

-- A token belongs to the device, so the last user to register it owns it.
create or replace function public.register_push_token(p_token text, p_platform text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_token text := btrim(coalesce(p_token, ''));
begin
  if v_uid is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if char_length(v_token) not between 1 and 200 then
    raise exception 'INVALID_TOKEN' using errcode = '22023';
  end if;
  if p_platform is null or p_platform not in ('ios', 'android') then
    raise exception 'INVALID_PLATFORM' using errcode = '22023';
  end if;
  insert into public.push_tokens (token, user_id, platform) values (v_token, v_uid, p_platform)
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
end $$;

revoke execute on function public.register_push_token(text, text) from public, anon;
grant execute on function public.register_push_token(text, text) to authenticated;

-- Retry: re-post what notify did not finish, 5 minutes to 24 hours after creation.
create or replace function public.redispatch_undelivered() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_key text;
  v_headers jsonb;
  r record;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'notify_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
  if v_url is null or v_key is null then
    raise warning 'redispatch_undelivered: notify_url or service_role_key is missing from the vault';
    return;
  end if;
  v_headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key);
  for r in
    select id from public.notifications
    where delivered_at is null and created_at < now() - interval '5 minutes' and created_at > now() - interval '24 hours'
    order by created_at limit 200
  loop
    perform net.http_post(url := v_url, body := jsonb_build_object('notification_id', r.id), headers := v_headers);
  end loop;
  for r in
    select id from public.record_requests
    where inbox_emailed_at is null and anonymised_at is null
      and created_at < now() - interval '5 minutes' and created_at > now() - interval '24 hours'
    order by created_at limit 200
  loop
    perform net.http_post(url := v_url, body := jsonb_build_object('request_id', r.id), headers := v_headers);
  end loop;
end $$;

revoke execute on function public.redispatch_undelivered() from public, anon, authenticated;
grant execute on function public.redispatch_undelivered() to service_role;

select cron.schedule('redispatch', '*/10 * * * *', $$select public.redispatch_undelivered()$$);
