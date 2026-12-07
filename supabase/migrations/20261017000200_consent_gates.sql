-- KZ data residency, part A: writes and staff roles require a current pd_processing consent (spec 5.1).
-- Only end users are gated (auth.role() = 'authenticated'). Service role, postgres and the
-- handle_new_user() trigger running inside GoTrue (no JWT claims) are not affected.

create or replace function public.require_current_consent() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() = 'authenticated' and not public.has_current_consent(auth.uid()) then
    raise exception 'CONSENT_REQUIRED' using errcode = 'P0001';
  end if;
  return new;
end $$;

revoke execute on function public.require_current_consent() from public, anon, authenticated;

-- profiles: only personal data needs consent (locale and applicant type stay writable)
create trigger profiles_require_consent_insert before insert on public.profiles
  for each row when (new.full_name is not null or new.phone is not null or new.country_code is not null)
  execute function public.require_current_consent();
create trigger profiles_require_consent_update before update on public.profiles
  for each row when (new.full_name is distinct from old.full_name
                     or new.phone is distinct from old.phone
                     or new.country_code is distinct from old.country_code)
  execute function public.require_current_consent();

create trigger organizations_require_consent before insert or update on public.organizations
  for each row execute function public.require_current_consent();
create trigger applications_require_consent before insert or update on public.applications
  for each row execute function public.require_current_consent();
create trigger witnesses_require_consent before insert or update on public.witnesses
  for each row execute function public.require_current_consent();
create trigger evidence_files_require_consent before insert on public.evidence_files
  for each row execute function public.require_current_consent();
create trigger evidence_comments_require_consent before insert on public.evidence_comments
  for each row execute function public.require_current_consent();
create trigger messages_require_consent before insert on public.messages
  for each row execute function public.require_current_consent();
create trigger appeals_require_consent before insert on public.appeals
  for each row execute function public.require_current_consent();
create trigger committee_reviews_require_consent before insert on public.committee_reviews
  for each row execute function public.require_current_consent();

-- Staff roles count only with MFA (aal2) and the staff member's own current consent.
create or replace function public.has_role(r public.staff_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.staff_roles s where s.user_id = auth.uid() and s.role = r)
     and public.has_current_consent(auth.uid());
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.staff_roles s where s.user_id = auth.uid())
     and public.has_current_consent(auth.uid());
$$;

-- Sign-up no longer carries personal data: the profile is created empty, the name is
-- entered after consent.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_locale text := new.raw_user_meta_data ->> 'locale';
begin
  if v_locale is null or not exists (select 1 from public.languages l where l.code = v_locale) then
    v_locale := 'en';
  end if;
  insert into public.profiles (id, locale) values (new.id, v_locale);
  return new;
end $$;

create or replace function public.has_country_access(cc char(2)) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.staff_roles s
                 where s.user_id = auth.uid() and s.role = 'country_officer' and s.country_code = cc)
     and public.has_current_consent(auth.uid());
$$;

revoke execute on function public.has_country_access(char) from public, anon;
grant execute on function public.has_country_access(char) to authenticated, service_role;

-- Evidence upload into Storage goes straight from the client: it needs consent too.
drop policy "applicant uploads evidence objects" on storage.objects;
create policy "applicant uploads evidence objects" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'evidence'
    and public.has_current_consent(auth.uid())
    and public.applicant_can_edit_evidence(public.evidence_path_app(name))
    and exists (select 1 from public.evidence_files f
                where f.id = public.evidence_path_file(name)
                  and f.application_id = public.evidence_path_app(name))
  );
