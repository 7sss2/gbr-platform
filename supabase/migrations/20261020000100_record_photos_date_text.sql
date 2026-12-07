-- Record photo and a free-text date ("1979", "2005-2017", "until 2020") for records whose exact day is unknown.
-- Photos live in a public bucket: they show a record, not people's documents.

alter table public.records
  add column photo_path text check (photo_path is null or char_length(photo_path) <= 300),
  add column date_text text check (date_text is null or char_length(date_text) <= 100);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('record-photos', 'record-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Same view as 20261017000600 plus photo_path and date_text at the end.
create or replace view public.public_records with (security_invoker = false, security_barrier = true) as
  select r.id, r.record_id, r.public_title, r.public_summary,
         case when exists (
           select 1 from public.consents k
           where k.user_id = a.applicant_id and k.purpose = 'public_registry' and k.withdrawn_at is null)
           then r.holder_name end as holder_name,
         r.country_code,
         c.slug as category_slug, c.name as category_name,
         r.record_date, r.location, r.result, r.status, r.status_changed_at, r.registered_at,
         cert.certificate_number,
         r.photo_path, r.date_text
  from public.records r
  join public.applications a on a.id = r.application_id
  left join public.record_categories c on c.id = r.category_id
  left join lateral (
    select ce.certificate_number from public.certificates ce
    where ce.record_pk = r.id and ce.revoked_at is null
    order by ce.issued_at desc limit 1
  ) cert on true
  where r.published;
