import type { Database } from '@shared/database.types';
import { supabase } from '../supabase';
import type { EvidenceType, RequirementDraft } from './matrix';
import { nullable } from './nullable';
import { triggerSiteRebuild } from './siteRebuild';
import { cleanText, toText, type I18nText } from './text';

type CategoryRow = Database['public']['Tables']['record_categories']['Row'];
type CategoryRowWithCount = CategoryRow & { category_requirements?: { count: number }[] };

export interface Category {
  id: string; slug: string; name: I18nText; description: I18nText;
  feeIndividual: number; feeOrganization: number; currency: string; minWitnesses: number; active: boolean;
  /** Exactly as returned by PostgREST; sent back unchanged as the concurrency token. */
  updatedAt: string;
  requirementCount: number;
}
export interface Requirement { evidence_type: EvidenceType; min_count: number; required: boolean; description: I18nText }
export interface CategoryInput {
  slug?: string; name: I18nText; description: I18nText;
  feeIndividual: number; feeOrganization: number; currency: string; minWitnesses: number; active: boolean;
}

export function toCategory(r: CategoryRowWithCount): Category {
  return {
    id: r.id, slug: r.slug, name: toText(r.name), description: toText(r.description),
    feeIndividual: r.fee_individual, feeOrganization: r.fee_organization, currency: r.currency,
    minWitnesses: r.min_witnesses, active: r.active, updatedAt: r.updated_at,
    requirementCount: r.category_requirements?.[0]?.count ?? 0,
  };
}

export async function loadCategories(): Promise<Category[]> {
  const { data, error } = await supabase.from('record_categories').select('*, category_requirements(count)');
  if (error) throw error;
  return (data ?? []).map((r) => toCategory(r as CategoryRowWithCount));
}

export async function loadCategory(id: string): Promise<{ category: Category; requirements: Requirement[] }> {
  const [cat, reqs] = await Promise.all([
    supabase.from('record_categories').select('*').eq('id', id).single(),
    supabase.from('category_requirements').select('evidence_type, min_count, required, description').eq('category_id', id),
  ]);
  if (cat.error) throw cat.error;
  if (reqs.error) throw reqs.error;
  const order = ['video', 'photo', 'document', 'protocol', 'other'];
  const requirements = (reqs.data ?? [])
    .map((r) => ({ evidence_type: r.evidence_type, min_count: r.min_count, required: r.required, description: toText(r.description) }))
    .sort((a, b) => order.indexOf(a.evidence_type) - order.indexOf(b.evidence_type));
  return { category: toCategory({ ...cat.data, category_requirements: [{ count: requirements.length }] }), requirements };
}

export async function saveCategory(id: string | null, input: CategoryInput, expected: string | null): Promise<Category> {
  const { data, error } = await supabase.rpc('category_save', {
    p_id: nullable(id),
    p_row: {
      ...(id ? {} : { slug: input.slug }),
      name: cleanText(input.name),
      description: cleanText(input.description),
      fee_individual: input.feeIndividual,
      fee_organization: input.feeOrganization,
      currency: input.currency,
      min_witnesses: input.minWitnesses,
      active: input.active,
    },
    p_expected: nullable(expected),
  });
  if (error) throw error;
  await triggerSiteRebuild();
  return toCategory(data as CategoryRow);
}

export async function replaceRequirements(categoryId: string, rows: RequirementDraft[], expected: string): Promise<string> {
  const { data, error } = await supabase.rpc('category_requirements_replace', {
    p_category: categoryId,
    p_rows: rows.map((r) => ({
      evidence_type: r.evidence_type, min_count: r.min_count, required: r.required, description: cleanText(r.description),
    })),
    p_expected: expected,
  });
  if (error) throw error;
  return data as string;
}

export async function categoryDraftsCount(id: string): Promise<number> {
  const { data, error } = await supabase.rpc('category_drafts_count', { p_category: id });
  if (error) throw error;
  return data ?? 0;
}
