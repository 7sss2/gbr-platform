// Adds the Russian and French text of records and news to the database.
// Only absent languages are filled, so edits made in the panel survive; certificates are not touched.
//   SUPABASE_SERVICE_ROLE_KEY=… deno run --allow-all --config supabase/functions/deno.json scripts/translations-apply.ts [--allow-remote]
// Env: SUPABASE_URL (default http://127.0.0.1:57321). A non-local URL needs --allow-remote.
import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "../supabase/functions/_shared/env.ts";
import { assertTargetAllowed } from "./lib/news.ts";
import { addMissing, type Localized } from "./lib/translations.ts";

interface Entry {
  id: string;
  title: Localized;
  text: Localized;
}

const DIR = "supabase/import/translations";
const url = Deno.env.get("SUPABASE_URL") ?? "http://127.0.0.1:57321";
assertTargetAllowed(url, Deno.args.includes("--allow-remote"));
const db = createClient(url, requireEnv("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
const read = (name: string): Entry[] => JSON.parse(Deno.readTextFileSync(`${DIR}/${name}.json`));

async function apply(table: "records" | "news", key: string, titleColumn: string, textColumn: string, entries: Entry[]) {
  let updated = 0, absent = 0;
  for (const entry of entries) {
    const { data, error } = await db.from(table).select(`${titleColumn}, ${textColumn}`).eq(key, entry.id).maybeSingle();
    if (error) throw error;
    if (!data) {
      absent++;
      continue;
    }
    const row = data as unknown as Record<string, Localized>;
    const title = addMissing(row[titleColumn] ?? {}, entry.title);
    const text = addMissing(row[textColumn] ?? {}, entry.text);
    if (!title.changed && !text.changed) continue;
    const update = await db.from(table).update({ [titleColumn]: title.value, [textColumn]: text.value }).eq(key, entry.id);
    if (update.error) throw update.error;
    updated++;
  }
  console.log(`${table}: updated ${updated}, not in the database ${absent}, of ${entries.length}`);
}

await apply("records", "record_id", "public_title", "public_summary", read("records"));
await apply("news", "slug", "title", "body", read("news"));
