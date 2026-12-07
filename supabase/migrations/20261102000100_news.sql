-- News for the public site. Staff (super admin with MFA) write the table; the public reads only the view.
-- Images live in a public bucket: they illustrate a story, not people's documents.

create table public.news (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{1,120}$'),
  title jsonb not null check (jsonb_typeof(title) = 'object' and coalesce(btrim(title ->> 'en'), '') <> ''),
  body jsonb not null default '{}'::jsonb check (jsonb_typeof(body) = 'object'),
  cover_path text check (cover_path is null or char_length(cover_path) <= 300),
  published_at date not null default current_date,
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index news_published_idx on public.news (published_at desc) where published;

create trigger news_updated_at before update on public.news
  for each row execute function public.set_updated_at();
create trigger news_audit after insert or update or delete on public.news
  for each row execute function public.audit_row();

alter table public.news enable row level security;
revoke all on public.news from anon, authenticated;
grant select, insert, update, delete on public.news to authenticated;
create policy "super admin reads news" on public.news
  for select to authenticated using (public.has_role('super_admin'));
create policy "super admin adds news" on public.news
  for insert to authenticated with check (public.has_role('super_admin'));
create policy "super admin edits news" on public.news
  for update to authenticated using (public.has_role('super_admin')) with check (public.has_role('super_admin'));
create policy "super admin deletes news" on public.news
  for delete to authenticated using (public.has_role('super_admin'));

create or replace view public.public_news with (security_invoker = false, security_barrier = true) as
  select n.slug, n.title, n.body, n.cover_path, n.published_at
  from public.news n
  where n.published;
revoke all on public.public_news from anon, authenticated;
grant select on public.public_news to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('news-images', 'news-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "super admin uploads news images" on storage.objects
  for insert to authenticated with check (bucket_id = 'news-images' and public.has_role('super_admin'));
create policy "super admin replaces news images" on storage.objects
  for update to authenticated using (bucket_id = 'news-images' and public.has_role('super_admin'))
  with check (bucket_id = 'news-images' and public.has_role('super_admin'));
create policy "super admin removes news images" on storage.objects
  for delete to authenticated using (bucket_id = 'news-images' and public.has_role('super_admin'));
