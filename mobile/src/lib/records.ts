import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from './errors';
import i18n, { currentLang, formatDate, type Lang } from './i18n';
import { supabase } from './supabase';
import { OPERATOR } from '../../../shared/consent';
import type { Database } from '../../../shared/database.types';
import { mailtoHref } from '../../../shared/requests';

export type PublicRecord = Database['public']['Views']['public_records']['Row'];

export function loc(v: unknown, fallback = '', lang: Lang = currentLang()): string {
  if (!v || typeof v !== 'object') return fallback;
  const o = v as Record<string, unknown>;
  const pick = (k: string) => (typeof o[k] === 'string' && o[k] ? (o[k] as string) : undefined);
  return (
    pick(lang) ??
    pick('en') ??
    pick('ru') ??
    (Object.values(o).find((x) => typeof x === 'string' && x) as string | undefined) ??
    fallback
  );
}

export const recordTitle = (r: PublicRecord, lang: Lang = currentLang()) => loc(r.public_title, r.record_id ?? '', lang);

export interface RegistryCategory { slug: string; label: string }

/** The registry filter: every category that has records, once, in GBR's site order (category_sort), unordered ones last. */
export function registryCategories(records: readonly PublicRecord[], lang: Lang = currentLang()): RegistryCategory[] {
  const bySlug = new Map<string, { label: string; sort: number }>();
  for (const r of records) {
    if (!r.category_slug || bySlug.has(r.category_slug)) continue;
    bySlug.set(r.category_slug, { label: loc(r.category_name, r.category_slug, lang), sort: r.category_sort ?? Number.MAX_SAFE_INTEGER });
  }
  return [...bySlug.entries()]
    .sort(([, a], [, b]) => a.sort - b.sort || a.label.localeCompare(b.label))
    .map(([slug, { label }]) => ({ slug, label }));
}

/** Country names by code, in every language the `countries` table has. */
export type CountryNames = ReadonlyMap<string, unknown>;

const allTexts = (v: unknown): string[] =>
  v && typeof v === 'object' ? Object.values(v as Record<string, unknown>).filter((x): x is string => typeof x === 'string') : [];

/**
 * Registry search. Titles and descriptions exist in English only, so the country and category are matched in every
 * language too: a country or category typed in Russian still finds its records.
 */
export function matchesQuery(r: PublicRecord, query: string, countries: CountryNames): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const fields = [
    ...allTexts(r.public_title),
    ...allTexts(r.public_summary),
    ...allTexts(r.category_name),
    ...allTexts(r.country_code ? countries.get(r.country_code) : null),
    r.holder_name,
    r.record_id,
    r.location,
  ];
  return fields.some((f) => !!f && f.toLowerCase().includes(needle));
}

export async function fetchCountries(): Promise<Map<string, unknown>> {
  const { data, error } = await supabase.from('countries').select('code, name');
  if (error) throw error;
  return new Map((data ?? []).map((c) => [c.code, c.name]));
}

/** The registry a record was imported from (supabase/import/irwr_records.sql keeps the IRWR number), null for GBR's own. */
export function importedFrom(recordId: string): 'IRWR' | null {
  return recordId.startsWith('IRWR-') ? 'IRWR' : null;
}

/** A mail to the operator about one record: a correction or removal of the holder's data (Law 94-V, art. 24). */
export function reportDataHref(recordId: string): string {
  const subject = `GBR: ${recordId}: ${i18n.t('record.reportSubject')}`;
  return `${mailtoHref(OPERATOR.contactEmail)}?subject=${encodeURIComponent(subject)}`;
}

export { formatDate };

/** "2 806 times" -> { value: "2 806", unit: "times" } */
export function splitResult(result: string | null | undefined): { value: string; unit: string } {
  const r = (result ?? '').trim();
  const m = /^(\d[\d\s .,]*\d|\d)\s*(.*)$/.exec(r);
  return m ? { value: m[1], unit: m[2] } : { value: r, unit: '' };
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fn());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    run();
  }, [run]);
  return { data, error, loading, reload: run };
}

