import { supabase } from '../supabase';
import { nullable } from './nullable';
import { cleanText, toText, type I18nText } from './text';

export interface RuleVersion { id: string; version: string; body: I18nText; publishedAt: string | null }

const toVersion = (r: { id: string; version: string; body: unknown; published_at: string | null }): RuleVersion =>
  ({ id: r.id, version: r.version, body: toText(r.body), publishedAt: r.published_at });

export function sortVersions(list: RuleVersion[]): RuleVersion[] {
  return [...list].sort((a, b) => {
    if (!a.publishedAt || !b.publishedAt) return a.publishedAt ? 1 : b.publishedAt ? -1 : b.version.localeCompare(a.version);
    return b.publishedAt.localeCompare(a.publishedAt);
  });
}

export function currentVersionId(list: RuleVersion[], now = new Date()): string | null {
  const published = list.filter((v) => v.publishedAt && new Date(v.publishedAt) <= now);
  return sortVersions(published)[0]?.id ?? null;
}

export async function loadRuleVersions(): Promise<RuleVersion[]> {
  const { data, error } = await supabase.from('rule_versions').select('id, version, body, published_at');
  if (error) throw error;
  return sortVersions((data ?? []).map(toVersion));
}

export async function loadRuleVersion(id: string): Promise<RuleVersion> {
  const { data, error } = await supabase.from('rule_versions').select('id, version, body, published_at').eq('id', id).single();
  if (error) throw error;
  return toVersion(data);
}

export async function saveRuleVersion(id: string | null, version: string, body: I18nText): Promise<RuleVersion> {
  const { data, error } = await supabase.rpc('rule_version_save', { p_id: nullable(id), p_version: version.trim(), p_body: cleanText(body) });
  if (error) throw error;
  return toVersion(data as { id: string; version: string; body: unknown; published_at: string | null });
}

export async function ruleDraftsAffected(): Promise<number> {
  const { data, error } = await supabase.rpc('rule_drafts_affected');
  if (error) throw error;
  return data ?? 0;
}

export async function publishRuleVersion(id: string): Promise<number> {
  const { data, error } = await supabase.rpc('rule_version_publish', { p_id: id });
  if (error) throw error;
  return data ?? 0;
}
