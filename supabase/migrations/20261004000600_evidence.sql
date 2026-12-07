create type public.evidence_status as enum ('uploaded', 'processing', 'accepted', 'rejected', 'superseded');
create sequence public.evidence_number_seq;

-- EV-00000001; widens past 8 digits instead of truncating
create or replace function public.next_evidence_number() returns text
language plpgsql volatile set search_path = '' as $$
declare
  n bigint := nextval('public.evidence_number_seq');
begin
  return 'EV-' || lpad(n::text, greatest(8, length(n::text)), '0');
end $$;

create table public.evidence_files (
  id uuid primary key default gen_random_uuid(),
  evidence_number text not null unique
    default public.next_evidence_number(),
  application_id uuid not null references public.applications (id) on delete cascade,
  evidence_type public.evidence_type not null,
  title text check (char_length(title) <= 200),
  status public.evidence_status not null default 'uploaded',
  current_version_id uuid,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index evidence_files_app_idx on public.evidence_files (application_id);

create table public.evidence_versions (
  id uuid primary key default gen_random_uuid(),
  evidence_file_id uuid not null references public.evidence_files (id) on delete cascade,
  version integer not null check (version > 0),
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  unique (evidence_file_id, version)
);

alter table public.evidence_files
  add constraint evidence_files_current_version_fk
  foreign key (current_version_id) references public.evidence_versions (id) deferrable initially deferred;

create table public.evidence_comments (
  id uuid primary key default gen_random_uuid(),
  evidence_file_id uuid not null references public.evidence_files (id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users (id),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create trigger evidence_files_updated_at before update on public.evidence_files
  for each row execute function public.set_updated_at();

-- Versions: never updated; deleted only when a draft application is deleted (cascade)
create or replace function public.evidence_versions_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.evidence_files f join public.applications a on a.id = f.application_id
    where f.id = old.evidence_file_id and a.status <> 'draft'
  ) then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  return old;
end $$;
create trigger evidence_versions_guard before update or delete on public.evidence_versions
  for each row execute function public.evidence_versions_guard();

create trigger evidence_versions_no_truncate before truncate on public.evidence_versions
  for each statement execute function public.forbid_mutation();
revoke truncate on public.evidence_versions, public.evidence_files from anon, authenticated, service_role;

-- Cascade-safe delete guards: submitted cases and their evidence are never deleted by any role
create or replace function public.applications_delete_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- only never-submitted drafts (a case returned to draft by pre-check keeps its trail)
  if old.status <> 'draft' or old.submitted_at is not null then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  return old;
end $$;
create trigger applications_delete_guard before delete on public.applications
  for each row execute function public.applications_delete_guard();

create or replace function public.evidence_files_delete_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_status public.application_status;
begin
  select status into v_status from public.applications where id = old.application_id;
  -- application row already gone => cascade from a draft application the guard allowed
  if found and v_status <> 'draft' then
    raise exception 'IMMUTABLE_ROW' using errcode = 'P0001';
  end if;
  return old;
end $$;
create trigger evidence_files_delete_guard before delete on public.evidence_files
  for each row execute function public.evidence_files_delete_guard();

create trigger evidence_files_audit after insert or update or delete on public.evidence_files
  for each row execute function public.audit_row();
create trigger evidence_versions_audit after insert on public.evidence_versions
  for each row execute function public.audit_row();
create trigger evidence_comments_audit after insert on public.evidence_comments
  for each row execute function public.audit_row();

create or replace function public.register_evidence_version(
  p_file uuid, p_storage_path text, p_file_name text, p_mime text,
  p_size bigint, p_sha256 text, p_uploaded_by uuid
) returns public.evidence_versions
language plpgsql security definer set search_path = '' as $$
declare
  v_status public.application_status;
  v_app uuid;
  v_next integer;
  v_row public.evidence_versions;
begin
  select a.status, a.id into v_status, v_app
  from public.evidence_files f join public.applications a on a.id = f.application_id
  where f.id = p_file
  for update of f for share of a;
  if not found then
    raise exception 'EVIDENCE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_status not in ('draft', 'additional_evidence') then
    raise exception 'EVIDENCE_LOCKED' using errcode = 'P0001';
  end if;

  if public.evidence_path_app(p_storage_path) is distinct from v_app
     or public.evidence_path_file(p_storage_path) is distinct from p_file
     or not exists (select 1 from storage.objects o
                    where o.bucket_id = 'evidence' and o.name = p_storage_path) then
    raise exception 'EVIDENCE_PATH_INVALID' using errcode = 'P0001';
  end if;

  select coalesce(max(version), 0) + 1 into v_next
  from public.evidence_versions where evidence_file_id = p_file;

  insert into public.evidence_versions
    (evidence_file_id, version, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
  values (p_file, v_next, p_storage_path, p_file_name, p_mime, p_size, lower(p_sha256), p_uploaded_by)
  returning * into v_row;

  update public.evidence_files
  set current_version_id = v_row.id, status = 'uploaded'
  where id = p_file;

  return v_row;
end $$;
revoke execute on function public.register_evidence_version(uuid, text, text, text, bigint, text, uuid)
  from public, anon, authenticated;
grant execute on function public.register_evidence_version(uuid, text, text, text, bigint, text, uuid)
  to service_role;

alter table public.evidence_files enable row level security;
alter table public.evidence_versions enable row level security;
alter table public.evidence_comments enable row level security;

create policy "read evidence of readable cases" on public.evidence_files
  for select to authenticated using (public.can_read_application(application_id));
create policy "applicant adds evidence while editable" on public.evidence_files
  for insert to authenticated
  with check (public.applicant_can_edit_evidence(application_id) and created_by = auth.uid() and status = 'uploaded');
create policy "assessors set evidence status" on public.evidence_files
  for update to authenticated
  using (public.can_assess_application(application_id))
  with check (public.can_assess_application(application_id) and status in ('accepted', 'rejected')
              and current_version_id is not null);
create policy "applicant removes evidence from draft" on public.evidence_files
  for delete to authenticated
  using (exists (select 1 from public.applications a
                 where a.id = application_id and a.applicant_id = auth.uid() and a.status = 'draft'));

revoke insert, update on public.evidence_files from anon, authenticated;
grant insert (id, application_id, evidence_type, title) on public.evidence_files to authenticated;
grant update (status) on public.evidence_files to authenticated;

create policy "read versions of readable cases" on public.evidence_versions
  for select to authenticated
  using (exists (select 1 from public.evidence_files f
                 where f.id = evidence_file_id and public.can_read_application(f.application_id)));
revoke insert, update, delete on public.evidence_versions from anon, authenticated;

create policy "read comments of readable cases" on public.evidence_comments
  for select to authenticated
  using (exists (select 1 from public.evidence_files f
                 where f.id = evidence_file_id and public.can_read_application(f.application_id)));
create policy "assessors comment" on public.evidence_comments
  for insert to authenticated
  with check (author_id = auth.uid() and exists (
    select 1 from public.evidence_files f
    where f.id = evidence_file_id and public.can_assess_application(f.application_id)));
revoke insert, update, delete on public.evidence_comments from anon, authenticated;
grant insert (evidence_file_id, body) on public.evidence_comments to authenticated;

-- Storage buckets
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('evidence', 'evidence', false, 5368709120, array[
    'video/mp4', 'video/quicktime', 'video/webm',
    'image/jpeg', 'image/png', 'image/webp', 'image/heic',
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('certificates', 'certificates', false, 10485760, array['application/pdf']);

-- Path: {application_id}/{evidence_file_id}/{random}-{file_name}
create or replace function public.evidence_path_app(p_name text) returns uuid
language plpgsql immutable as $$
begin
  return (storage.foldername(p_name))[1]::uuid;
exception when others then
  return null;
end $$;

create or replace function public.evidence_path_file(p_name text) returns uuid
language plpgsql immutable as $$
begin
  return (storage.foldername(p_name))[2]::uuid;
exception when others then
  return null;
end $$;

create policy "applicant uploads evidence objects" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'evidence'
    and public.applicant_can_edit_evidence(public.evidence_path_app(name))
    and exists (select 1 from public.evidence_files f
                where f.id = public.evidence_path_file(name)
                  and f.application_id = public.evidence_path_app(name))
  );
create policy "read evidence objects of readable cases" on storage.objects
  for select to authenticated
  using (bucket_id = 'evidence' and public.can_read_application(public.evidence_path_app(name)));
-- No update/delete policies on storage.objects: objects can't be overwritten or removed by clients.
