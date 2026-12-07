import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  assertTargetAllowed,
  HOLD_SLUGS,
  decodeEntities,
  onlyNew,
  scanBanned,
  slugify,
  assignSlugs,
  htmlToMarkdown,
  oldPath,
  redirectTable,
  toRow,
  upsertRows,
  type NewsItem,
  type NewsRow,
} from "./lib/news.ts";

Deno.test("htmlToMarkdown keeps paragraphs, line breaks and links, drops Tilda wrappers", () => {
  const html = '<div class="t-redactor__tte-view"><div class="t-redactor__text">First line<br />Second line<br /><br />' +
    'Next paragraph with <a href="https://example.com/a?b=1">a link</a> and <strong>bold</strong><br /><br />Last one</div></div>';
  const md = htmlToMarkdown(html);
  assertEquals(md.split("\n\n").length, 3);
  assertEquals(md.split("\n\n")[0], "First line  \nSecond line");
  assert(md.includes("[a link](https://example.com/a?b=1)"));
  assert(md.includes("**bold**"));
  assert(!md.includes("t-redactor") && !md.includes("<div"));
});

Deno.test("htmlToMarkdown turns links with unusable schemes into plain text", () => {
  const md = htmlToMarkdown('<div class="t-redactor__text"><a href="denied:tg://search_hashtag?hashtag=GBR">#GBR</a> ok</div>');
  assertEquals(md, "#GBR ok");
});

Deno.test("htmlToMarkdown of empty input is empty", () => {
  assertEquals(htmlToMarkdown(""), "");
  assertEquals(htmlToMarkdown('<div class="t-redactor__tte-view"><div class="t-redactor__text"></div></div>'), "");
});

const post = (uid: string, title: string, published: string, slug = "x"): Parameters<typeof assignSlugs>[0][number] => ({
  uid,
  title,
  published,
  url: `https://globalbestrecords.org/tpost/${uid}-${slug}`,
});

Deno.test("assignSlugs gives identical titles distinct slugs, oldest keeps the plain one", () => {
  const slugs = assignSlugs([
    post("b2", "GBR GLOBAL BEST OF RECORDS", "2026-02-01 10:00:00"),
    post("a1", "GBR GLOBAL BEST OF RECORDS", "2026-01-01 10:00:00"),
    post("c3", "GBR GLOBAL BEST OF RECORDS", "2026-03-01 10:00:00"),
  ]);
  assertEquals(slugs.get("a1"), "gbr-global-best-of-records");
  assertEquals(slugs.get("b2"), "gbr-global-best-of-records-2");
  assertEquals(slugs.get("c3"), "gbr-global-best-of-records-3");
});

Deno.test("assignSlugs is deterministic whatever the input order, and fits the table check", () => {
  const posts = [
    post("a1", "A very long title ".repeat(20), "2026-01-01 00:00:00"),
    post("b2", "Ünïcode — dash & symbols!", "2026-01-02 00:00:00"),
    post("c3", "日本語", "2026-01-03 00:00:00"),
  ];
  const one = assignSlugs(posts);
  const two = assignSlugs([...posts].reverse());
  assertEquals([...one], [...two].sort((x, y) => x[0].localeCompare(y[0])));
  for (const slug of one.values()) assert(/^[a-z0-9-]{1,120}$/.test(slug), slug);
  assertEquals(one.get("c3"), "c3"); // nothing Latin in the title: falls back to the post id
});

Deno.test("assignSlugs keeps slugs that were assigned before, even when a title changed", () => {
  const first = assignSlugs([post("a1", "Old title", "2026-01-01 00:00:00")]);
  const again = assignSlugs([post("a1", "Edited title", "2026-01-01 00:00:00"), post("z9", "Old title", "2026-05-01 00:00:00")], first);
  assertEquals(again.get("a1"), "old-title");
  assertEquals(again.get("z9"), "old-title-2");
});

Deno.test("oldPath and redirectTable use the path of the old address", () => {
  assertEquals(oldPath("https://globalbestrecords.org/tpost/abc1-some-title"), "/tpost/abc1-some-title");
  const item = { slug: "some-title", old_url: "https://globalbestrecords.org/tpost/abc1-some-title" } as NewsItem;
  assertEquals(redirectTable([item]), [{ from: "/tpost/abc1-some-title", to: "some-title" }]);
});

const item = (slug: string, over: Partial<NewsItem> = {}): NewsItem => ({
  slug,
  title: "T " + slug,
  date: "2026-10-01",
  body: "Body",
  cover_url: null,
  old_url: `https://globalbestrecords.org/tpost/${slug}`,
  lang: "en",
  ...over,
});

Deno.test("toRow publishes in English with the source date and the cover path", () => {
  const row = toRow(item("a", { body: "Hello", date: "2026-10-31" }), "a.jpg");
  assertEquals(row, {
    slug: "a",
    title: { en: "T a" },
    body: { en: "Hello" },
    cover_path: "a.jpg",
    published_at: "2026-10-31",
    published: true,
  });
  assertEquals(toRow(item("b", { body: "" }), null).body, {});
});

