-- 2b-2b: final status of an application whose payment was refunded before a decision.
-- Alone in this file: Postgres cannot use a new enum value in the transaction that adds it.
alter type public.application_status add value if not exists 'withdrawn';
