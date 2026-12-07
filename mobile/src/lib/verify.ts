import { callFunction, FunctionError } from './functions';
import i18n, { currentLang, formatDate, type Lang } from './i18n';

export interface VerifyResult {
  record_id: string;
  title: Record<string, string>;
  /** null when the holder did not consent to showing the name in the public registry. */
  holder_name: string | null;
  country_code: string | null;
  category_slug: string | null;
  category_name: Record<string, string> | null;
  record_date: string | null;
  location: string | null;
  result: string | null;
  status: string;
  status_changed_at: string;
  cancelled_at: string | null;
  registered_at: string;
  certificate_number: string | null;
  /** The certificate number the query matched, and whether that certificate is revoked. */
  matched_certificate: string | null;
  matched_revoked: boolean;
}

export async function verifyRecords(q: string): Promise<VerifyResult[]> {
  try {
    const out = await callFunction<{ results: VerifyResult[] }>('verify', { method: 'GET', query: { q: q.trim() }, auth: false });
    return out.results;
  } catch (e) {
    if (e instanceof FunctionError && e.code === 'RECORD_NOT_FOUND') return [];
    throw e;
  }
}

export type VerifyState = 'valid' | 'revoked' | 'cancelled';

/** What a search hit means: a cancelled record, a revoked certificate number, or a valid record. */
export function verifyState(r: VerifyResult): VerifyState {
  if (r.status === 'cancelled' || r.cancelled_at) return 'cancelled';
  if (r.matched_revoked && r.matched_certificate) return 'revoked';
  return 'valid';
}

/** A warning when the query was an old (revoked) certificate number; null otherwise. */
export function revokedNotice(r: VerifyResult): string | null {
  if (!r.matched_revoked || !r.matched_certificate) return null;
  if (r.status === 'cancelled' || !r.certificate_number) return i18n.t('verify.revokedCancelled', { matched: r.matched_certificate });
  return i18n.t('verify.revoked', { matched: r.matched_certificate, current: r.certificate_number });
}

export function recordStatusLabel(status: string, changedAt: string | null, lang: Lang = currentLang()): string {
  const t = i18n.getFixedT(lang);
  if (status === 'updated') return t('record.statusUpdated', { date: formatDate(changedAt, true, lang) });
  if (status === 'cancelled') return t('verify.cancelled', { date: formatDate(changedAt, true, lang) });
  if (status === 'superseded') return t('record.statusSuperseded');
  return t('record.statusActive');
}
