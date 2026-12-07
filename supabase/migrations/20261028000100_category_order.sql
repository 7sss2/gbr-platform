-- The registry filter shows GBR's ten categories as globalbestrecords.org/records lists them: same order, same
-- names. sort_order drives the order; the irwr-* rows (created by supabase/import/irwr_records.sql, which already
-- files each of the 373 records under the category the site shows it in) get the site's full names.
-- Upserted, so a database without the IRWR import gets the ten categories too. `active` keeps its meaning (offered
-- for new applications) and is left as it is: the app's filter lists the categories that have records.
alter table public.record_categories add column sort_order integer;

insert into public.record_categories (slug, name, fee_individual, fee_organization, active, sort_order) values
  ('irwr-sport', '{"en":"Sports & Parasports","ru":"Спорт и параспорт"}', 0, 0, false, 1),
  ('irwr-economy', '{"en":"Economy, Industry & Agriculture","ru":"Экономика, промышленность и сельское хозяйство"}', 0, 0, false, 2),
  ('irwr-culture', '{"en":"Culture, Art, Printing & Fashion","ru":"Культура, искусство, печать и мода"}', 0, 0, false, 3),
  ('irwr-education', '{"en":"Education, Science, Medicine, Digital & AI","ru":"Образование, наука, медицина, цифровые технологии и ИИ"}', 0, 0, false, 4),
  ('irwr-transport', '{"en":"Transport & Transport Industry","ru":"Транспорт и транспортная отрасль"}', 0, 0, false, 5),
  ('irwr-cooking', '{"en":"Cooking","ru":"Кулинария"}', 0, 0, false, 6),
  ('irwr-architecture', '{"en":"Architecture, Transport & Construction","ru":"Архитектура, транспорт и строительство"}', 0, 0, false, 7),
  ('irwr-military', '{"en":"Military, Weapons & Space Technology","ru":"Военное дело, оружие и космические технологии"}', 0, 0, false, 8),
  ('irwr-humanbody', '{"en":"Human Body & Patients","ru":"Человеческое тело и пациенты"}', 0, 0, false, 9),
  ('irwr-extreme', '{"en":"Power & Extreme","ru":"Сила и экстрим"}', 0, 0, false, 10)
on conflict (slug) do update set name = excluded.name, sort_order = excluded.sort_order;

-- Same view as 20261020000100_record_photos_date_text.sql plus category_sort at the end: anon reads only active
-- categories, so the app builds its filter from the published records themselves.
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
         r.photo_path, r.date_text,
         c.sort_order as category_sort
  from public.records r
  join public.applications a on a.id = r.application_id
  left join public.record_categories c on c.id = r.category_id
  left join lateral (
    select ce.certificate_number from public.certificates ce
    where ce.record_pk = r.id and ce.revoked_at is null
    order by ce.issued_at desc limit 1
  ) cert on true
  where r.published;
