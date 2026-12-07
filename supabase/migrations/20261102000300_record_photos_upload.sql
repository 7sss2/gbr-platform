-- The admin panel uploads record photos from the browser: only a super admin (with MFA) may write to the bucket.
-- The bucket itself is public for reading (20261020000100_record_photos_date_text.sql).

create policy "super admin uploads record photos" on storage.objects
  for insert to authenticated with check (bucket_id = 'record-photos' and public.has_role('super_admin'));
create policy "super admin replaces record photos" on storage.objects
  for update to authenticated using (bucket_id = 'record-photos' and public.has_role('super_admin'))
  with check (bucket_id = 'record-photos' and public.has_role('super_admin'));
create policy "super admin removes record photos" on storage.objects
  for delete to authenticated using (bucket_id = 'record-photos' and public.has_role('super_admin'));
