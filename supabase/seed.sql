insert into public.languages (code, name) values
  ('en', 'English'), ('ru', 'Русский'), ('kk', 'Қазақша'), ('tr', 'Türkçe');

insert into public.countries (code, name) values
  ('KZ', '{"en":"Kazakhstan","ru":"Казахстан"}'),
  ('UZ', '{"en":"Uzbekistan","ru":"Узбекистан"}'),
  ('KG', '{"en":"Kyrgyzstan","ru":"Кыргызстан"}'),
  ('TR', '{"en":"Türkiye","ru":"Турция"}'),
  ('AE', '{"en":"United Arab Emirates","ru":"ОАЭ"}'),
  ('EG', '{"en":"Egypt","ru":"Египет"}'),
  ('NG', '{"en":"Nigeria","ru":"Нигерия"}'),
  ('ZA', '{"en":"South Africa","ru":"ЮАР"}'),
  ('RU', '{"en":"Russia","ru":"Россия"}'),
  ('US', '{"en":"United States","ru":"США"}')
on conflict (code) do nothing;

-- PLACEHOLDER categories and fees: replace with GBR's real list (spec §12.1–12.2)
insert into public.record_categories (id, slug, name, description, fee_individual, fee_organization, currency, min_witnesses) values
  ('20000000-0000-0000-0000-000000000001', 'sport',
   '{"en":"Sport & Fitness","ru":"Спорт и фитнес"}',
   '{"en":"Physical achievements measured by time, distance, count or weight.","ru":"Физические достижения, измеряемые временем, расстоянием, количеством или весом."}',
   15000, 50000, 'USD', 2),
  ('20000000-0000-0000-0000-000000000002', 'mass-participation',
   '{"en":"Mass Participation","ru":"Массовое участие"}',
   '{"en":"Largest gatherings and group activities.","ru":"Крупнейшие собрания и групповые действия."}',
   30000, 100000, 'USD', 2),
  ('20000000-0000-0000-0000-000000000003', 'culture-arts',
   '{"en":"Culture & Arts","ru":"Культура и искусство"}',
   '{"en":"Largest, longest or first in culture, arts and crafts.","ru":"Крупнейшее, самое длинное или первое в культуре и ремёслах."}',
   15000, 50000, 'USD', 1);

insert into public.category_requirements (category_id, evidence_type, min_count, required, description) values
  ('20000000-0000-0000-0000-000000000001', 'video', 1, true, '{"en":"Uncut video of the full attempt","ru":"Видео всей попытки без монтажа"}'),
  ('20000000-0000-0000-0000-000000000001', 'photo', 2, true, '{"en":"Photos of the setup and result","ru":"Фото подготовки и результата"}'),
  ('20000000-0000-0000-0000-000000000001', 'protocol', 1, true, '{"en":"Signed measurement protocol","ru":"Подписанный протокол измерений"}'),
  ('20000000-0000-0000-0000-000000000002', 'video', 1, true, '{"en":"Wide-angle video of the whole group","ru":"Общее видео всей группы"}'),
  ('20000000-0000-0000-0000-000000000002', 'document', 1, true, '{"en":"Participant count log","ru":"Журнал подсчёта участников"}'),
  ('20000000-0000-0000-0000-000000000003', 'photo', 3, true, '{"en":"Photos of the work","ru":"Фото работы"}'),
  ('20000000-0000-0000-0000-000000000003', 'document', 1, false, '{"en":"Expert or venue confirmation","ru":"Подтверждение эксперта или площадки"}');

-- PLACEHOLDER rules text (spec §12.4)
insert into public.rule_versions (version, body, published_at) values
  ('1.0', '{"en":"GBR Rules v1.0 — placeholder. Replace with the official text.","ru":"Правила GBR v1.0 — заглушка. Заменить официальным текстом."}', now());

insert into public.settings (key, value) values
  ('record_id_format', '"GBR-WR-{YYYY}-{CC}-{SEQ6}"'),
  ('certificate_number_format', '"GBR-C-{YYYY}-{SEQ7}"'),
  ('support_email', '"support@example.org"'),
  -- KZ part A retention periods (spec 5.2); defaults, lawyer to confirm
  ('retention', '{"rejected_months":12,"draft_months":6,"ip_months":12,"notifications_days":90}');

-- PLACEHOLDER privacy policy version (KZ part A). Replace url/sha256 with the real policy.
-- Migration 20261017000700 inserts the same row when the table is empty, so this one usually finds it there.
insert into public.policy_versions (version, published_at, url, sha256) values
  ('2026-10-17-draft', '2026-10-17', '<PORTAL>/privacy', 'draft')
on conflict (version) do nothing;
