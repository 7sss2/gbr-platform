-- Adds IRWR-00414…00417 (GBR Instagram posts of 30 Oct – 7 Nov 2026) to the GBR database.
-- Paste into the Supabase SQL Editor (project gbr-staging) and run. Safe to run twice.
-- Built from scripts/irwr-import-gen.mjs; only these 4 records get certificates.

begin;

insert into public.countries (code, name) values
  ('GB', '{"en":"United Kingdom","ru":"Великобритания"}'::jsonb),
  ('KE', '{"en":"Kenya","ru":"Кения"}'::jsonb),
  ('JM', '{"en":"Jamaica","ru":"Ямайка"}'::jsonb),
  ('RU', '{"en":"Russia","ru":"Россия"}'::jsonb),
  ('US', '{"en":"USA","ru":"США"}'::jsonb),
  ('KR', '{"en":"South Korea","ru":"Южная Корея"}'::jsonb),
  ('PT', '{"en":"Portugal","ru":"Португалия"}'::jsonb),
  ('JP', '{"en":"Japan","ru":"Япония"}'::jsonb),
  ('FR', '{"en":"France","ru":"Франция"}'::jsonb),
  ('AU', '{"en":"Australia","ru":"Австралия"}'::jsonb),
  ('CN', '{"en":"China","ru":"Китай"}'::jsonb),
  ('CA', '{"en":"Canada","ru":"Канада"}'::jsonb),
  ('KZ', '{"en":"Kazakhstan","ru":"Казахстан"}'::jsonb),
  ('AE', '{"en":"UAE","ru":"ОАЭ"}'::jsonb),
  ('SA', '{"en":"Saudi Arabia","ru":"Саудовская Аравия"}'::jsonb),
  ('IN', '{"en":"India","ru":"Индия"}'::jsonb),
  ('BR', '{"en":"Brazil","ru":"Бразилия"}'::jsonb),
  ('TW', '{"en":"Taiwan","ru":"Тайвань"}'::jsonb),
  ('NO', '{"en":"Norway","ru":"Норвегия"}'::jsonb),
  ('DE', '{"en":"Germany","ru":"Германия"}'::jsonb),
  ('NL', '{"en":"Netherlands","ru":"Нидерланды"}'::jsonb),
  ('ID', '{"en":"Indonesia","ru":"Индонезия"}'::jsonb),
  ('AR', '{"en":"Argentina","ru":"Аргентина"}'::jsonb),
  ('IL', '{"en":"Israel","ru":"Израиль"}'::jsonb),
  ('ES', '{"en":"Spain","ru":"Испания"}'::jsonb),
  ('FI', '{"en":"Finland","ru":"Финляндия"}'::jsonb),
  ('GR', '{"en":"Greece","ru":"Греция"}'::jsonb),
  ('TR', '{"en":"Turkey","ru":"Турция"}'::jsonb),
  ('LV', '{"en":"Latvia","ru":"Латвия"}'::jsonb),
  ('IT', '{"en":"Italy","ru":"Италия"}'::jsonb),
  ('EE', '{"en":"Estonia","ru":"Эстония"}'::jsonb),
  ('ZA', '{"en":"South Africa","ru":"ЮАР"}'::jsonb),
  ('NG', '{"en":"Nigeria","ru":"Нигерия"}'::jsonb),
  ('HR', '{"en":"Croatia","ru":"Хорватия"}'::jsonb),
  ('BY', '{"en":"Belarus","ru":"Беларусь"}'::jsonb),
  ('CH', '{"en":"Switzerland","ru":"Швейцария"}'::jsonb),
  ('GT', '{"en":"Guatemala","ru":"Гватемала"}'::jsonb),
  ('CO', '{"en":"Colombia","ru":"Колумбия"}'::jsonb),
  ('SG', '{"en":"Singapore","ru":"Сингапур"}'::jsonb),
  ('SE', '{"en":"Sweden","ru":"Швеция"}'::jsonb),
  ('MX', '{"en":"Mexico","ru":"Мексика"}'::jsonb),
  ('DK', '{"en":"Denmark","ru":"Дания"}'::jsonb),
  ('IS', '{"en":"Iceland","ru":"Исландия"}'::jsonb),
  ('UA', '{"en":"Ukraine","ru":"Украина"}'::jsonb),
  ('HU', '{"en":"Hungary","ru":"Венгрия"}'::jsonb),
  ('RO', '{"en":"Romania","ru":"Румыния"}'::jsonb),
  ('BH', '{"en":"Bahrain","ru":"Бахрейн"}'::jsonb),
  ('FO', '{"en":"Faroe Islands","ru":"Фарерские острова"}'::jsonb),
  ('CD', '{"en":"Democratic Republic of the Congo","ru":"ДР Конго"}'::jsonb),
  ('VN', '{"en":"Vietnam","ru":"Вьетнам"}'::jsonb),
  ('BT', '{"en":"Bhutan","ru":"Бутан"}'::jsonb),
  ('LB', '{"en":"Lebanon","ru":"Ливан"}'::jsonb),
  ('ET', '{"en":"Ethiopia","ru":"Эфиопия"}'::jsonb),
  ('MN', '{"en":"Mongolia","ru":"Монголия"}'::jsonb),
  ('TH', '{"en":"Thailand","ru":"Таиланд"}'::jsonb),
  ('IR', '{"en":"Iran","ru":"Иран"}'::jsonb),
  ('DZ', '{"en":"Algeria","ru":"Алжир"}'::jsonb),
  ('PS', '{"en":"Palestine","ru":"Палестина"}'::jsonb)
