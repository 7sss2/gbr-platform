-- KZ data residency, part A: consent log with policy versions (spec 5.1).

create type public.consent_purpose as enum ('pd_processing', 'public_registry');

create table public.policy_versions (
  version text primary key,
  published_at timestamptz not null default now(),
  url text not null,
  sha256 text not null
);

create table public.consents (
  id uuid primary key default gen_random_uuid(),
  subject_kind text not null check (subject_kind in ('user', 'witness')),
  user_id uuid references auth.users (id),
  witness_id uuid references public.witnesses (id),
  purpose public.consent_purpose not null,
  policy_version text not null references public.policy_versions (version),
  granted_at timestamptz not null,
  ip inet,
  user_agent text,
  withdrawn_at timestamptz,
  check ((user_id is not null)::int + (witness_id is not null)::int = 1)
);
create index consents_user_idx on public.consents (user_id, purpose) where user_id is not null;
create index consents_witness_idx on public.consents (witness_id, purpose) where witness_id is not null;

alter table public.policy_versions enable row level security;
alter table public.consents enable row level security;

create policy "policy versions readable" on public.policy_versions
  for select to anon, authenticated using (true);
create policy "user reads own consents" on public.consents
  for select to authenticated using (user_id = auth.uid());
create policy "super admin reads consents" on public.consents
  for select to authenticated using (public.has_role('super_admin'));

revoke insert, update, delete on public.policy_versions from anon, authenticated;
revoke all on public.consents from anon, authenticated;
grant select on public.consents to authenticated;

create trigger policy_versions_audit after insert or update or delete on public.policy_versions
  for each row execute function public.audit_row();

create or replace function public.current_policy_version() returns text
language sql stable security definer set search_path = '' as $$
  select version from public.policy_versions order by published_at desc, version desc limit 1;
$$;

create or replace function public.has_current_consent(
  p_uid uuid, p_purpose public.consent_purpose default 'pd_processing'
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.consents c
    where c.user_id = p_uid and c.purpose = p_purpose
      and c.policy_version = public.current_policy_version()
      and c.withdrawn_at is null);
$$;

create or replace function public.policy_version_publish(p_version text, p_url text, p_sha256 text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  insert into public.policy_versions (version, url, sha256) values (p_version, p_url, p_sha256);
  perform public.log_action('policy_version_publish', 'policy_versions', p_version, null,
    jsonb_build_object('url', p_url, 'sha256', p_sha256));
end $$;

create or replace function public.consent_give(p_purpose public.consent_purpose, p_version text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  if p_version is distinct from public.current_policy_version() then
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

create or replace function public.consent_withdraw(p_purpose public.consent_purpose) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  update public.consents set withdrawn_at = now()
  where user_id = auth.uid() and purpose = p_purpose and withdrawn_at is null;
end $$;

create or replace function public.consent_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'current_version', public.current_policy_version(),
    'pd_processing', public.has_current_consent(auth.uid(), 'pd_processing'),
    'public_registry', public.has_current_consent(auth.uid(), 'public_registry'));
$$;

revoke execute on function public.current_policy_version(),
  public.has_current_consent(uuid, public.consent_purpose),
  public.policy_version_publish(text, text, text),
  public.consent_give(public.consent_purpose, text),
  public.consent_withdraw(public.consent_purpose),
  public.consent_status() from public, anon;
grant execute on function public.current_policy_version(),
  public.has_current_consent(uuid, public.consent_purpose),
  public.policy_version_publish(text, text, text),
  public.consent_give(public.consent_purpose, text),
  public.consent_withdraw(public.consent_purpose),
  public.consent_status() to authenticated, service_role;
