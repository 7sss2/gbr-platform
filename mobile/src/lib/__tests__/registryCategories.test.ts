jest.mock('../supabase', () => ({ supabase: {} }));
import i18n from '../i18n';
import { registryCategories } from '../records';

const rec = (slug: string | null, en: string, sort: number | null) =>
  ({ category_slug: slug, category_name: slug ? { en, ru: `ru ${en}` } : null, category_sort: sort }) as never;

beforeEach(async () => { await i18n.changeLanguage('en'); });

test('lists each category that has records once, in the site order', () => {
  const cats = registryCategories([
    rec('irwr-cooking', 'Cooking', 6),
    rec('irwr-sport', 'Sports & Parasports', 1),
    rec('irwr-cooking', 'Cooking', 6),
    rec('irwr-extreme', 'Power & Extreme', 10),
  ]);
  expect(cats).toEqual([
    { slug: 'irwr-sport', label: 'Sports & Parasports' },
    { slug: 'irwr-cooking', label: 'Cooking' },
    { slug: 'irwr-extreme', label: 'Power & Extreme' },
  ]);
});

test('empty categories never appear, records without a category are skipped', () => {
  expect(registryCategories([rec(null, '', null)])).toEqual([]);
});

test('a category without an order goes last, by name', () => {
  const cats = registryCategories([rec('b-new', 'Zeta', null), rec('a-new', 'Alpha', null), rec('irwr-sport', 'Sports & Parasports', 1)]);
  expect(cats.map((c) => c.slug)).toEqual(['irwr-sport', 'a-new', 'b-new']);
});

test('labels follow the app language', async () => {
  await i18n.changeLanguage('ru');
  expect(registryCategories([rec('irwr-cooking', 'Cooking', 6)])[0].label).toBe('ru Cooking');
});