on conflict (code) do nothing;

-- Inactive: not offered for new applications.
insert into public.record_categories (slug, name, fee_individual, fee_organization, active) values
  ('irwr-sport', '{"en":"Sport","ru":"Спорт"}'::jsonb, 0, 0, false),
  ('irwr-economy', '{"en":"Economy","ru":"Экономика"}'::jsonb, 0, 0, false),
  ('irwr-culture', '{"en":"Culture","ru":"Культура"}'::jsonb, 0, 0, false),
  ('irwr-education', '{"en":"Education","ru":"Образование"}'::jsonb, 0, 0, false),
  ('irwr-transport', '{"en":"Transport","ru":"Транспорт"}'::jsonb, 0, 0, false),
  ('irwr-cooking', '{"en":"Cooking","ru":"Кулинария"}'::jsonb, 0, 0, false),
  ('irwr-architecture', '{"en":"Architecture","ru":"Архитектура"}'::jsonb, 0, 0, false),
  ('irwr-military', '{"en":"Military","ru":"Военное дело"}'::jsonb, 0, 0, false),
  ('irwr-humanbody', '{"en":"Human Body","ru":"Человеческое тело"}'::jsonb, 0, 0, false),
  ('irwr-extreme', '{"en":"Extreme","ru":"Экстрим"}'::jsonb, 0, 0, false)
on conflict (slug) do nothing;

insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                        created_at, updated_at, is_anonymous, confirmation_token, recovery_token,
                        email_change_token_new, email_change, email_change_token_current, phone_change,
                        phone_change_token, reauthentication_token)
values ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-0000000000ff', 'authenticated', 'authenticated',
        'irwr-legacy@import.gbr.invalid', '{"provider":"email","providers":["email"]}'::jsonb,
        '{"full_name":"IRWR legacy import","locale":"en"}'::jsonb,
        now(), now(), false, '', '', '', '', '', '', '', '')
on conflict (id) do nothing;

-- Holder names are public only with a public_registry consent.
insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
select 'user', '10000000-0000-4000-8000-0000000000ff', 'public_registry', public.current_policy_version(), now()
where not exists (select 1 from public.consents
                  where user_id = '10000000-0000-4000-8000-0000000000ff' and purpose = 'public_registry');

do $$
declare
  d record;
  v_app uuid;
