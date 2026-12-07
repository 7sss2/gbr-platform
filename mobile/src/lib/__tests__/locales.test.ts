import en from '../../locales/en.json';
import fr from '../../locales/fr.json';
import ru from '../../locales/ru.json';

type Tree = { [k: string]: string | string[] | Tree };
const flatten = (o: Tree, p = ''): Record<string, string | string[]> =>
  Object.entries(o).reduce((acc, [k, v]) => {
    const key = p ? `${p}.${k}` : k;
    return typeof v === 'object' && !Array.isArray(v) ? { ...acc, ...flatten(v, key) } : { ...acc, [key]: v };
  }, {} as Record<string, string | string[]>);

const placeholders = (s: string | string[]) => (Array.isArray(s) ? s.join(' ') : s).match(/\{\{\w+\}\}/g)?.sort() ?? [];

test('en, ru and fr have the same keys', () => {
  expect(Object.keys(flatten(ru as Tree)).sort()).toEqual(Object.keys(flatten(en as Tree)).sort());
  expect(Object.keys(flatten(fr as Tree)).sort()).toEqual(Object.keys(flatten(en as Tree)).sort());
});

test('placeholders match between languages', () => {
  const e = flatten(en as Tree);
  for (const other of [ru, fr]) {
    const o = flatten(other as Tree);
    for (const k of Object.keys(e)) expect([k, placeholders(o[k])]).toEqual([k, placeholders(e[k])]);
  }
});

test('no empty strings', () => {
  for (const [k, v] of Object.entries(flatten(en as Tree))) expect([k, String(v).trim().length > 0]).toEqual([k, true]);
  for (const [k, v] of Object.entries(flatten(ru as Tree))) expect([k, String(v).trim().length > 0]).toEqual([k, true]);
  for (const [k, v] of Object.entries(flatten(fr as Tree))) expect([k, String(v).trim().length > 0]).toEqual([k, true]);
});
