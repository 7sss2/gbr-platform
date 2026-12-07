import { FunctionError } from '../functions';
import { errorCode, errorMessage, isStale } from '../errors';
import i18n from '../i18n';

beforeAll(() => i18n.changeLanguage('en'));

test('maps the error shapes the portal meets', () => {
  expect(errorCode(new FunctionError(409, 'TRANSITION_NOT_ALLOWED', 'x'))).toBe('TRANSITION_NOT_ALLOWED');
  expect(errorCode({ code: 'P0001', message: 'FORBIDDEN' })).toBe('FORBIDDEN');
  expect(errorCode({ code: '42501', message: 'new row violates row-level security policy' })).toBe('PG_42501');
  expect(errorCode({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe('INVALID_CREDENTIALS');
  expect(errorCode({ code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' })).toBe('MFA_CODE_INVALID');
  expect(errorCode(new TypeError('Failed to fetch'))).toBe('NETWORK');
  expect(errorCode(null)).toBe('UNKNOWN');
});

test('unknown codes fall back to the generic text with the code', () => {
  expect(errorMessage({ message: 'SOMETHING_NEW' })).toBe(i18n.t('errors.generic', { code: 'SOMETHING_NEW' }));
  expect(errorMessage({ message: 'FORBIDDEN' })).toBe(i18n.t('errors.FORBIDDEN'));
  expect(errorMessage({ code: '23505', message: 'dup' }, { PG_23505: 'errors.ALREADY_VOTED' })).toBe(i18n.t('errors.ALREADY_VOTED'));
});

test('invite and password auth errors get their own codes', () => {
  expect(errorCode({ code: 'otp_expired', message: 'Email link is invalid or has expired' })).toBe('INVITE_EXPIRED');
  expect(errorCode({ code: 'weak_password', message: 'Password should be at least 8 characters' })).toBe('WEAK_PASSWORD');
});

test('isStale recognises a record that moved on', () => {
  expect(isStale(new FunctionError(409, 'CONFLICT', ''))).toBe(true);
  expect(isStale({ code: 'P0001', message: 'TRANSITION_NOT_ALLOWED' })).toBe(true);
  expect(isStale({ code: '42501', message: 'rls' })).toBe(false);
  expect(isStale({ code: '42501', message: 'rls' }, ['PG_42501'])).toBe(true);
});
