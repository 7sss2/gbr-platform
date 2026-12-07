create type public.witness_status as enum ('pending', 'verified', 'declined');

create table public.witnesses (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 1 and 200),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text,
  status public.witness_status not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index witnesses_app_idx on public.witnesses (application_id);

-- Invite secrets live apart from witnesses so clients can select('*') on witnesses.
-- Service-only: RLS on, no policies, no client grants.
create table public.witness_invites (
  witness_id uuid primary key references public.witnesses (id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  invited_at timestamptz not null default now()
);

create table public.witness_statements (
  id uuid primary key default gen_random_uuid(),
  witness_id uuid not null unique references public.witnesses (id),
  witness_name text not null,
  witness_email text not null,
  statement text check (char_length(statement) <= 5000),
  confirmed_presence boolean not null,
  id_last4 text check (id_last4 ~ '^[0-9A-Za-z]{1,4}$'),
  ip inet,
  user_agent text,
  signed_at timestamptz not null default now()
);

create trigger witnesses_updated_at before update on public.witnesses
  for each row execute function public.set_updated_at();
create trigger witness_statements_immutable before update or delete on public.witness_statements
  for each row execute function public.forbid_mutation();
create trigger witness_statements_no_truncate before truncate on public.witness_statements
  for each statement execute function public.forbid_mutation();
create trigger witnesses_audit after insert or update or delete on public.witnesses
  for each row execute function public.audit_row();
create trigger witness_statements_audit after insert on public.witness_statements
  for each row execute function public.audit_row();
create trigger witness_invites_audit after insert or update or delete on public.witness_invites
  for each row execute function public.audit_row();

-- "Invited" = an invite row exists. SECURITY DEFINER: witness_invites is invisible to clients.
create or replace function public.witness_is_invited(p_witness uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.witness_invites i where i.witness_id = p_witness);
$$;
revoke execute on function public.witness_is_invited(uuid) from public, anon;
grant execute on function public.witness_is_invited(uuid) to authenticated, service_role;

create or replace function public.witness_invite_details(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  select jsonb_build_object(
    'witness_name', w.full_name,
    'record_title', a.title,
    'record_date', a.record_date,
    'city', a.city,
    'country_code', a.country_code,
    'venue', a.venue,
    'applicant_name', p.full_name)
  into v
  from public.witness_invites i
  join public.witnesses w on w.id = i.witness_id
  join public.applications a on a.id = w.application_id
  left join public.profiles p on p.id = a.applicant_id
  where i.token_hash = p_token_hash
    and w.status = 'pending'
    and i.expires_at > now()
    and a.status in ('draft', 'submitted', 'pre_check', 'under_review', 'additional_evidence', 'committee_review');
  if v is null then
    raise exception 'INVITE_INVALID' using errcode = 'P0001';
  end if;
  return v;
end $$;

create or replace function public.confirm_witness(
  p_token_hash text, p_confirmed boolean, p_statement text,
  p_id_last4 text, p_ip inet, p_user_agent text
) returns public.witnesses
language plpgsql security definer set search_path = '' as $$
declare
  v_w public.witnesses;
begin
  select w.* into v_w from public.witness_invites i
  join public.witnesses w on w.id = i.witness_id
  join public.applications a on a.id = w.application_id
  where i.token_hash = p_token_hash and w.status = 'pending' and i.expires_at > now()
    and a.status in ('draft', 'submitted', 'pre_check', 'under_review', 'additional_evidence', 'committee_review')
  for update of w;
  if not found then
    raise exception 'INVITE_INVALID' using errcode = 'P0001';
  end if;

  insert into public.witness_statements (witness_id, witness_name, witness_email, statement, confirmed_presence, id_last4, ip, user_agent)
  values (v_w.id, v_w.full_name, v_w.email, p_statement, p_confirmed, p_id_last4, p_ip, p_user_agent);

  update public.witnesses
  set status = case when p_confirmed then 'verified'::public.witness_status else 'declined'::public.witness_status end
  where id = v_w.id
  returning * into v_w;
  return v_w;
end $$;

revoke execute on function public.witness_invite_details(text),
  public.confirm_witness(text, boolean, text, text, inet, text) from public, anon, authenticated;
grant execute on function public.witness_invite_details(text),
  public.confirm_witness(text, boolean, text, text, inet, text) to service_role;

alter table public.witnesses enable row level security;
alter table public.witness_statements enable row level security;

create policy "read witnesses of readable cases" on public.witnesses
  for select to authenticated using (public.can_read_application(application_id));
create policy "applicant adds witnesses to draft" on public.witnesses
  for insert to authenticated
  with check (status = 'pending' and exists (
    select 1 from public.applications a
    where a.id = application_id and a.applicant_id = auth.uid() and a.status = 'draft'));
create policy "applicant edits pending witnesses in draft" on public.witnesses
  for update to authenticated
  using (status = 'pending' and not public.witness_is_invited(id) and exists (
    select 1 from public.applications a
    where a.id = application_id and a.applicant_id = auth.uid() and a.status = 'draft'))
  with check (status = 'pending');
create policy "applicant removes pending witnesses in draft" on public.witnesses
  for delete to authenticated
  using (status = 'pending' and not public.witness_is_invited(id) and exists (
    select 1 from public.applications a
    where a.id = application_id and a.applicant_id = auth.uid() and a.status = 'draft'));

revoke select, insert, update on public.witnesses from anon, authenticated;
grant select on public.witnesses to authenticated;
grant insert (id, application_id, full_name, email, phone) on public.witnesses to authenticated;
grant update (full_name, email, phone) on public.witnesses to authenticated;

create policy "read statements of readable cases" on public.witness_statements
  for select to authenticated
  using (exists (select 1 from public.witnesses w
                 where w.id = witness_id and public.can_read_application(w.application_id)));
revoke insert, update, delete on public.witness_statements from anon, authenticated;
-- ip / user_agent / id_last4 are third-party PII: clients read them only via witness_statement_audit()
revoke select on public.witness_statements from anon, authenticated;
grant select (id, witness_id, witness_name, witness_email, statement, confirmed_presence, signed_at)
  on public.witness_statements to authenticated;
revoke truncate on public.witnesses, public.witness_statements from anon, authenticated, service_role;

alter table public.witness_invites enable row level security;
revoke all on public.witness_invites from anon, authenticated;

-- Signing metadata for reviewers of the case only
create or replace function public.witness_statement_audit(p_witness uuid)
returns table (ip inet, user_agent text, id_last4 text, signed_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_app uuid;
begin
  select w.application_id into v_app from public.witnesses w where w.id = p_witness;
  if v_app is null or not public.can_review_application(v_app) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  return query
    select s.ip, s.user_agent, s.id_last4, s.signed_at
    from public.witness_statements s where s.witness_id = p_witness;
end $$;
revoke execute on function public.witness_statement_audit(uuid) from public, anon, service_role;
grant execute on function public.witness_statement_audit(uuid) to authenticated;
