-- Public registry: the holder name is shown only while the applicant has a current public_registry consent.
-- Same columns, options and grants as 20261004000900. search_public_records is unchanged: an ilike on a null name
-- matches nothing.
-- The check is inlined instead of calling has_current_consent: Postgres checks EXECUTE on functions as the calling
-- role, not the view owner, and granting anon execute on has_current_consent would let anyone probe a user's
-- consent by uuid. Table reads inside the view use the owner's rights. Keep in step with has_current_consent.
create or replace view public.public_records with (security_invoker = false, security_barrier = true) as
  select r.id, r.record_id, r.public_title, r.public_summary,
         case when exists (
           select 1 from public.consents k
           where k.user_id = a.applicant_id and k.purpose = 'public_registry' and k.withdrawn_at is null
             and k.policy_version = (select pv.version from public.policy_versions pv
                                     order by pv.published_at desc, pv.version desc limit 1))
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