begin
  for d in
    select * from (values
      ('IRWR-00414', 'culture', 'Largest Map of a Country Made from Sheep''s Wool', 'Lyazzat Atybai', 'KZ', 'On 29 October 2026 in Astana, Kazakhstan, Kazakh ethno-designer, academician of the National Academy of Design and educator Lyazzat Atybai presented a 7-metre map of Kazakhstan made entirely of sheep''s wool using traditional felt techniques. It was included in the World Book of Records for Asia and Africa under the auspices of GBR as the largest map of a country in the world made from sheep''s wool. Originally recognized by GBR (Global Best of Records). Registered in IRWR under ID IRWR-00414.', 'Kazakhstan', '2026-10-29', '29 October 2026', null),
      ('IRWR-00415', 'culture', 'Largest Exhibition of Paintings Made from Sheep''s Wool', 'Lyazzat Atybai', 'KZ', 'On 29 October 2026 in Astana, Kazakhstan, Kazakh ethno-designer Lyazzat Atybai presented an exhibition of 750 paintings created from sheep''s wool in one place. The exhibition was included in the World Book of Records for Asia and Africa under the auspices of GBR. Originally recognized by GBR (Global Best of Records). Registered in IRWR under ID IRWR-00415.', 'Kazakhstan', '2026-10-29', '29 October 2026', null),
      ('IRWR-00416', 'architecture', 'One of the Oldest and Lowest-Lying Cities in the World', 'Jericho', 'PS', 'Jericho, located in Palestine near the Jordan River, is one of the oldest cities in the world. Situated approximately 250 metres below sea level, it is also one of the lowest-lying cities on Earth. Registered in GBR in 2026. Originally recognized by GBR (Global Best of Records). Registered in IRWR under ID IRWR-00416.', 'Palestine', null, '2026', null),
      ('IRWR-00417', 'culture', 'Highest-Grossing Concert Tour by a Male Solo Artist', 'The Weeknd', 'CA', 'GBR included Canadian singer The Weeknd in its World Records Register for the highest-grossing concert tour by a male solo artist in history. His After Hours til Dawn tour earned more than 1.3 billion USD in ticket revenue and sold over 9 million tickets across 176 concerts in 67 cities, 30 countries and 5 continents, surpassing the previous record held by Elton John. Originally recognized by GBR (Global Best of Records). Registered in IRWR under ID IRWR-00417.', 'Canada', null, '2026', null)
    ) as t(rid, cat, title, holder, cc, descr, country_txt, rdate, dtext, photo)
  loop
    if exists (select 1 from public.records where record_id = d.rid) then
      -- re-run: fill in dates, photos and countries on records imported earlier
      update public.records set record_date = coalesce(record_date, d.rdate::date), date_text = coalesce(date_text, nullif(d.dtext, '')),
             photo_path = coalesce(photo_path, d.photo), country_code = coalesce(country_code, d.cc)
       where record_id = d.rid and (record_date is null and d.rdate is not null or date_text is null and d.dtext <> ''
                                    or photo_path is null and d.photo is not null or country_code is null and d.cc is not null);
      continue;
    end if;
    v_app := md5('irwr-app-' || d.rid)::uuid;

    insert into public.applications (id, applicant_id, category_id, status, title, description, country_code,
                                     current_step, holder_name, submitted_at)
    values (v_app, '10000000-0000-4000-8000-0000000000ff',
            (select id from public.record_categories where slug = 'irwr-' || d.cat),
            'approved', left(d.title, 200), left(d.descr, 5000), d.cc, 13, d.holder, now())
    on conflict (id) do nothing;

    insert into public.records (record_id, application_id, public_title, public_summary, holder_name,
                                country_code, category_id, location, record_date, date_text, photo_path)
    values (d.rid, v_app, jsonb_build_object('en', d.title), jsonb_build_object('en', d.descr), d.holder,
            d.cc, (select id from public.record_categories where slug = 'irwr-' || d.cat),
            nullif(d.country_txt, ''), d.rdate::date, nullif(d.dtext, ''), d.photo);

    update public.applications set status = 'certified' where id = v_app and status = 'approved';
  end loop;
end $$;

