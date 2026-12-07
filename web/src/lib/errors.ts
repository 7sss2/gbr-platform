import { FunctionError } from './functions';
import i18n from './i18n';

// Auth errors carry lower-case codes; the ones a user can act on get their own texts.
const AUTH_CODES: Record<string, string> = {
  invalid_credentials: 'INVALID_CREDENTIALS',
  email_not_confirmed: 'EMAIL_NOT_CONFIRMED',
  mfa_verification_failed: 'MFA_CODE_INVALID',
  mfa_verification_rejected: 'MFA_CODE_INVALID',
  mfa_challenge_expired: 'MFA_CODE_EXPIRED',
  over_request_rate_limit: 'RATE_LIMITED',
  session_not_found: 'UNAUTHENTICATED',
  refresh_token_not_found: 'UNAUTHENTICATED',
  // the account behind a stored session was deleted, or its token no longer verifies
  user_not_found: 'UNAUTHENTICATED',
  bad_jwt: 'UNAUTHENTICATED',
  // invitation links (staff-invite) are single-use and live 24 hours
  otp_expired: 'INVITE_EXPIRED',
  weak_password: 'WEAK_PASSWORD',
};

export function errorCode(e: unknown): string {
  if (e instanceof FunctionError) return e.code;
  if (e && typeof e === 'object') {
    const o = e as { code?: unknown; message?: unknown };
    if (typeof o.code === 'string' && AUTH_CODES[o.code]) return AUTH_CODES[o.code];
    if (typeof o.message === 'string' && /^[A-Z][A-Z0-9_]+$/.test(o.message)) return o.message;
    if (typeof o.code === 'string' && o.code) return `PG_${o.code}`;
  }
  if (e instanceof TypeError) return 'NETWORK';
  return 'UNKNOWN';
}

/** Translated message for any server error; `overrides` maps a code to a more specific i18n key. */
export function errorMessage(e: unknown, overrides: Record<string, string> = {}): string {
  const code = errorCode(e);
  const key = overrides[code] ?? `errors.${code}`;
  return i18n.exists(key) ? i18n.t(key) : i18n.t('errors.generic', { code });
}

const STALE = ['TRANSITION_NOT_ALLOWED', 'APPLICATION_NOT_FOUND', 'CONFLICT'];

/** The record moved on (someone else acted first): reload instead of showing an error. */
export function isStale(e: unknown, extra: string[] = []): boolean {
  const code = errorCode(e);
  return STALE.includes(code) || extra.includes(code);
}
