-- I1: a project bootstrapped before KZ part A ran the seed earlier and has no policy_versions row. Then
-- current_policy_version() is null, nobody has a current consent, policy_version_publish needs a super admin whose
-- has_role needs consent, and consent_give(null) hit a not-null error: a lockout. Insert the same placeholder as
-- supabase/seed.sql, only when the table is empty (the seed insert is `on conflict do nothing`).

create or replace function public.policy_placeholder_ensure() returns void
language sql security definer set search_path = '' as $$
  insert into public.policy_versions (version, published_at, url, sha256)
  select '2026-10-17-draft', '2026-10-17', '<PORTAL>/privacy', 'draft'
  where not exists (select 1 from public.policy_versions);
$$;
revoke execute on function public.policy_placeholder_ensure() from public, anon, authenticated, service_role;

select public.policy_placeholder_ensure();

-- No current version is a bad request, not a not-null violation on insert.
create or replace function public.consent_give(p_purpose public.consent_purpose, p_version text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_current text := public.current_policy_version();
begin
  if v_uid is null then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  if v_current is null or p_version is distinct from v_current then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.consents c
             where c.user_id = v_uid and c.purpose = p_purpose
               and c.policy_version = p_version and c.withdrawn_at is null) then
    return;
  end if;
  insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at, ip, user_agent)
  values ('user', v_uid, p_purpose, p_version, now(), public.request_ip(),
          current_setting('request.headers', true)::jsonb ->> 'user-agent');
end $$;
