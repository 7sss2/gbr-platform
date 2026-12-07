import fs from 'node:fs';
import path from 'node:path';
import { brand } from '../brand';

const ROOT = path.resolve(__dirname, '../..');
const SKIP_DIRS = new Set(['node_modules', 'assets', '.expo', 'dist']);
const TEXT = /\.(ts|tsx|json|html|md)$/;

function walk(rel: string): string[] {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return [];
  if (fs.statSync(abs).isFile()) return [rel];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    if (SKIP_DIRS.has(e.name)) return [];
    const child = path.join(rel, e.name);
    return e.isDirectory() ? walk(child) : TEXT.test(e.name) ? [child] : [];
  });
}

const isTest = (f: string) => /\.test\.tsx?$/.test(f) || f.includes('/__tests__/');
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const hits = (files: string[], pattern: RegExp) =>
  files.flatMap((f) => read(f).split('\n').map((line, i) => (pattern.test(line) ? `${f}:${i + 1}: ${line.trim().slice(0, 100)}` : null)).filter((x): x is string => !!x));

const APP_SOURCES = ['mobile/src', 'web/src'].flatMap(walk).filter((f) => !isTest(f) && !f.includes('/locales/'));
const SHARED_SOURCES = walk('shared').filter((f) => !isTest(f) && f !== 'shared/brand.ts');
const FUNCTION_SOURCES = walk('supabase/functions').filter((f) => !isTest(f) && !f.startsWith('supabase/functions/tests/'));
const FUNCTIONS_BRAND = 'supabase/functions/_shared/brand.ts';

const COLOUR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/;
// React Native styles only: in the portal a word like 'teal' is a Mantine scale name, not a CSS colour.
const NAMED_STYLE_COLOUR = /\b\w*(?:color|Color|background)\s*:\s*['"](?!transparent['"])[a-z]+['"]/;
const HEX = /#[0-9a-fA-F]{3,8}\b/g;
const LEGACY_NAME = /GBR Records|World Book of Records|GBR Expert Portal/i;
// The owner brought the line back on 2026-10-27, but only as the home header tagline for Asia and Africa.
const OWNER_TAGLINE = /"taglineTop": "The World Book of Records"/;

test('guard patterns catch what they are meant to catch', () => {
  for (const line of ["color: '#fff'", 'background: rgb(1,2,3)', "c: 'hsl(0 0% 0%)'"]) expect(line).toMatch(COLOUR_LITERAL);
  for (const line of ["color: 'red'", "backgroundColor: 'white'", "borderColor: 'black'"]) expect(line).toMatch(NAMED_STYLE_COLOUR);
  for (const line of ['color: colors.navy', "backgroundColor: dark ? 'transparent' : colors.bg", "backgroundColor: 'transparent'"]) {
    expect(line).not.toMatch(NAMED_STYLE_COLOUR);
  }
  expect('THE WORLD BOOK OF RECORDS').toMatch(LEGACY_NAME);
});

test('no colour literals outside shared/brand.ts', () => {
  const files = [...APP_SOURCES, ...SHARED_SOURCES, ...FUNCTION_SOURCES.filter((f) => f !== FUNCTIONS_BRAND), 'web/index.html'];
  expect(hits(files, COLOUR_LITERAL)).toEqual([]);
});

test('no named colours in mobile styles', () => {
  expect(hits(APP_SOURCES.filter((f) => f.startsWith('mobile/')), NAMED_STYLE_COLOUR)).toEqual([]);
});

test('mobile/app.json only uses brand colours', () => {
  const allowed = new Set([brand.colors.surface.toLowerCase(), brand.colors.navy.toLowerCase(), brand.redScheme.accent.toLowerCase()]);
  const found = (read('mobile/app.json').match(HEX) ?? []).map((c) => c.toLowerCase());
  expect(found.filter((c) => !allowed.has(c))).toEqual([]);
});

test('no legacy font names', () => {
  const files = [...APP_SOURCES, 'web/index.html', 'mobile/package.json', 'web/package.json'];
  expect(hits(files, /Unbounded|Manrope/)).toEqual([]);
});

// Edge Functions cannot import from shared/, so they carry a copy (npm run brand:sync).
test('the Edge Functions copy of the brand matches shared/brand.ts', () => {
  expect(read(FUNCTIONS_BRAND)).toBe(read('shared/brand.ts'));
});

test('no legacy product names in the apps, functions, docs entry points and shared code', () => {
  const files = [
    ...walk('mobile/src'), ...walk('web/src'), ...walk('shared'), ...FUNCTION_SOURCES,
    'mobile/app.json', 'web/index.html', 'README.md', 'web/README.md', 'mobile/README.md',
  ].filter((f) => !isTest(f));
  expect(hits(files, LEGACY_NAME).filter((hit) => !OWNER_TAGLINE.test(hit))).toEqual([]);
});

// The owner dropped the old slogan ("Every record is a history/story") from every surface.
test('no old slogan in the apps and functions', () => {
  const files = [...APP_SOURCES, ...walk('mobile/src/locales'), ...walk('web/src/locales'), ...FUNCTION_SOURCES].filter((f) => !isTest(f));
  expect(hits(files, /every record is a (story|history)|каждый рекорд\s*—\s*это история/i)).toEqual([]);
});
