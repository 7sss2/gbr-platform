begin;
select plan(2);
select is(public.record_i18n('{"en":"A","fr":"B"}'::jsonb, 200) ->> 'fr', 'B', 'French text is kept');
select throws_ok($$select public.record_i18n('{"de":"B"}'::jsonb, 200)$$, 'BAD_REQUEST', 'other languages stay refused');
select * from finish();
rollback;
