import type { I18nText } from './text';

export const EVIDENCE_TYPES = ['video', 'photo', 'document', 'protocol', 'other'] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

/** One row of the evidence matrix being edited; `key` is a client-side id for React. */
export interface RequirementDraft {
  key: string;
  evidence_type: EvidenceType | null;
  min_count: number;
  required: boolean;
  description: I18nText;
}

export type RowProblem = 'type' | 'duplicate' | 'count';

export function matrixProblems(rows: RequirementDraft[]): Map<string, RowProblem> {
  const out = new Map<string, RowProblem>();
  const seen = new Set<EvidenceType>();
  for (const r of rows) {
    if (!r.evidence_type) out.set(r.key, 'type');
    else if (seen.has(r.evidence_type)) out.set(r.key, 'duplicate');
    else if (!Number.isInteger(r.min_count) || r.min_count < 0) out.set(r.key, 'count');
    if (r.evidence_type) seen.add(r.evidence_type);
  }
  return out;
}

/** Types the row with `key` may choose: its own plus those no other row uses. */
export function freeTypes(rows: RequirementDraft[], key: string): EvidenceType[] {
  const taken = new Set(rows.filter((r) => r.key !== key).map((r) => r.evidence_type));
  return EVIDENCE_TYPES.filter((t) => !taken.has(t));
}
