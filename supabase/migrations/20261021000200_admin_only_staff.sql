-- Staff is three people and all are admins: super_admin is the only staff role.
-- Enum labels stay (Postgres cannot drop them without rebuilding every policy on the old-flow
-- tables we keep); rows with another role are removed and the table refuses new ones.
delete from public.staff_roles where role <> 'super_admin';

alter table public.staff_roles
  add constraint staff_roles_admin_only check (role = 'super_admin');
