import AsyncStorage from '@react-native-async-storage/async-storage';

const mockUpdate = jest.fn(() => ({ eq: jest.fn(async () => ({ error: null })) }));
jest.mock('../supabase', () => ({ supabase: { from: jest.fn(() => ({ update: mockUpdate })) } }));

import i18n, { formatDate, LANGUAGES, pickLanguage, restoreLanguage, setLanguage } from '../i18n';

test('pickLanguage takes the first supported base language', () => {
  expect(pickLanguage(['de-DE', 'ru-KZ', 'en-US'])).toBe('ru');
  expect(pickLanguage(['fr-FR'])).toBe('fr');
  expect(pickLanguage(['it-IT'])).toBe('en');
  expect(pickLanguage([])).toBe('en');
});

test('only languages with a translation are offered', () => {
  expect(LANGUAGES).toEqual(['en', 'ru', 'fr']);
});

test('a Kazakh phone gets Russian, not English: there is no Kazakh translation yet', () => {
  expect(pickLanguage(['kk-KZ'])).toBe('ru');
  expect(pickLanguage(['kk', 'en-US'])).toBe('ru');
  expect(pickLanguage(['tr-TR'])).toBe('en');
});

test('a saved kk or tr choice from an older version is restored as a supported language', async () => {
  await AsyncStorage.setItem('gbr.language', 'kk');
  await i18n.changeLanguage('en');
  await restoreLanguage();
  expect(i18n.language).toBe('ru');
  expect(i18n.t('tabs.home')).toBe('Главная');
  await AsyncStorage.setItem('gbr.language', 'tr');
  await restoreLanguage();
  expect(i18n.language).toBe('en');
});

test('setLanguage persists and updates the profile', async () => {
  await setLanguage('ru', { userId: 'u1' });
  expect(i18n.language).toBe('ru');
  expect(await AsyncStorage.getItem('gbr.language')).toBe('ru');
  expect(mockUpdate).toHaveBeenCalledWith({ locale: 'ru' });
  await i18n.changeLanguage('en');
  await restoreLanguage();
  expect(i18n.language).toBe('ru');
});

test('formatDate follows the language', async () => {
  await i18n.changeLanguage('en');
  expect(formatDate('2026-09-01')).toBe('September 1, 2026');
  await i18n.changeLanguage('ru');
  expect(formatDate('2026-09-01')).toMatch(/^1 сентября 2026/);
  await i18n.changeLanguage('fr');
  expect(formatDate('2026-09-01')).toBe('1 septembre 2026');
  expect(formatDate(null)).toBe('—');
});

test('a Russian long date ending a sentence is not followed by a second period', async () => {
  await i18n.changeLanguage('ru');
  const msg = i18n.t('verify.cancelled', { date: formatDate('2026-10-22') });
  expect(msg).toBe('Аннулирован 22 октября 2026 г.');
  expect(msg).not.toMatch(/\.\.$/);
});

test('no Russian string puts a period after {{date}}: long ru dates already end with "г."', () => {
  const flat = (o: object, p = ''): [string, string][] =>
    Object.entries(o).flatMap(([k, v]) => (typeof v === 'string' ? [[p + k, v] as [string, string]] : flat(v, `${p}${k}.`)));
  expect(flat(require('../../locales/ru.json')).filter(([, v]) => /\{\{date\}\}\./.test(v)).map(([k]) => k)).toEqual([]);
});
