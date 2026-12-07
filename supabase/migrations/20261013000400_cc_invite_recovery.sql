-- 2b-1 Control Center fixes: invite recovery (has_password) and staff reading switched-off categories.

-- An invitee who opened the link but never finished /welcome is confirmed and "signed in" yet never chose a
-- password: staff-invite and the directory need to see that to send a new (recovery) link.
-- GoTrue stores a random password hash when an invite link is verified (and for admin createUser without a
-- password), so encrypted_password alone cannot tell. An invited user therefore counts as having a password only
-- once /welcome sets user_metadata.password_set together with the password (web/src/lib/welcome.ts).
create function public.auth_user_has_password(u auth.users) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(u.encrypted_password, '') <> ''
     and (u.invited_at is null or coalesce(u.raw_user_meta_data ->> 'password_set', '') = 'true');
$$;
revoke execute on function public.auth_user_has_password(auth.users) from public, anon, authenticated;

drop function public.auth_user_by_email(text);
create function public.auth_user_by_email(p_email text)
returns table (id uuid, email_confirmed_at timestamptz, last_sign_in_at timestamptz, has_password boolean)
language sql stable security definer set search_path = '' as $$
  select u.id, u.email_confirmed_at, u.last_sign_in_at, public.auth_user_has_password(u)
  from auth.users u
  where lower(u.email) = lower(btrim(p_email)) limit 1;
$$;
revoke execute on function public.auth_user_by_email(text) from public, anon, authenticated;
grant execute on function public.auth_user_by_email(text) to service_role;

drop function public.staff_directory();
create function public.staff_directory()
returns table (user_id uuid, email text, full_name text, roles public.staff_role[], country_code char(2),
               last_sign_in_at timestamptz, invited_at timestamptz, mfa_enabled boolean, open_cases integer,
               has_password boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_super_admin();
  return query
    select u.id, u.email::text, p.full_name, array_agg(s.role order by s.role), max(s.country_code),
           u.last_sign_in_at, u.invited_at,
           exists (select 1 from auth.mfa_factors f
                   where f.user_id = u.id and f.factor_type = 'totp' and f.status = 'verified'),
           (select count(*)::integer from public.applications a
            where a.assigned_expert_id = u.id and a.status in ('under_review', 'additional_evidence', 'committee_review')),
           public.auth_user_has_password(u)
    from public.staff_roles s
    join auth.users u on u.id = s.user_id
    left join public.profiles p on p.id = u.id
    group by u.id, p.full_name
    order by lower(coalesce(nullif(btrim(p.full_name), ''), u.email));
end $$;
revoke execute on function public.staff_directory() from public, anon;
grant execute on function public.staff_directory() to authenticated;

-- Staff keep seeing the category (and its evidence matrix) of a case after the category is switched off.
create policy "staff read all categories" on public.record_categories
  for select to authenticated using (public.is_staff());
create policy "staff read all requirements" on public.category_requirements
  for select to authenticated using (public.is_staff());
