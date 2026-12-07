-- KZ data residency, part A: a witness statement requires recorded consent (spec 5.1).
-- Declines also store the witness identity, e-mail and IP, so they require it too.

drop function public.confirm_witness(text, boolean, text, text, inet, text);

create function public.confirm_witness(
  p_token_hash text, p_confirmed boolean, p_statement text,
  p_id_last4 text, p_ip inet, p_user_agent text, p_policy_version text
) returns public.witnesses
language plpgsql security definer set search_path = '' as $$
declare
  v_w public.witnesses;
begin
  if p_policy_version is null or p_policy_version is distinct from public.current_policy_version() then
    raise exception 'CONSENT_REQUIRED' using errcode = 'P0001';
  end if;

  select w.* into v_w from public.witness_invites i
  join public.witnesses w on w.id = i.witness_id
  join public.applications a on a.id = w.application_id
  where i.token_hash = p_token_hash and w.status = 'pending' and i.expires_at > now()
    and a.status in ('draft', 'submitted', 'pre_check', 'under_review', 'additional_evidence', 'committee_review')
  for update of w;
  if not found then
    raise exception 'INVITE_INVALID' using errcode = 'P0001';
  end if;

  insert into public.consents (subject_kind, witness_id, purpose, policy_version, granted_at, ip, user_agent)
  values ('witness', v_w.id, 'pd_processing', p_policy_version, now(), p_ip, p_user_agent);

  insert into public.witness_statements (witness_id, witness_name, witness_email, statement, confirmed_presence, id_last4, ip, user_agent)
  values (v_w.id, v_w.full_name, v_w.email, p_statement, p_confirmed, p_id_last4, p_ip, p_user_agent);

  update public.witnesses
  set status = case when p_confirmed then 'verified'::public.witness_status else 'declined'::public.witness_status end
  where id = v_w.id
  returning * into v_w;
  return v_w;
end $$;

revoke execute on function
  public.confirm_witness(text, boolean, text, text, inet, text, text) from public, anon, authenticated;
grant execute on function
  public.confirm_witness(text, boolean, text, text, inet, text, text) to service_role;

-- The invite page needs the current policy version and link to ask for consent.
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
    'applicant_name', p.full_name,
    'policy_version', pv.version,
    'policy_url', pv.url)
  into v
  from public.witness_invites i
  join public.witnesses w on w.id = i.witness_id
  join public.applications a on a.id = w.application_id
  left join public.profiles p on p.id = a.applicant_id
  left join public.policy_versions pv on pv.version = public.current_policy_version()
  where i.token_hash = p_token_hash
    and w.status = 'pending'
    and i.expires_at > now()
    and a.status in ('draft', 'submitted', 'pre_check', 'under_review', 'additional_evidence', 'committee_review');
  if v is null then
    raise exception 'INVITE_INVALID' using errcode = 'P0001';
  end if;
  return v;
end $$;
