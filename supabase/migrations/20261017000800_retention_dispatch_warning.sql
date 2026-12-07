-- retention_dispatch reports a missing Vault secret with a warning (Postgres log, cron run details)
-- instead of doing nothing silently; it still does not fail.
create or replace function public.retention_dispatch() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'retention_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
  if v_url is null or v_key is null then
    raise warning 'retention_dispatch skipped: Vault secret % is missing',
      concat_ws(' and ', case when v_url is null then 'retention_url' end,
                         case when v_key is null then 'service_role_key' end);
    return;
  end if;
  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key)
  );
end $$;
