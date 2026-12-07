-- Rate limiting (fixed windows) for public Edge Functions
create table public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits integer not null,
  primary key (key, window_start)
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits integer;
begin
  insert into public.rate_limits (key, window_start, hits) values (p_key, v_window, 1)
  on conflict (key, window_start) do update set hits = public.rate_limits.hits + 1
  returning hits into v_hits;
  delete from public.rate_limits where window_start < now() - interval '1 day';
  return v_hits <= p_limit;
end $$;

-- Audit entries written by Edge Functions on behalf of a real actor
create or replace function public.log_action_as(
  p_action text, p_entity text, p_entity_id text,
  p_actor uuid default null, p_reason text default null, p_data jsonb default null,
  p_ip inet default null, p_request_id text default null
) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_id, action, entity, entity_id, new_value, reason, ip, request_id)
  values (p_actor, p_action, p_entity, p_entity_id, p_data, p_reason, p_ip, p_request_id);
$$;

-- Storage metadata lookup for evidence-finalize
create or replace function public.evidence_object_meta(p_path text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select o.metadata from storage.objects o where o.bucket_id = 'evidence' and o.name = p_path;
$$;

revoke execute on function public.hit_rate_limit(text, integer, integer),
  public.log_action_as(text, text, text, uuid, text, jsonb, inet, text),
  public.evidence_object_meta(text) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer),
  public.log_action_as(text, text, text, uuid, text, jsonb, inet, text),
  public.evidence_object_meta(text) to service_role;

-- Server-side hash verification results (versions themselves are immutable)
create table public.evidence_hash_checks (
  version_id uuid primary key references public.evidence_versions (id) on delete cascade,
  verified boolean not null,
  server_sha256 text check (server_sha256 ~ '^[0-9a-f]{64}$'),
  checked_at timestamptz not null default now()
);
create trigger evidence_hash_checks_immutable before update on public.evidence_hash_checks
  for each row execute function public.forbid_mutation();
create trigger evidence_hash_checks_no_truncate before truncate on public.evidence_hash_checks
  for each statement execute function public.forbid_mutation();
create trigger evidence_hash_checks_audit after insert on public.evidence_hash_checks
  for each row execute function public.audit_row();

alter table public.evidence_hash_checks enable row level security;
create policy "read hash checks of readable cases" on public.evidence_hash_checks
  for select to authenticated
  using (exists (
    select 1 from public.evidence_versions v join public.evidence_files f on f.id = v.evidence_file_id
    where v.id = version_id and public.can_read_application(f.application_id)));
revoke all on public.evidence_hash_checks from anon;
revoke insert, update, delete, truncate on public.evidence_hash_checks from authenticated, service_role;
grant insert on public.evidence_hash_checks to service_role;

-- E-mail dispatch for notifications
alter table public.notifications add column emailed_at timestamptz;

create extension if not exists pg_net with schema extensions;

create or replace function public.notifications_dispatch() returns trigger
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
      body := jsonb_build_object('notification_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key)
    );
  exception when others then
    -- the e-mail side channel must never abort the transaction that created the notification
    raise warning 'notifications_dispatch failed: %', sqlerrm;
  end;
  return null;
end $$;

create trigger notifications_dispatch after insert on public.notifications
  for each row execute function public.notifications_dispatch();
