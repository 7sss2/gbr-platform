jest.mock('../supabase', () => ({ supabase: {} }));
import i18n from '../i18n';
import { matchesQuery, pickableCountries } from '../records';

const korpe = {
  record_id: 'IRWR-00392',
  public_title: { en: 'Longest Simultaneously Unfolded Line of Traditional Kazakh Patchwork Korpe' },
  public_summary: { en: 'At the Altai Stadium in Ust-Kamenogorsk, 787 craftswomen of the "Alaman Kurak" project...' },
  holder_name: 'Nurgul Abaykhan ("Alaman Kurak" project)',
  country_code: 'KZ',
  category_name: { en: 'Culture, Art, Printing & Fashion', ru: 'Культура, искусство, печать и мода' },
  location: 'Kazakhstan',
} as never;
const countries = new Map([['KZ', { en: 'Kazakhstan', ru: 'Казахстан' }]]);

beforeEach(async () => { await i18n.changeLanguage('ru'); });

test('finds a record by its country in Russian, whatever the app language', async () => {
  expect(matchesQuery(korpe, 'казахстан', countries)).toBe(true);
  await i18n.changeLanguage('en');
  expect(matchesQuery(korpe, 'Казахстан', countries)).toBe(true);
});

test('finds a record by its category in Russian', () => {
  expect(matchesQuery(korpe, 'культура', countries)).toBe(true);
});

test('still finds by title, holder, record number and description', () => {
  expect(matchesQuery(korpe, 'korpe', countries)).toBe(true);
  expect(matchesQuery(korpe, 'abaykhan', countries)).toBe(true);
  expect(matchesQuery(korpe, 'irwr-00392', countries)).toBe(true);
  expect(matchesQuery(korpe, 'ust-kamenogorsk', countries)).toBe(true);
});

test('an empty query matches, an unrelated one does not', () => {
  expect(matchesQuery(korpe, '  ', countries)).toBe(true);
  expect(matchesQuery(korpe, 'марафон', countries)).toBe(false);
});

describe('pickableCountries', () => {
  const list = [
    { code: 'KZ', name: { en: 'Kazakhstan', ru: 'Казахстан', fr: 'Kazakhstan' } },
    { code: 'EG', name: { en: 'Egypt', ru: 'Египет', fr: 'Égypte' } },
    { code: 'AF', name: { en: 'Afghanistan', ru: 'Афганистан', fr: 'Afghanistan' } },
  ];

  test('finds a country by its name in any language, or by its exact code', () => {
    expect(pickableCountries(list, 'егип').map((c) => c.code)).toEqual(['EG']);
    expect(pickableCountries(list, ' égypte ').map((c) => c.code)).toEqual(['EG']);
    expect(pickableCountries(list, 'kz').map((c) => c.code)).toEqual(['KZ']);
  });

  test('an empty query lists everything, sorted by the name in the app language', () => {
    expect(pickableCountries(list, '').map((c) => c.code)).toEqual(['AF', 'EG', 'KZ']);
  });

  test('a query that matches nothing gives an empty list', () => {
    expect(pickableCountries(list, 'atlantis')).toEqual([]);
  });

  test('a country without names is still listed under its code', () => {
    expect(pickableCountries([{ code: 'ZZ', name: null }], '').map((c) => c.code)).toEqual(['ZZ']);
  });
});
