-- DEMO CLEANUP (not a migration). Idempotent.
-- Plan 3c replaced the demo decision with staff mode (expert review + the decide Edge Function).
-- This file only removes the demo functions from local databases created before that.

drop function if exists public.demo_decide(uuid);
drop function if exists public.demo__as_admin(uuid, public.application_status, text);
drop function if exists public.demo__as_system(uuid, public.application_status, text);
drop function if exists public.demo_pay(uuid);
drop function if exists public.demo_submit(uuid);
