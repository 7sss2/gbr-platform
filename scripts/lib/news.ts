/** Pure helpers of the news import (scripts/news-import.ts): HTML to Markdown, slugs, rows, redirects. */
// turndown ships no types; this is the part used here.
import TurndownServiceUntyped from "npm:turndown@7.2.4";

interface Turndown {
  addRule(key: string, rule: { filter: string; replacement: (content: string, node: { getAttribute(name: string): string | null }) => string }): void;
  turndown(html: string): string;
}
const TurndownService = TurndownServiceUntyped as unknown as new (options: Record<string, string>) => Turndown;

export interface NewsItem {
  slug: string;
  title: string;
  /** ISO date (YYYY-MM-DD) as printed on the old site. */
  date: string;
  /** Markdown. */
  body: string;
  cover_url: string | null;
  old_url: string;
  lang: string;
}

export interface NewsRow {
  slug: string;
  title: Record<string, string>;
  body: Record<string, string>;
  cover_path?: string | null;
  published_at: string;
  published: boolean;
}

const PARAGRAPH = "\uE000"; // private-use character: survives the HTML parser, never appears in the text
const SAFE_HREF = /^(https?:|mailto:|tel:)/i;

const turndown = new TurndownService({ headingStyle: "atx", bulletListMarker: "-", emDelimiter: "*", codeBlockStyle: "fenced" });
turndown.addRule("safeLink", {
  filter: "a",
  replacement: (content, node) => {
    const href = (node.getAttribute("href") ?? "").trim().replace(/^denied:/i, "");
    if (!SAFE_HREF.test(href) || !content.trim()) return content;
    const target = href.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
    return `[${content}](${target})`;
  },
});

/** Tilda post HTML to Markdown. Two or more `<br>` in a row end a paragraph, a single one is a line break. */
export function htmlToMarkdown(html: string): string {
  if (!html.trim()) return "";
  const marked = html.replace(/(?:<br\s*\/?>\s*){2,}/gi, PARAGRAPH);
  const md = turndown.turndown(marked).replace(/ /g, " ");
  return md
    .split(new RegExp(`\\n{2,}|${PARAGRAPH}`))
    .map((p) => p.trim())
    .filter(Boolean)
    .join("\n\n");
}

export interface SourcePost {
  uid: string;
  title: string;
  /** Tilda's `published` timestamp, "2026-10-31 12:00:00": the order of the slugs follows it. */
  published: string;
  url: string;
}

const MAX_SLUG = 80;

const BANNED_WORD = "judges?|adjudicators?|interstate|free|paid|prices?|IRWR";
const BANNED_TOKEN = new RegExp(`^(${BANNED_WORD})$`, "i");

/** Address part of a title. Words the site wording rules ban are left out of addresses; the title itself is kept. */
export function slugify(title: string): string {
  const tokens = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const slug = tokens.filter((t) => !BANNED_TOKEN.test(t)).join("-");
  return slug.slice(0, MAX_SLUG).replace(/-+$/, "");
}

/** The post id inside an old address: /tpost/<uid>-<title>. */
export function postUid(url: string): string {
  return /\/tpost\/([a-z0-9]+)(?:-|$)/i.exec(url)?.[1] ?? "";
}

/**
 * uid -> slug. Slugs of `existing` are kept; the rest follow the title, the oldest post gets the plain slug
 * and the later ones with the same title get -2, -3. Independent of the input order.
 */
export function assignSlugs(posts: SourcePost[], existing: ReadonlyMap<string, string> = new Map()): Map<string, string> {
  const result = new Map<string, string>();
  const taken = new Set<string>();
  for (const post of posts) {
    const kept = existing.get(post.uid);
    if (kept) {
      result.set(post.uid, kept);
      taken.add(kept);
    }
  }
  const fresh = posts
    .filter((p) => !result.has(p.uid))
    .sort((a, b) => a.published.localeCompare(b.published) || a.uid.localeCompare(b.uid));
  for (const post of fresh) {
    const base = slugify(post.title) || post.uid.toLowerCase();
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    result.set(post.uid, slug);
  }
  return result;
}

export function oldPath(url: string): string {
  return new URL(url).pathname;
}

/** `{from, to}` for src/data/news-redirects.json in the site; `to` is the slug. */
export function redirectTable(items: Pick<NewsItem, "slug" | "old_url">[]): { from: string; to?: string }[] {
  return items.map((i) => HOLD_SLUGS.includes(i.slug) ? { from: oldPath(i.old_url) } : { from: oldPath(i.old_url), to: i.slug });
}

/**
 * Articles that present IRWR as an independent or external partner. They are imported unpublished
 * (text unedited) until the owner decides in the panel whether to edit, publish or keep them hidden.
 */
export const HOLD_SLUGS: readonly string[] = [
  "gbr-launches-a-digital-archive-of-world-records",
  "gbr-international-cooperation",
  "gbr-international-panel-discussion",
];

/** The import is insert-only: a slug already in the database is never touched, so edits made in the panel survive. */
export function onlyNew(items: NewsItem[], existingSlugs: ReadonlySet<string>): { fresh: NewsItem[]; skipped: number } {
  const fresh = items.filter((i) => !existingSlugs.has(i.slug));
  return { fresh, skipped: items.length - fresh.length };
}

export function toRow(item: NewsItem, coverPath: string | null): NewsRow {
  return {
    slug: item.slug,
    title: { [item.lang]: item.title },
    body: item.body ? { [item.lang]: item.body } : {},
    cover_path: coverPath,
    published_at: item.date,
    published: !HOLD_SLUGS.includes(item.slug),
  };
}

interface UpsertClient {
  from(table: string): {
    upsert(rows: NewsRow[], opts: { onConflict: string; ignoreDuplicates: boolean }): PromiseLike<{ error: { message: string } | null }>;
  };
}

/** Inserts in batches; a row whose slug exists is skipped, never overwritten. */
export async function upsertRows(db: UpsertClient, rows: NewsRow[], batch = 50): Promise<void> {
  for (let i = 0; i < rows.length; i += batch) {
    const { error } = await db.from("news").upsert(rows.slice(i, i + batch), { onConflict: "slug", ignoreDuplicates: true });
    if (error) throw new Error(`news upsert failed: ${error.message}`);
  }
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function assertTargetAllowed(url: string, allowRemote: boolean): void {
  const host = new URL(url).hostname;
  if (allowRemote || LOCAL_HOSTS.has(host) || host.endsWith(".localhost")) return;
  throw new Error(`Refusing to write to ${host}: it is not a local address. Pass --allow-remote to import into a hosted project.`);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

const BANNED = new RegExp(`\\b(${BANNED_WORD})\\b`, "gi");
const EXCERPT_RADIUS = 50;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

export interface BannedHit {
  word: string;
  excerpt: string;
}

/** Banned words of the new wording rules (whole words, any case, plural for judge/adjudicator/price) with the text around them. */
export function scanBanned(text: string): BannedHit[] {
  return [...text.matchAll(BANNED)].map((m) => {
    const at = m.index ?? 0;
    const excerpt = text
      .slice(Math.max(0, at - EXCERPT_RADIUS), at + m[0].length + EXCERPT_RADIUS)
      .replace(LONE_SURROGATE, "") // the window can cut an emoji in half
      .replace(/\s+/g, " ")
      .trim();
    return { word: m[0], excerpt };
  });
}
