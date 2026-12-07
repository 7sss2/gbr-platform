-- RULING I6: a public_registry consent stays valid under any policy version while it is not withdrawn;
-- pd_processing still requires the current version. consent_give still accepts only the current version
-- (unchanged), and consent_status follows has_current_consent.

create or replace function public.has_current_consent(
  p_uid uuid, p_purpose public.consent_purpose default 'pd_processing'
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.consents c
    where c.user_id = p_uid and c.purpose = p_purpose
      and c.withdrawn_at is null
      and (p_purpose = 'public_registry' or c.policy_version = public.current_policy_version()));
$$;

-- Same view as 20261017000300 without the version condition.
-- The check is inlined instead of calling has_current_consent: Postgres checks EXECUTE on functions as the calling
-- role, not the view owner, and granting anon execute on has_current_consent would let anyone probe a user's
-- consent by uuid. Table reads inside the view use the owner's rights. It must mirror has_current_consent
-- for 'public_registry'.
create or replace view public.public_records with (security_invoker = false, security_barrier = true) as
  select r.id, r.record_id, r.public_title, r.public_summary,
         case when exists (
           select 1 from public.consents k
           where k.user_id = a.applicant_id and k.purpose = 'public_registry' and k.withdrawn_at is null)
           then r.holder_name end as holder_name,
         r.country_code,
         c.slug as category_slug, c.name as category_name,
         r.record_date, r.location, r.result, r.status, r.status_changed_at, r.registered_at,
         cert.certificate_number
  from public.records r
  join public.applications a on a.id = r.application_id
  left join public.record_categories c on c.id = r.category_id
  left join lateral (
    select ce.certificate_number from public.certificates ce
    where ce.record_pk = r.id and ce.revoked_at is null
    order by ce.issued_at desc limit 1
  ) cert on true
  where r.published;
revoke all on public.public_records from anon, authenticated;
grant select on public.public_records to anon, authenticated;
