import i18n, { formatDate, loc, setLanguage } from '../i18n';

afterEach(() => setLanguage('en'));

test('loc picks the UI language, then English, then any value', () => {
  setLanguage('ru');
  expect(loc({ en: 'Sport', ru: 'Спорт' })).toBe('Спорт');
  expect(loc({ en: 'Sport' })).toBe('Sport');
  expect(loc({ kk: 'Спорт' })).toBe('Спорт');
  expect(loc(null, 'x')).toBe('x');
  expect(loc('plain')).toBe('plain');
});

test('formatDate follows the language and handles empty values', () => {
  setLanguage('en');
  expect(formatDate('2026-10-08T10:00:00Z', false)).toContain('2026');
  expect(formatDate(null)).toBe('—');
  expect(i18n.language).toBe('en');
});