const PAGE_SIZE = 1000;

/**
 * Every row of a query. The server cuts a response at its row cap without any error, so one request would silently
 * lose records past it. Only an empty page ends the loop: a short one may just mean the cap is lower than PAGE_SIZE.
 */
async function fetchAllRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const fetchFrom = async (from: number, rows: T[]): Promise<T[]> => {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    if (!data?.length) return rows;
    return fetchFrom(from + data.length, [...rows, ...data]);
  };
  return fetchFrom(0, []);
}

export async function fetchRecords(limit?: number): Promise<PublicRecord[]> {
  // Imported records share one registered_at: the record number keeps their order stable, which paging relies on too.
  const query = () =>
    supabase
      .from('public_records')
      .select('*')
      .order('registered_at', { ascending: false })
      .order('record_id', { ascending: false });
  if (!limit) return fetchAllRows<PublicRecord>((from, to) => query().range(from, to));
  const { data, error } = await query().limit(limit);
  if (error) throw error;
  return data ?? [];
}

/** "Name · KZ": the parts a record has, without a dangling separator for those it lacks. */
export const metaLine = (...parts: (string | null | undefined)[]): string => parts.filter(Boolean).join(' · ');

/** Public URL of a record's photo in the public `record-photos` bucket, null when it has none. */
export function recordPhotoUrl(r: Pick<PublicRecord, 'photo_path'>): string | null {
  if (!r.photo_path) return null;
  return supabase.storage.from('record-photos').getPublicUrl(r.photo_path).data.publicUrl;
}

export type RegistryStats = { records: number; countries: number; categories: number };

/** Registry totals for the home screen: two light columns, not whole records. */
export async function fetchRegistryStats(): Promise<RegistryStats> {
  const [rows, region] = await Promise.all([
    fetchAllRows<{ category_slug: string | null }>((from, to) =>
      supabase.from('public_records').select('category_slug').order('record_id').range(from, to)),
    // The countries GBR covers (Asia and Africa), not just those with a record so far.
    supabase.from('countries').select('code', { count: 'exact', head: true }).not('region', 'is', null),
  ]);
  if (region.error) throw region.error;
  return { records: rows.length, countries: region.count ?? 0, categories: new Set(rows.map((r) => r.category_slug).filter(Boolean)).size };
}

export async function fetchRecord(recordId: string): Promise<PublicRecord | null> {
  const { data, error } = await supabase.from('public_records').select('*').eq('record_id', recordId).maybeSingle();
  if (error) throw error;
  return data;
}

export type CountryOption = { code: string; name: unknown };

/** Countries for a picker: the query matches a name in any language, the list is sorted in the app language. */
export function pickableCountries(all: readonly CountryOption[], query: string, lang: Lang = currentLang()): CountryOption[] {
  const q = query.trim().toLowerCase();
  return all
    .filter((c) => !q || c.code.toLowerCase() === q || allTexts(c.name).some((n) => n.toLowerCase().includes(q)))
    .map((c) => ({ c, label: loc(c.name, c.code, lang) }))
    .sort((a, b) => a.label.localeCompare(b.label, lang))
    .map(({ c }) => c);
}

/** A country's names in every language, null when the record has no country or the table lacks it. */
export async function fetchCountry(code: string | null): Promise<unknown> {
  if (!code) return null;
  const { data } = await supabase.from('countries').select('name').eq('code', code).maybeSingle();
  return data?.name ?? null;
}

/** The record's place; when IRWR put only the country there (in English), the country name in the app language. */
export function recordPlace(location: string | null, countryNames: unknown, lang: Lang = currentLang()): string | null {
  if (!location) return null;
  const isCountry = allTexts(countryNames).some((n) => n.toLowerCase() === location.trim().toLowerCase());
  return isCountry ? loc(countryNames, location, lang) : location;
}