Deno.test("upsertRows twice leaves one row per slug", async () => {
  const table = new Map<string, NewsRow>();
  const db = {
    from: () => ({
      upsert: (rows: NewsRow[], opts: { onConflict: string }) => {
        assertEquals(opts.onConflict, "slug");
        for (const r of rows) table.set(r.slug, r);
        return Promise.resolve({ error: null });
      },
    }),
  };
  const rows = [toRow(item("a"), null), toRow(item("b"), null), toRow(item("c"), null)];
  await upsertRows(db, rows, 2);
  await upsertRows(db, rows, 2);
  assertEquals(table.size, 3);
});

Deno.test("upsertRows throws the database error", async () => {
  const db = { from: () => ({ upsert: () => Promise.resolve({ error: { message: "boom" } }) }) };
  let message = "";
  try {
    await upsertRows(db, [toRow(item("a"), null)], 10);
  } catch (e) {
    message = (e as Error).message;
  }
  assert(message.includes("boom"));
});

Deno.test("assertTargetAllowed refuses a remote URL unless allowed", () => {
  assertTargetAllowed("http://127.0.0.1:57321", false);
  assertTargetAllowed("http://localhost:54321", false);
  assertThrows(() => assertTargetAllowed("https://abc.supabase.co", false), Error, "--allow-remote");
  assertThrows(() => assertTargetAllowed("http://127.0.0.1.evil.com", false), Error, "--allow-remote");
  assertThrows(() => assertTargetAllowed("not a url", false));
  assertTargetAllowed("https://abc.supabase.co", true);
});

Deno.test("decodeEntities decodes the entities Tilda leaves in titles", () => {
  assertEquals(decodeEntities("CULINARY &amp; GASTRONOMIC &quot;RECORDS&quot; &#39;x&#39; &lt;b&gt;&nbsp;y"), "CULINARY & GASTRONOMIC \"RECORDS\" 'x' <b> y");
});

Deno.test("scanBanned finds the banned words on word boundaries only, with an excerpt", () => {
  const hits = scanBanned("Entry is FREE for all. The jury and a Judge decided. Freedom is not a word to flag. IRWR paid the price; prices vary.");
  assertEquals(hits.map((h) => h.word.toLowerCase()), ["free", "judge", "irwr", "paid", "price", "prices"]);
  assert(hits[0].excerpt.includes("FREE"));
  assertEquals(scanBanned("Nothing here, freedom and interstellar."), []);
  // the excerpt window never cuts an emoji in half
  const emoji = "🎟️".repeat(30) + " price " + "💳".repeat(30);
  assert(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(scanBanned(emoji)[0].excerpt));
});

Deno.test("slugify keeps banned words out of the address (the title itself stays as written)", () => {
  assertEquals(slugify("GBR-IRWR international cooperation"), "gbr-international-cooperation");
  assertEquals(slugify("Free entry, paid judges and prices"), "entry-and");
  assertEquals(slugify("Freedom and interstellar"), "freedom-and-interstellar");
});

Deno.test("held articles are imported unpublished, everything else published", () => {
  assertEquals(HOLD_SLUGS.length, 3);
  for (const slug of HOLD_SLUGS) assertEquals(toRow(item(slug), null).published, false);
  assertEquals(toRow(item("ordinary"), null).published, true);
});

Deno.test("redirectTable leaves `to` out for held articles, so they land on the news list", () => {
  const held = item(HOLD_SLUGS[0], { old_url: "https://globalbestrecords.org/tpost/h1-held" });
  assertEquals(redirectTable([held, item("a")]), [
    { from: "/tpost/h1-held" },
    { from: "/tpost/a", to: "a" },
  ]);
});


Deno.test("onlyNew leaves every existing slug untouched: the import is insert-only", () => {
  const items = [item("old"), item(HOLD_SLUGS[0]), item("fresh")];
  const { fresh, skipped } = onlyNew(items, new Set(["old", HOLD_SLUGS[0]]));
  assertEquals(fresh.map((i) => i.slug), ["fresh"]);
  assertEquals(skipped, 2);
  assertEquals(onlyNew(items, new Set()).fresh.length, 3);
});

Deno.test("a new held row is inserted unpublished", () => {
  const { fresh } = onlyNew([item(HOLD_SLUGS[1])], new Set());
  assertEquals(toRow(fresh[0], null).published, false);
});

Deno.test("upsertRows never overwrites: duplicates are ignored", async () => {
  let opts: Record<string, unknown> = {};
  const db = { from: () => ({ upsert: (_r: NewsRow[], o: Record<string, unknown>) => { opts = o; return Promise.resolve({ error: null }); } }) };
  await upsertRows(db, [toRow(item("a"), null)]);
  assertEquals(opts.ignoreDuplicates, true);
});

Deno.test("every HOLD_SLUG is present in the committed news.json", async () => {
  const items: NewsItem[] = JSON.parse(await Deno.readTextFile(new URL("../supabase/import/news.json", import.meta.url)));
  const slugs = new Set(items.map((i) => i.slug));
  for (const slug of HOLD_SLUGS) assert(slugs.has(slug), `${slug} is not in news.json`);
});
