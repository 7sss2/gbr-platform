import fs from 'fs';
import path from 'path';

const SRC = path.resolve(__dirname, '../..');

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === 'locales' || d.name === '__tests__' ? [] : files(p);
    return /\.(ts|tsx)$/.test(d.name) ? [p] : [];
  });
}

test('UI strings live in the locale files, not in code', () => {
  const offenders = files(SRC).flatMap((f) =>
    fs.readFileSync(f, 'utf8').split('\n')
      .map((line, i) => ({ f: path.relative(SRC, f), i: i + 1, line }))
      .filter(({ line }) => /[А-Яа-яЁё]/.test(line)),
  );
  expect(offenders).toEqual([]);
});
