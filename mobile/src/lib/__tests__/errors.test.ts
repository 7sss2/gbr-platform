jest.mock('../supabase', () => ({ supabase: {} }));
import i18n from '../i18n';
import { errorCode, errorMessage } from '../errors';
import { FunctionError } from '../functions';

beforeAll(() => i18n.changeLanguage('en'));

test('function errors map by code', () => {
  const e = new FunctionError(409, 'FORBIDDEN', 'raw server text');
  expect(errorCode(e)).toBe('FORBIDDEN');
  expect(errorMessage(e)).toBe(i18n.t('errors.FORBIDDEN'));
  expect(errorMessage(e)).not.toContain('raw server text');
});

test('postgres raise messages and codes', () => {
  expect(errorCode({ message: 'IMMUTABLE_ROW', code: 'P0001' })).toBe('IMMUTABLE_ROW');
  expect(errorCode({ message: 'insert or update violates foreign key', code: '23503' })).toBe('PG_23503');
});

test('overrides and the generic fallback', () => {
  expect(errorMessage({ code: '23503', message: 'fk' }, { PG_23503: 'errors.RATE_LIMITED' }))
    .toBe(i18n.t('errors.RATE_LIMITED'));
  expect(errorMessage(new FunctionError(500, 'SOMETHING_NEW', 'x'))).toBe(i18n.t('errors.generic', { code: 'SOMETHING_NEW' }));
});
