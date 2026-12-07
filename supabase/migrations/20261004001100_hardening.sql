-- Grant hardening: least privilege on top of Supabase's permissive defaults. RLS remains the row gate.

-- anon: read-only access to public reference data and the public registry, nothing else
revoke all on all tables in schema public from anon;
grant select on public.languages, public.countries, public.record_categories,
  public.category_requirements, public.rule_versions, public.public_records to anon;

-- authenticated: no TRUNCATE / REFERENCES / TRIGGER anywhere
revoke truncate, references, trigger on all tables in schema public from authenticated;

-- staff_roles: writes stay granted because the "super admin manages roles" policy needs them;
-- RLS (has_role('super_admin') with aal2) is the gate. The first super_admin is bootstrapped
-- via service_role / SQL, never from a client.
revoke insert, update, delete on public.staff_roles from authenticated;
grant insert, update, delete on public.staff_roles to authenticated;

-- organizations: clients write only descriptive columns; owner_id defaults to auth.uid().
-- Freeze once used by a non-draft application: see "update own organization while unused".
revoke insert, update on public.organizations from authenticated;
grant insert (name, registration_number, country_code) on public.organizations to authenticated;
grant update (name, registration_number, country_code) on public.organizations to authenticated;

-- Future tables created by postgres in public start closed for anon / without dangerous grants
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger on tables from authenticated;
