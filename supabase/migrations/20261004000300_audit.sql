create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  old_value jsonb,
  new_value jsonb,
  reason text,
  ip inet,
  request_id text,
  created_at timestamptz not null default now()
);
create index audit_log_entity_idx on public.audit_log (entity, entity_id);
create index audit_log_actor_idx on public.audit_log (actor_id);

-- Generic guard for insert-only tables
create or replace function public.forbid_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'IMMUTABLE_ROW' using errcode = 'P0001',
    detail = format('%s on %s is not allowed', tg_op, tg_table_name);
end $$;

create trigger audit_log_no_update before update or delete on public.audit_log
  for each row execute function public.forbid_mutation();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function public.forbid_mutation();

-- Request metadata forwarded by PostgREST (best effort)
create or replace function public.request_ip() returns inet
language plpgsql stable as $$
declare
  v text := split_part(coalesce(current_setting('request.headers', true)::jsonb ->> 'x-forwarded-for', ''), ',', 1);
begin
  return nullif(trim(v), '')::inet;
exception when others then
  return null;
end $$;

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- Secret columns never stored in audit snapshots; add future secrets here.
  v_secret text[] := array['invite_token_hash', 'token_hash'];
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) - v_secret end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) - v_secret end;
begin
  insert into public.audit_log (actor_id, action, entity, entity_id, old_value, new_value, ip)
  values (auth.uid(), lower(tg_op), tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'user_id', v_old ->> 'user_id',
                   v_new ->> 'witness_id', v_old ->> 'witness_id', v_new ->> 'key', v_old ->> 'key'),
          v_old, v_new, public.request_ip());
  return null;
end $$;

create or replace function public.log_action(
  p_action text, p_entity text, p_entity_id text,
  p_reason text default null, p_data jsonb default null
) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_id, action, entity, entity_id, new_value, reason, ip)
  values (auth.uid(), p_action, p_entity, p_entity_id, p_data, p_reason, public.request_ip());
$$;
revoke execute on function public.log_action(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.log_action(text, text, text, text, jsonb) to service_role;

alter table public.audit_log enable row level security;
create policy "super admin reads audit log" on public.audit_log
  for select to authenticated using (public.has_role('super_admin'));
revoke insert, update, delete, truncate on public.audit_log from anon, authenticated, service_role;

-- Audit tables created so far
create trigger profiles_audit after insert or update or delete on public.profiles
  for each row execute function public.audit_row();
create trigger organizations_audit after insert or update or delete on public.organizations
  for each row execute function public.audit_row();
create trigger staff_roles_audit after insert or update or delete on public.staff_roles
  for each row execute function public.audit_row();
create trigger record_categories_audit after insert or update or delete on public.record_categories
  for each row execute function public.audit_row();
create trigger category_requirements_audit after insert or update or delete on public.category_requirements
  for each row execute function public.audit_row();
create trigger rule_versions_audit after insert or update or delete on public.rule_versions
  for each row execute function public.audit_row();
create trigger settings_audit after insert or update or delete on public.settings
  for each row execute function public.audit_row();
