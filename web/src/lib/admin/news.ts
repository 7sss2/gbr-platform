import type { Database } from '@shared/database.types';
import { supabase } from '../supabase';
import { uploadImage } from './images';
import { triggerSiteRebuild } from './siteRebuild';

type NewsRow = Database['public']['Tables']['news']['Row'];

/** The languages of a story; only English is required. */
export const NEWS_LANGS = ['en', 'ru', 'fr'] as const;
export type NewsLang = (typeof NEWS_LANGS)[number];
export type NewsText = Partial<Record<NewsLang, string>>;

export interface NewsItem {
  id: string; slug: string; title: NewsText; body: NewsText; coverPath: string | null; publishedAt: string; published: boolean;
  /** Exactly as returned by PostgREST; sent back unchanged as the concurrency token. */
  updatedAt: string;
}
export interface NewsInput {
  id: string | null; slug: string; title: NewsText; body: NewsText; coverPath: string | null; publishedAt: string; published: boolean;
  expected: string | null;
}

const SLUG_MAX = 120;

/** 'The World’s Largest Cradle' -> 'the-worlds-largest-cradle'. A title with no Latin letters or digits gives 'news'. */
export function slugify(title: string): string {
  const slug = title
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/['’‘`]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX).replace(/-+$/, '');
  return slug || 'news';
}

function readText(v: unknown): NewsText {
  const out: NewsText = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const lang of NEWS_LANGS) {
    const s = (v as Record<string, unknown>)[lang];
    if (typeof s === 'string') out[lang] = s;
  }
  return out;
}

/** Trims and drops empty languages. */
export function cleanNewsText(t: NewsText): NewsText {
  const out: NewsText = {};
  for (const lang of NEWS_LANGS) {
    const s = t[lang]?.trim();
    if (s) out[lang] = s;
  }
  return out;
}

export function toNewsItem(r: NewsRow): NewsItem {
  return {
    id: r.id, slug: r.slug, title: readText(r.title), body: readText(r.body), coverPath: r.cover_path,
    publishedAt: r.published_at, published: r.published, updatedAt: r.updated_at,
  };
}

export async function listNews(): Promise<NewsItem[]> {
  const { data, error } = await supabase.from('news').select('*').order('published_at', { ascending: false }).order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map(toNewsItem);
}

export async function loadNews(id: string): Promise<NewsItem> {
  const { data, error } = await supabase.from('news').select('*').eq('id', id).single();
  if (error) throw error;
  return toNewsItem(data);
}

const UNIQUE_VIOLATION = '23505';

/** Creates or updates a story. An update only goes through while the story is still the one that was loaded. */
export async function saveNews(input: NewsInput): Promise<NewsItem> {
  const title = cleanNewsText(input.title);
  if (!title.en) throw new Error('TITLE_REQUIRED');
  const row = {
    title, body: cleanNewsText(input.body), cover_path: input.coverPath, published_at: input.publishedAt, published: input.published,
  };
  if (input.id) {
    const { data, error } = await supabase.from('news').update(row).eq('id', input.id).eq('updated_at', input.expected ?? '').select().maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('CONFLICT');
    await triggerSiteRebuild();
    return toNewsItem(data);
  }
  const insert = (slug: string) => supabase.from('news').insert({ ...row, slug }).select().single();
  let res = await insert(input.slug);
  // the same title twice: the second slug gets a short suffix
  if (res.error?.code === UNIQUE_VIOLATION) res = await insert(`${input.slug.slice(0, SLUG_MAX - 5)}-${crypto.randomUUID().slice(0, 4)}`);
  if (res.error) throw res.error;
  await triggerSiteRebuild();
  return toNewsItem(res.data);
}

export const uploadNewsCover = (file: File): Promise<string> => uploadImage('news-images', file);
