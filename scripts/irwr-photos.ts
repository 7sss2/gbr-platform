// Copies the IRWR record photos (images/records/IRWR-xxxxx.jpg) into the public `record-photos` bucket.
// Run after supabase/import/irwr_records.sql (it sets records.photo_path). Safe to re-run.
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… [PHOTO_SOURCE=…] deno run --allow-all --config supabase/functions/deno.json scripts/irwr-photos.ts
// PHOTO_SOURCE defaults to irwr-registry.com. Production copies from staging's public bucket instead
// (…/storage/v1/object/public/record-photos), which also holds photos IRWR never had (e.g. *-commons.jpg).
import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "../supabase/functions/_shared/env.ts";

const SOURCE = Deno.env.get("PHOTO_SOURCE") ?? "https://irwr-registry.com/images/records";
const db = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data: records, error } = await db.from("records").select("record_id, photo_path")
  .like("record_id", "IRWR-%").not("photo_path", "is", null).order("record_id");
if (error) throw error;

let done = 0, skipped = 0;
const failed: string[] = [];
for (const r of records) {
  const path = r.photo_path!;
  const exists = await db.storage.from("record-photos").list("", { search: path, limit: 1 });
  if (exists.data?.some((f) => f.name === path)) { skipped++; continue; }
  const res = await fetch(`${SOURCE}/${path}`);
  if (!res.ok) { failed.push(`${path} (${res.status})`); continue; }
  const up = await db.storage.from("record-photos").upload(path, await res.arrayBuffer(), {
    contentType: res.headers.get("content-type") ?? "image/jpeg",
    upsert: true,
  });
  if (up.error) failed.push(`${path} (${up.error.message})`); else done++;
}
console.log(`uploaded ${done}, already there ${skipped}, failed ${failed.length}`);
for (const f of failed) console.log(`  ✗ ${f}`);
if (failed.length) Deno.exit(1);
