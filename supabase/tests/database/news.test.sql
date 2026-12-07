begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

create or replace function pg_temp.login(uid uuid, aal text default 'aal2') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;

create or replace function pg_temp.consent(uid uuid) returns void
language sql as $$
  insert into public.consents (subject_kind, user_id, purpose, policy_version, granted_at)
  values ('user', uid, 'pd_processing', public.current_policy_version(), now());
$$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000005', 's@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local');
select pg_temp.consent(u) from unnest(array[
  '00000000-0000-0000-0000-000000000005',
  '00000000-0000-0000-0000-00000000000e'
]::uuid[]) u;
alter table public.staff_roles drop constraint staff_roles_admin_only; -- needs a non-admin staff role (rolled back with the test)
insert into public.staff_roles (user_id, role) values
  ('00000000-0000-0000-0000-000000000005', 'super_admin'),
  ('00000000-0000-0000-0000-00000000000e', 'expert');

-- super admin with MFA writes
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ insert into public.news (slug, title, body, published)
  values ('first-news', '{"en":"First","ru":"Первая"}', '{"en":"Text"}', true) $$,
  'super admin with MFA adds a news item');
select lives_ok($$ insert into public.news (slug, title, published)
  values ('draft-news', '{"en":"Draft"}', false) $$, 'super admin adds a draft');
select lives_ok($$ update public.news set cover_path = 'a/b.jpg' where slug = 'first-news' $$,
  'super admin edits a news item');
select throws_ok($$ insert into public.news (slug, title) values ('Bad Slug', '{"en":"X"}') $$,
  '23514', null, 'slug must be lowercase letters, digits and dashes');
select throws_ok($$ insert into public.news (slug, title) values ('no-en', '{"ru":"Без"}') $$,
  '23514', null, 'title must carry the en key');
reset role;

select is((select count(*)::int from public.audit_log where entity = 'news' and action = 'insert'), 2,
  'inserts are written to the audit log');

-- saveNews' conflict guard compares updated_at: every update must move it
update public.news set updated_at = '2000-01-01' where slug = 'first-news';
select ok((select updated_at > '2000-01-01' from public.news where slug = 'first-news'),
  'an update refreshes updated_at (the trigger overrides the value)');

-- no MFA, or other roles: refused
select pg_temp.login('00000000-0000-0000-0000-000000000005', 'aal1');
set local role authenticated;
select throws_ok($$ insert into public.news (slug, title) values ('aal1', '{"en":"X"}') $$,
  '42501', null, 'a super admin without MFA cannot write');
select is((select count(*)::int from public.news), 0, 'a super admin without MFA cannot read the table');
reset role;

select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ insert into public.news (slug, title) values ('expert', '{"en":"X"}') $$,
  '42501', null, 'an expert cannot write');
reset role;

-- storage
select pg_temp.login('00000000-0000-0000-0000-000000000005');
set local role authenticated;
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('news-images', 'a/b.jpg') $$,
  'super admin with MFA uploads a news image');
reset role;
select pg_temp.login('00000000-0000-0000-0000-00000000000e');
set local role authenticated;
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('news-images', 'c/d.jpg') $$,
  '42501', null, 'an expert cannot upload a news image');
reset role;
select is((select file_size_limit from storage.buckets where id = 'news-images'), 5242880::bigint, 'news-images is limited to 5 MB');

-- anon
set local role anon;
select is((select count(*)::int from public.public_news), 1, 'anon sees only published news');
select is((select slug from public.public_news), 'first-news', 'the published item is shown');
select throws_ok($$ select * from public.news $$, '42501', null, 'anon cannot read the table');
select throws_ok($$ insert into public.news (slug, title) values ('anon', '{"en":"X"}') $$,
  '42501', null, 'anon cannot write the table');
reset role;

select * from finish();
rollback;
