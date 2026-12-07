import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// path.join, not new URL(): under jsdom the global URL does not resolve file: URLs
const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../public');
const read = (name: string) => readFileSync(join(PUBLIC_DIR, name), 'utf8');

describe('Cloudflare Pages host config', () => {
  test('every unknown path serves index.html (React Router)', () => {
    expect(read('_redirects').trim().split('\n')).toEqual(['/* /index.html 200']);
  });

  test('every path gets the framing, referrer and sniffing headers', () => {
    const lines = read('_headers').split('\n').map((l) => l.trim()).filter(Boolean);
    expect(lines[0]).toBe('/*');
    expect(lines).toEqual(expect.arrayContaining([
      'X-Frame-Options: DENY',
      "Content-Security-Policy: frame-ancestors 'none'",
      'Referrer-Policy: no-referrer',
      'X-Content-Type-Options: nosniff',
    ]));
  });
});