-- Russian and French text; added only where a language is still absent.
update public.records set public_title = jsonb_build_object('ru', 'Самая большая карта страны из овечьей шерсти', 'fr', 'Plus grande carte d''un pays en laine de mouton') || public_title,
       public_summary = jsonb_build_object('ru', '29 октября 2026 года в Астане (Казахстан) казахстанский этнодизайнер, академик Национальной академии дизайна и педагог Ляззат Атыбай представила 7-метровую карту Казахстана, полностью выполненную из овечьей шерсти в традиционной технике войлока. Она включена во Всемирную книгу рекордов по странам Азии и Африки под эгидой GBR как самая большая в мире карта страны из овечьей шерсти.', 'fr', 'Le 29 octobre 2026 à Astana (Kazakhstan), la designer ethnique kazakhe Lyazzat Atybai, académicienne de l''Académie nationale de design et pédagogue, a présenté une carte du Kazakhstan de 7 mètres entièrement réalisée en laine de mouton selon les techniques traditionnelles du feutre. Elle a été inscrite au Livre mondial des records pour l''Asie et l''Afrique sous l''égide de GBR comme la plus grande carte d''un pays au monde en laine de mouton.') || public_summary
 where record_id = 'IRWR-00414';
update public.records set public_title = jsonb_build_object('ru', 'Самая большая выставка картин из овечьей шерсти', 'fr', 'Plus grande exposition de tableaux en laine de mouton') || public_title,
       public_summary = jsonb_build_object('ru', '29 октября 2026 года в Астане (Казахстан) этнодизайнер Ляззат Атыбай представила в одном месте выставку из 750 картин, созданных из овечьей шерсти. Выставка включена во Всемирную книгу рекордов по странам Азии и Африки под эгидой GBR.', 'fr', 'Le 29 octobre 2026 à Astana (Kazakhstan), la designer ethnique Lyazzat Atybai a présenté en un seul lieu une exposition de 750 tableaux réalisés en laine de mouton. L''exposition a été inscrite au Livre mondial des records pour l''Asie et l''Afrique sous l''égide de GBR.') || public_summary
 where record_id = 'IRWR-00415';
update public.records set public_title = jsonb_build_object('ru', 'Один из древнейших и самых низкорасположенных городов мира', 'fr', 'L''une des villes les plus anciennes et les plus basses du monde') || public_title,
       public_summary = jsonb_build_object('ru', 'Иерихон, расположенный в Палестине у реки Иордан, — один из древнейших городов мира. Он находится примерно на 250 метров ниже уровня моря и является одним из самых низкорасположенных городов на Земле. Зарегистрирован в GBR в 2026 году.', 'fr', 'Jéricho, située en Palestine près du Jourdain, est l''une des plus anciennes villes du monde. Située à environ 250 mètres sous le niveau de la mer, c''est aussi l''une des villes les plus basses de la Terre. Enregistrée par GBR en 2026.') || public_summary
 where record_id = 'IRWR-00416';
update public.records set public_title = jsonb_build_object('ru', 'Самый кассовый концертный тур сольного исполнителя-мужчины', 'fr', 'Tournée de concerts la plus lucrative d''un artiste solo masculin') || public_title,
       public_summary = jsonb_build_object('ru', 'GBR включил канадского певца The Weeknd в свой Всемирный реестр рекордов за самый кассовый концертный тур сольного исполнителя-мужчины в истории. Его тур After Hours til Dawn собрал более 1,3 миллиарда долларов США от продажи билетов; продано более 9 миллионов билетов на 176 концертах в 67 городах, 30 странах и на 5 континентах. Тем самым был превзойдён предыдущий рекорд Элтона Джона.', 'fr', 'GBR a inscrit le chanteur canadien The Weeknd à son Registre mondial des records pour la tournée de concerts la plus lucrative de l''histoire d''un artiste solo masculin. Sa tournée After Hours til Dawn a rapporté plus de 1,3 milliard de dollars américains de recettes de billetterie et vendu plus de 9 millions de billets lors de 176 concerts dans 67 villes, 30 pays et sur 5 continents, dépassant le précédent record détenu par Elton John.') || public_summary
 where record_id = 'IRWR-00417';

-- Certificates (numbers allocated by GBR); the PDFs are built by scripts/irwr-certificates.ts.
do $$
declare
  r record;
begin
  for r in select id from public.records where record_id in ('IRWR-00414', 'IRWR-00415', 'IRWR-00416', 'IRWR-00417') order by record_id loop
    perform public.issue_certificate(r.id);
  end loop;
end $$;

-- The status changes above notify the system user, whose address does not exist: drop those notifications
-- so the e-mail retry job does not keep re-sending them.
delete from public.notifications
where user_id = (select id from auth.users where email = 'irwr-legacy@import.gbr.invalid');

commit;
