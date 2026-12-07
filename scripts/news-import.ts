// Moves the published news archive of the old Tilda site into the GBR database.
//
//   fetch   reads the public feeds of https://globalbestrecords.org/news (read-only, throttled, cached in .cache/news)
//           and writes supabase/import/news.json; --redirects <file> also writes the old-address table for the site.
//   import  insert-only: adds the articles whose slug is not in the database yet (cover upload to `news-images` + row).
//           Existing slugs are skipped completely, so edits made in the panel are never overwritten; re-running is safe.
//           Env: SUPABASE_URL (default http://127.0.0.1:57321) and SUPABASE_SERVICE_ROLE_KEY. A non-local URL needs --allow-remote.
//   review  writes the owner's review list (banned words, dates to confirm) as Markdown: --out <file>.
//
//   Run with --no-lock: sharp and turndown must stay out of the functions' lock file, which goes into every bundle.
//   deno run --allow-all --no-lock --config supabase/functions/deno.json scripts/news-import.ts <fetch|import|review> [options]
import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "../supabase/functions/_shared/env.ts";
import {
  assertTargetAllowed,
  assignSlugs,
  decodeEntities,
  HOLD_SLUGS,
  htmlToMarkdown,
  postUid,
  redirectTable,
  scanBanned,
  toRow,
  onlyNew,
  upsertRows,
  type NewsItem,
  type NewsRow,
} from "./lib/news.ts";

export { HOLD_SLUGS };

const SITE = "https://globalbestrecords.org";
const NEWS_PAGE = `${SITE}/news`;
const CACHE = ".cache/news";
const NEWS_JSON = "supabase/import/news.json";
const BUCKET = "news-images";
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const MAX_COVER_SIDE = 2400;
const REQUEST_GAP_MS = 300; // about 3 requests a second
const HEADERS = { "user-agent": "GBR news archive import (owner migration, read-only)", referer: NEWS_PAGE };

interface TildaPost {
  uid: string;
  title: string;
  descr: string;
  text: string;
  date: string;
  published: string;
  url: string;
  image: string;
  needGetPost?: boolean;
}

const exists = (path: string) => Deno.stat(path).then(() => true, () => false);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastRequest = 0;

async function politeFetch(url: string): Promise<Response> {
  const wait = lastRequest + REQUEST_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

/** Text of `url`, from the cache when it was fetched before. */
async function cachedText(file: string, url: string): Promise<string> {
  const path = `${CACHE}/${file}`;
  if (await exists(path)) return Deno.readTextFile(path);
  const text = await (await politeFetch(url)).text();
  await Deno.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  await Deno.writeTextFile(path, text);
  return text;
}

async function collectPosts(): Promise<{ posts: TildaPost[]; feeds: number }> {
  const page = await cachedText("page.html", NEWS_PAGE);
  const feedUids = [...new Set([...page.matchAll(/feeduid:'(\d+)'/g)].map((m) => m[1]))];
  if (!feedUids.length) throw new Error("No feed found on the news page: the Tilda markup changed");
  const zone = /data-tilda-root-zone="([^"]*)"/.exec(page)?.[1];
  const endpoint = zone ? `feeds.tildaapi.${zone}` : "feeds.tildacdn.com";

  const byUid = new Map<string, TildaPost>();
  for (const feed of feedUids) {
    for (let slice = 1; slice < 100; slice++) {
      const url = `https://${endpoint}/api/getfeed/?feeduid=${feed}&slice=${slice}&size=`;
      const data = JSON.parse(await cachedText(`feeds/${feed}-${slice}.json`, url));
      for (const post of data.posts as TildaPost[]) byUid.set(post.uid, post);
      if (!data.nextslice || !data.posts.length) break;
    }
  }
  const posts = [...byUid.values()];
  for (const post of posts) {
    if (!post.needGetPost) continue;
    const url = `https://${endpoint}/api/getpost/?postuid=${post.uid}`;
    post.text = JSON.parse(await cachedText(`posts/${post.uid}.json`, url)).post.text ?? "";
  }
  return { posts, feeds: feedUids.length };
}

async function readNewsJson(): Promise<NewsItem[]> {
  return await exists(NEWS_JSON) ? JSON.parse(await Deno.readTextFile(NEWS_JSON)) : [];
}

