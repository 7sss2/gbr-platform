-- policy_versions is public (RLS policy "policy versions readable" is for anon and authenticated), but
-- 20261004001100_hardening.sql revoked default privileges from anon before the table existed, so anon had no SELECT:
-- the privacy page and getCurrentPolicy() failed with 42501 for a visitor who is not signed in. Reading only;
-- writes stay with policy_version_publish and migrations.
grant select on public.policy_versions to anon;
