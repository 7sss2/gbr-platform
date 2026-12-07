begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@test.local');

select has_column('public', 'notifications', 'delivered_at', 'notifications.delivered_at exists');
select has_trigger('public', 'record_requests', 'record_requests_dispatch', 'dispatch trigger exists');

-- no vault secrets: the insert must still succeed
select lives_ok($$
  insert into public.record_requests (applicant_id, first_name, last_name, age, phone, email, description)
  values ('00000000-0000-0000-0000-00000000000a', 'Aibek', 'Nurlan', 30, '+7 701 123 45 67', 'a@test.local',
          'A long enough description of the record')
$$, 'request insert works without vault secrets');

-- an invalid url makes net.http_post raise: the insert must still succeed
select vault.create_secret('not a valid url', 'notify_url');
select vault.create_secret('key', 'service_role_key');
select lives_ok($$
  insert into public.record_requests (applicant_id, first_name, last_name, age, phone, email, description)
  values ('00000000-0000-0000-0000-00000000000a', 'Aibek', 'Nurlan', 30, '+7 701 123 45 67', 'a@test.local',
          'A long enough description of the record')
$$, 'request insert survives a failing dispatch');

select is((select count(*)::int from public.record_requests), 2, 'both requests stored');

select * from finish();
rollback;
