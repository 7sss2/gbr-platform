begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

select has_column('public', 'record_categories', 'sort_order', 'categories have a display order');

-- the ten categories of globalbestrecords.org/records, in the site's order and wording
select is(
  (select array_agg(slug order by sort_order) from public.record_categories where slug like 'irwr-%'),
  array['irwr-sport', 'irwr-economy', 'irwr-culture', 'irwr-education', 'irwr-transport', 'irwr-cooking',
        'irwr-architecture', 'irwr-military', 'irwr-humanbody', 'irwr-extreme'],
  'the ten GBR categories come in the site order');
select is((select name ->> 'en' from public.record_categories where slug = 'irwr-sport'), 'Sports & Parasports',
  'English name as on the site');
select is((select name ->> 'ru' from public.record_categories where slug = 'irwr-extreme'), 'Сила и экстрим',
  'Russian name filled in');

select has_column('public', 'public_records', 'category_sort', 'the public registry carries the category order');

select * from finish();
rollback;
