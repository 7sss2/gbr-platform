import en from '../../locales/en.json';
import ru from '../../locales/ru.json';
import i18n from '../i18n';

type Tree = { [k: string]: string | Tree };
const flatten = (o: Tree, p = ''): Record<string, string> =>
  Object.entries(o).reduce((acc, [k, v]) => {
    const key = p ? `${p}.${k}` : k;
    return typeof v === 'object' ? { ...acc, ...flatten(v, key) } : { ...acc, [key]: v };
  }, {} as Record<string, string>);
const placeholders = (s: string) => s.match(/\{\{\w+\}\}/g)?.sort() ?? [];

// i18next plural suffixes: EN uses _one/_other, RU _one/_few/_many(/_other)
const PLURAL = /_(zero|one|two|few|many|other)$/;
const base = (k: string) => k.replace(PLURAL, '');
const baseKeys = (o: Tree) => [...new Set(Object.keys(flatten(o)).map(base))].sort();
/** For each base key: the placeholders of all its forms (one form when it is not a plural). */
const placeholdersByBase = (o: Tree) => Object.entries(flatten(o)).reduce((acc, [k, v]) => {
  (acc[base(k)] ??= []).push(placeholders(v));
  return acc;
}, {} as Record<string, string[][]>);

test('en and ru have the same keys (plural forms aside)', () => {
  expect(baseKeys(ru as Tree)).toEqual(baseKeys(en as Tree));
});

test('placeholders match and no string is empty', () => {
  const e = placeholdersByBase(en as Tree);
  const r = placeholdersByBase(ru as Tree);
  for (const k of Object.keys(e)) {
    for (const forms of [...e[k], ...r[k]]) expect([k, forms]).toEqual([k, e[k][0]]);
  }
  for (const v of [...Object.values(flatten(en as Tree)), ...Object.values(flatten(ru as Tree))]) {
    expect(v.trim().length).toBeGreaterThan(0);
  }
});

test('plural keys carry every form the language needs', () => {
  const e = flatten(en as Tree);
  const r = flatten(ru as Tree);
  const plurals = [...new Set([...Object.keys(e), ...Object.keys(r)].filter((k) => PLURAL.test(k)).map(base))];
  for (const k of plurals) {
    expect([k, ['one', 'other'].every((f) => `${k}_${f}` in e)]).toEqual([k, true]);
    expect([k, ['one', 'few', 'many', 'other'].every((f) => `${k}_${f}` in r)]).toEqual([k, true]);
  }
});

test('count strings read naturally in both languages', () => {
  const en1 = i18n.getFixedT('en');
  const ru1 = i18n.getFixedT('ru');
  // the wording (not only the number) differs between a singular and a plural count
  const words = (t: typeof en1, key: string, n: number) => t(key, { count: n }).replace(String(n), '#');
  for (const key of ['admin.category.offBody', 'admin.rules.publishBody', 'admin.rules.publishedNote', 'admin.staff.expertOpenCases']) {
    expect([key, words(en1, key, 1)]).not.toEqual([key, words(en1, key, 2)]);
    expect([key, words(ru1, key, 1)]).not.toEqual([key, words(ru1, key, 5)]);
  }
  expect(en1('admin.rules.publishedNote', { count: 1 })).toBe('Published. 1 draft must accept the rules again.');
  expect(en1('admin.staff.expertOpenCases', { count: 1 })).toMatch(/^1 open case is assigned/);
  expect(ru1('admin.staff.expertOpenCases', { count: 21 })).toMatch(/21 открытое дело/);
});

test('every backend error the portal raises has a text', () => {
  const e = flatten(en as Tree);
  for (const code of ['FORBIDDEN', 'TRANSITION_NOT_ALLOWED', 'NOT_AN_EXPERT', 'MFA_CODE_INVALID', 'MFA_CODE_EXPIRED',
    'REASON_REQUIRED', 'MESSAGE_REQUIRED', 'ASSESSMENT_REQUIRED', 'COMMENT_REQUIRED', 'PG_42501', 'NETWORK', 'UNKNOWN']) {
    expect(e[`errors.${code}`]).toBeTruthy();
  }
});
