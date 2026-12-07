-- 2b-1 Control Center: staff roles go through guarded functions only.

drop policy "super admin manages roles" on public.staff_roles;
revoke insert, update, delete on public.staff_roles from authenticated;

create or replace function public.staff_apply_roles(
  p_actor uuid, p_user uuid, p_roles public.staff_role[], p_country char(2), p_add_only boolean
) returns public.staff_role[]
language plpgsql security definer set search_path = '' as $$
declare
  v_final public.staff_role[];
  v_was_admin boolean;
begin
  if p_roles is null or p_add_only is null then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  if not exists (select 1 from auth.users where id = p_user) then
    raise exception 'USER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if 'country_officer' = any (p_roles) and p_country is null then
    raise exception 'COUNTRY_REQUIRED' using errcode = 'P0001';
  end if;
  -- one role change at a time: two admins must not demote each other concurrently
  perform pg_advisory_xact_lock(hashtext('public.staff_roles'));

  select coalesce(array_agg(distinct r order by r), '{}') into v_final from (
    select unnest(p_roles) as r
    union
    select role from public.staff_roles where user_id = p_user and p_add_only
  ) s;

  v_was_admin := exists (select 1 from public.staff_roles where user_id = p_user and role = 'super_admin');
  if v_was_admin and not ('super_admin' = any (v_final)) then
    if p_user = p_actor then
      raise exception 'SELF_DEMOTION' using errcode = 'P0001';
    end if;
    if (select count(*) from public.staff_roles where role = 'super_admin') <= 1 then
      raise exception 'LAST_SUPER_ADMIN' using errcode = 'P0001';
    end if;
  end if;

  delete from public.staff_roles where user_id = p_user and not (role = any (v_final));
  insert into public.staff_roles (user_id, role, country_code)
  select p_user, r, case when r = 'country_officer' then coalesce(p_country,
    (select e.country_code from public.staff_roles e where e.user_id = p_user and e.role = 'country_officer')) end
  from unnest(v_final) r
  on conflict (user_id, role) do update set country_code = excluded.country_code
    where public.staff_roles.role = 'country_officer' and excluded.country_code is not null;
  return v_final;
end $$;

create or replace function public.staff_set_roles(p_user uuid, p_roles public.staff_role[], p_country char(2))
returns public.staff_role[]
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return public.staff_apply_roles(auth.uid(), p_user, p_roles, p_country, false);
end $$;

create or replace function public.staff_directory()
returns table (user_id uuid, email text, full_name text, roles public.staff_role[], country_code char(2),
               last_sign_in_at timestamptz, invited_at timestamptz, mfa_enabled boolean, open_cases integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return query
    select u.id, u.email::text, p.full_name, array_agg(s.role order by s.role), max(s.country_code),
           u.last_sign_in_at, u.invited_at,
           exists (select 1 from auth.mfa_factors f
                   where f.user_id = u.id and f.factor_type = 'totp' and f.status = 'verified'),
           (select count(*)::integer from public.applications a
            where a.assigned_expert_id = u.id and a.status in ('under_review', 'additional_evidence', 'committee_review'))
    from public.staff_roles s
    join auth.users u on u.id = s.user_id
    left join public.profiles p on p.id = u.id
    group by u.id, p.full_name
    order by lower(coalesce(nullif(btrim(p.full_name), ''), u.email));
end $$;

create or replace function public.auth_user_by_email(p_email text)
returns table (id uuid, email_confirmed_at timestamptz, last_sign_in_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.id, u.email_confirmed_at, u.last_sign_in_at from auth.users u
  where lower(u.email) = lower(btrim(p_email)) limit 1;
$$;

revoke execute on function public.staff_apply_roles(uuid, uuid, public.staff_role[], char, boolean),
  public.auth_user_by_email(text) from public, anon, authenticated;
grant execute on function public.staff_apply_roles(uuid, uuid, public.staff_role[], char, boolean),
  public.auth_user_by_email(text) to service_role;
revoke execute on function public.staff_set_roles(uuid, public.staff_role[], char), public.staff_directory()
  from public, anon;
grant execute on function public.staff_set_roles(uuid, public.staff_role[], char), public.staff_directory()
  to authenticated;
