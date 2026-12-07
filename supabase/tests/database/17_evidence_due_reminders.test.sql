begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000e', 'e@test.local');
insert into public.applications (id, applicant_id, category_id, title, country_code, status)
select ('34000000-0000-0000-0000-00000000000' || n)::uuid, '00000000-0000-0000-0000-00000000000a',
       '20000000-0000-0000-0000-000000000001', 'Case ' || n, 'KZ',
       case when n = 5 then 'under_review' else 'additional_evidence' end::public.application_status
from generate_series(1, 5) n;

insert into public.evidence_requests (application_id, requested_by, message, due_at, resolved_at, reminded_at) values
  -- 1: due in 24h → reminded
  ('34000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'm', now() + interval '24 hours', null, null),
  -- 2: due in 5 days → not yet
  ('34000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000e', 'm', now() + interval '5 days', null, null),
  -- 3: already reminded → not again
  ('34000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000e', 'm', now() + interval '24 hours', null, now() - interval '1 hour'),
  -- 4: overdue → no reminder (D4: nothing automatic after the deadline)
  ('34000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000e', 'm', now() - interval '1 hour', null, null),
  -- 5: resolved, case back in review → nothing
  ('34000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-00000000000e', 'm', now() + interval '24 hours', now(), null);

select is(public.send_evidence_due_reminders(), 1, 'one reminder sent');
select is((select count(*)::int from public.notifications where type = 'evidence_due'), 1, 'one notification');
select is((select payload ->> 'application_id' from public.notifications where type = 'evidence_due'),
  '34000000-0000-0000-0000-000000000001', 'for the case due soon');
select ok((select payload ? 'due_at' from public.notifications where type = 'evidence_due'), 'payload carries due_at');
select ok((select reminded_at is not null from public.evidence_requests
           where application_id = '34000000-0000-0000-0000-000000000001'), 'request marked reminded');
select is(public.send_evidence_due_reminders(), 0, 'second run sends nothing');

select is((select count(*)::int from cron.job where jobname = 'evidence-due-reminders' and schedule = '0 * * * *'), 1,
  'hourly cron job scheduled');

select * from finish();
rollback;