async function fetchCommand(redirectsFile: string | undefined): Promise<void> {
  const { posts, feeds } = await collectPosts();
  const before = await readNewsJson();
  const existing = new Map(before.map((i) => [postUid(i.old_url), i.slug]));
  const slugs = assignSlugs(posts.map((p) => ({ uid: p.uid, title: decodeEntities(p.title), published: p.published, url: p.url })), existing);
  const items: NewsItem[] = posts
    .map((p) => ({
      slug: slugs.get(p.uid)!,
      title: decodeEntities(p.title).trim(),
      date: p.date.slice(0, 10),
      body: htmlToMarkdown(p.text || p.descr || ""),
      cover_url: p.image || null,
      old_url: p.url,
      lang: "en",
      published: p.published,
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.published.localeCompare(a.published) || a.slug.localeCompare(b.slug))
    .map(({ published: _published, ...item }) => item);
  await Deno.mkdir("supabase/import", { recursive: true });
  await Deno.writeTextFile(NEWS_JSON, JSON.stringify(items, null, 2) + "\n");
  if (redirectsFile) await Deno.writeTextFile(redirectsFile, JSON.stringify(redirectTable(items), null, 2) + "\n");
  const bytes = (await Deno.stat(NEWS_JSON)).size;
  console.log(`feeds ${feeds}, posts ${posts.length}, with cover ${items.filter((i) => i.cover_url).length}, empty body ${items.filter((i) => !i.body).length}`);
  console.log(`wrote ${NEWS_JSON} (${bytes} bytes)${redirectsFile ? ` and ${redirectsFile}` : ""}`);
}

// ---- covers ----

interface Cover {
  path: string;
  bytes: Uint8Array;
  contentType: string;
  note?: string;
}

const TYPES: Record<string, { ext: string; contentType: string }> = {
  "image/jpeg": { ext: "jpg", contentType: "image/jpeg" },
  "image/png": { ext: "png", contentType: "image/png" },
  "image/webp": { ext: "webp", contentType: "image/webp" },
};

function sniff(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0x52 && bytes[8] === 0x57) return "image/webp";
  return "other";
}

async function download(url: string, slug: string): Promise<Uint8Array> {
  const file = `${CACHE}/covers/${slug}.src`;
  if (await exists(file)) return Deno.readFile(file);
  const bytes = new Uint8Array(await (await politeFetch(url)).arrayBuffer());
  await Deno.mkdir(`${CACHE}/covers`, { recursive: true });
  await Deno.writeFile(file, bytes);
  return bytes;
}

/** Fits the image into the 5 MB bucket limit (or into a type the bucket accepts) with sharp. */
async function shrinkToJpeg(bytes: Uint8Array): Promise<Uint8Array> {
  const { default: sharp } = await import("npm:sharp@0.35.5");
  let side = MAX_COVER_SIDE;
  for (let quality = 85; ; quality -= 10, side = Math.round(side * 0.85)) {
    const out = await sharp(bytes).rotate().resize(side, side, { fit: "inside", withoutEnlargement: true }).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (out.length <= MAX_COVER_BYTES || quality <= 45) return new Uint8Array(out);
  }
}

async function prepareCover(item: NewsItem): Promise<Cover> {
  const raw = await download(item.cover_url!, item.slug);
  const type = TYPES[sniff(raw)];
  if (type && raw.length <= MAX_COVER_BYTES) return { path: `${item.slug}.${type.ext}`, bytes: raw, contentType: type.contentType };
  const small = await shrinkToJpeg(raw);
  const note = type ? `resized from ${(raw.length / 1048576).toFixed(1)} MB` : "converted to JPEG";
  return { path: `${item.slug}.jpg`, bytes: small, contentType: "image/jpeg", note };
}

async function importCommand(allowRemote: boolean): Promise<void> {
  const url = Deno.env.get("SUPABASE_URL") ?? "http://127.0.0.1:57321";
  assertTargetAllowed(url, allowRemote);
  const db = createClient(url, requireEnv("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  const items = await readNewsJson();
  if (!items.length) throw new Error(`${NEWS_JSON} is empty: run the fetch step first`);

  const { fresh, skipped } = onlyNew(items, await existingSlugs(db as unknown as SlugReader));
  const rows: NewsRow[] = [];
  const failures: string[] = [];
  const notes: string[] = [];
  let uploaded = 0;
  for (const item of fresh) {
    if (!item.cover_url) {
      rows.push(toRow(item, null));
      continue;
    }
    try {
      const cover = await prepareCover(item);
      const { error } = await db.storage.from(BUCKET).upload(cover.path, cover.bytes, { contentType: cover.contentType, upsert: true });
      if (error) throw new Error(error.message);
      rows.push(toRow(item, cover.path));
      uploaded++;
      if (cover.note) notes.push(`${item.slug}: ${cover.note}`);
    } catch (e) {
      // the row is still imported, without a cover; the owner can add one in the panel
      failures.push(`${item.slug}: ${(e as Error).message}`);
      rows.push(toRow(item, null));
    }
  }
  await upsertRows(db, rows);

  const { count, error } = await db.from("news").select("slug", { count: "exact", head: true });
  if (error) throw error;
  console.log(`rows inserted ${rows.length}, skipped (already in the database) ${skipped}, covers uploaded ${uploaded}, no cover in source ${fresh.filter((i) => !i.cover_url).length}, cover failures ${failures.length}`);
  console.log(`news rows in the database now: ${count}`);
  for (const n of notes) console.log(`  note ${n}`);
  for (const f of failures) console.log(`  failed ${f}`);
}

interface SlugReader {
  from(table: string): {
    select(columns: string): {
      order(column: string): { range(from: number, to: number): PromiseLike<{ data: { slug: string }[] | null; error: { message: string } | null }> };
    };
  };
}

async function existingSlugs(db: SlugReader): Promise<Set<string>> {
  const slugs = new Set<string>();
  const page = 1000;
  for (let from = 0;; from += page) {
    const { data, error } = await db.from("news").select("slug").order("slug").range(from, from + page - 1);
    if (error || !data) throw new Error(`reading existing news failed: ${error?.message}`);
    for (const r of data) slugs.add(r.slug);
    if (data.length < page) return slugs;
  }
}

// ---- review ----

const PIPE = /\|/g;
const cell = (text: string) => text.replace(PIPE, "\\|").replace(/\s+/g, " ").trim();
const ruDate = (iso: string) => iso.split("-").reverse().join(".");
const CONFIRM_DATES = new Set(["2026-10-31", "2026-11-01"]);

async function reviewCommand(out: string): Promise<void> {
  const items = await readNewsJson();
  const hits = items.flatMap((i) =>
    scanBanned(`${i.title}. ${i.body}`).map((h) => ({ slug: i.slug, word: h.word, excerpt: h.excerpt }))
  );
  const articlesWithHits = new Set(hits.map((h) => h.slug)).size;
  const dated = items.filter((i) => CONFIRM_DATES.has(i.date));
  const lines = [
    "# Проверка импортированных новостей",
    "",
    "## Скрыто до решения владельца",
    "",
    "Три статьи представляют IRWR как независимую или внешнюю организацию-партнёра. Они импортированы со статусом «не опубликовано», текст не менялся. Старые адреса этих статей ведут на список новостей. Владелец решает: отредактировать текст, опубликовать как есть или оставить скрытой (статус меняется в админ-панели, повторный импорт его не трогает).",
    "",
    "| Статья (slug) | Заголовок | Причина |",
    "| --- | --- | --- |",
    ...items.filter((i) => HOLD_SLUGS.includes(i.slug)).map((i) => `| ${i.slug} | ${cell(i.title)} | IRWR как независимый или внешний партнёр |`),
    "",
    `Всего статей: ${items.length}. Тексты импортированы как есть, без правок: решение о каждой правке принимает владелец.`,
    "",
    "## Статьи с запрещёнными словами",
    "",
    "Слова: judge, adjudicator, interstate, free, paid, price, IRWR (целые слова, любой регистр; для judge, adjudicator и price учтено и множественное число).",
    `Найдено ${hits.length} совпадений в ${articlesWithHits} статьях.`,
    "",
    "| Статья (slug) | Слово | Фрагмент |",
    "| --- | --- | --- |",
    ...hits.map((h) => `| ${h.slug} | ${h.word} | ${cell(h.excerpt)} |`),
    "",
    "## Даты 31.10.2026 и 01.11.2026 на подтверждение",
    "",
    "Эти даты могут быть датой загрузки на старый сайт, а не датой события. Нужно подтвердить или назвать верную дату (в админ-панели у новости меняется поле «Дата публикации»).",
    "",
    `Статей: ${dated.length}.`,
    "",
    "| Дата | Статья (slug) | Заголовок |",
    "| --- | --- | --- |",
    ...dated.map((i) => `| ${ruDate(i.date)} | ${i.slug} | ${cell(i.title)} |`),
    "",
  ];
  await Deno.writeTextFile(out, lines.join("\n"));
  console.log(`wrote ${out}: ${hits.length} banned-word hits in ${articlesWithHits} articles, ${dated.length} articles on the dates to confirm`);
}

// ---- main ----

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

if (import.meta.main) {
  const [command, ...args] = Deno.args;
  if (command === "fetch") await fetchCommand(option(args, "--redirects"));
  else if (command === "import") await importCommand(args.includes("--allow-remote"));
  else if (command === "review") await reviewCommand(option(args, "--out") ?? "docs/news-review.md");
  else {
    console.error("Usage: news-import.ts <fetch [--redirects file] | import [--allow-remote] | review [--out file]>");
    Deno.exit(2);
  }
}
