import i18n from './i18n';
import { FunctionError } from './functions';

export function errorCode(e: unknown): string {
  if (e instanceof FunctionError) return e.code;
  if (e && typeof e === 'object') {
    const o = e as { code?: unknown; message?: unknown };
    if (typeof o.message === 'string' && /^[A-Z][A-Z0-9_]+$/.test(o.message)) return o.message;
    if (typeof o.code === 'string' && o.code) return `PG_${o.code}`;
  }
  return 'UNKNOWN';
}

/** Translated message for any server error; `overrides` maps a code to a more specific i18n key. */
export function errorMessage(e: unknown, overrides: Record<string, string> = {}): string {
  const code = errorCode(e);
  const key = overrides[code] ?? `errors.${code}`;
  return i18n.exists(key) ? i18n.t(key) : i18n.t('errors.generic', { code });
}
