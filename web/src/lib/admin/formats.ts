export type FormatKey = 'record_id_format' | 'certificate_number_format';

const SEQ = /\{SEQ([1-9]\d*)\}/;

/** Same checks as settings_update / allocate_record_id in SQL. */
export function formatProblem(key: FormatKey, fmt: string): 'missing_year' | 'missing_country' | 'missing_seq' | null {
  if (!fmt.includes('{YYYY}')) return 'missing_year';
  if (key === 'record_id_format' && !fmt.includes('{CC}')) return 'missing_country';
  if (!SEQ.test(fmt)) return 'missing_seq';
  return null;
}

/** Mirrors public.format_identifier. */
export function previewFormat(fmt: string, p: { year: number; cc: string; seq: number }): string {
  const digits = Number(fmt.match(SEQ)?.[1] ?? 6);
  const seq = String(p.seq).padStart(digits, '0');
  return fmt.replaceAll('{YYYY}', String(p.year)).replaceAll('{CC}', p.cc).replace(/\{SEQ\d+\}/g, seq);
}
