# GBR Plan 3b — Applicant app on the real backend

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the plan 3a demo in `mobile/` into the real applicant app: every applicant action goes through the Plan 2 Edge Functions (precheck, Stripe checkout, resumable evidence upload + `evidence-finalize`, witness invitations, verify, certificate download, account deletion), drafts survive offline edits, the case is followed after submission (evidence requests, messages, notifications), and the UI speaks English and Russian.

**Architecture:** Keep the demo's Expo Router structure and design tokens. Add a thin, unit-tested library layer under `mobile/src/lib/` (functions client, error mapping, i18n, offline draft saver, precheck labels, chunked file reader + streaming SHA-256 + a small TUS client for Supabase resumable uploads) and rebuild the screens on top of it. Screens stay thin; logic that can be tested without a device lives in `lib/` with Jest tests.

**Tech Stack:** Expo SDK 57 (React Native 0.86, Expo Router, React Compiler), TypeScript, `@supabase/supabase-js@2`, `i18next` + `react-i18next` + `expo-localization`, `@noble/hashes` (SHA-256), `expo-file-system` (`File`/`FileHandle`), `expo-document-picker`, `expo-web-browser`, `@react-native-community/netinfo`, Jest (`jest-expo`) + `@testing-library/react-native`.

**Spec:** `docs/superpowers/specs/2026-10-04-gbr-mobile-design.md` (§3 stack, §6 navigation/wizard/uploads/design, §8 store compliance). Backend contracts: `docs/superpowers/notes/2026-10-04-edge-functions-handoff.md` and the "Interfaces" blocks of Plan 2 (`docs/superpowers/plans/2026-10-04-gbr-02-edge-functions.md`). Design reference: `docs/design/mockup/*.dc.html`.

**Plan 3 is split in three:** 3b (this plan — applicant app), 3c (staff mode: expert queue, case view, evidence comments, additional-evidence requests, expert review, super-admin assign + `decide`, MFA), 3d (dark mode, Sign in with Apple, EAS builds and store config, universal links on a real domain, app icon/splash, Maestro E2E). Each produces a working app on its own.

## Global Constraints

- App lives in `mobile/` (Expo SDK 57, Expo Router with root `src/app`, TypeScript strict). Install Expo packages with `npx expo install <pkg>`; on this machine it fails with npm `EALLOWSCRIPTS` but still writes the right version into `package.json` — run `npm install` afterwards. Plain npm packages: `npm install <pkg>`.
- Design: follow `docs/design/mockup/*.dc.html` and `mobile/src/theme.ts` tokens (navy `#0B1F3A`, red `#C8102E`, background `#F5F7FA`, muted `#566275`, Unbounded headings, Manrope text). Reuse `mobile/src/components/ui.tsx` (`Button`, `Field`, `Chip`, `Badge`, `InfoBox`, `ErrorText`).
- Every user-visible string goes through i18n (`t('…')` from `react-i18next`, or `i18n.t` outside components). Add every new key to **both** `mobile/src/locales/en.json` and `mobile/src/locales/ru.json`. `kk` and `tr` fall back to English. A test fails on any Cyrillic literal in `mobile/src/**/*.{ts,tsx}` outside `src/locales/`.
- Server actions go through `callFunction()` (`mobile/src/lib/functions.ts`). Errors are shown with `errorMessage(e)` (`mobile/src/lib/errors.ts`), which maps the function's `error` code (or the Postgres code) to a translated message — never show raw server text.
- Direct database access only where RLS already allows it (as in the demo). Never `select('*')` on `witness_statements`. Never join `profiles` to label message authors (label staff messages "GBR").
- No demo RPCs on production paths. `demo_decide` stays reachable only when `__DEV__ && process.env.EXPO_PUBLIC_DEMO_TOOLS === '1'`, until Plan 3c replaces it with staff mode.
- Deep link scheme: `gbr`. Public link base for QR codes and witness links: `EXPO_PUBLIC_LINK_BASE` (default `https://gbr.example`). For local testing on a phone it equals the Expo Go URL `exp://<LAN-IP>:8081/--` (written by `mobile/scripts/write-env.sh`), and the functions' `APP_LINK_BASE` is set to the same value.
- Tests: `cd mobile && npm test` (Jest, `jest-expo` preset), `npx tsc --noEmit`, `npx expo export --platform web` must all pass at the end of every task.
- Do not modify `supabase/migrations/` or the Edge Functions. Only `supabase/config.toml` (auth redirect URLs, Task 9) and `supabase/demo/` (Task 10) change outside `mobile/`.
- Commits end with a blank line and `Co-Authored-By: <model> <noreply@anthropic.com>`.

## File Structure

```
mobile/
  jest.setup.ts                       # AsyncStorage + expo-localization mocks
  package.json                        # "test": "jest", jest config
  scripts/write-env.sh                # + EXPO_PUBLIC_LINK_BASE
  src/
    locales/en.json, ru.json          # all UI strings
    lib/
      functions.ts                    # callFunction(), FunctionError
      errors.ts                       # errorMessage()
      i18n.ts                         # i18next init, pickLanguage(), setLanguage(), formatDate helpers
      draftSaver.ts                   # offline-safe debounced autosave with persisted outbox
      precheck.ts                     # runPrecheck(), submitApplication(), itemLabel()
      links.ts                        # LINK_BASE, recordUrl(), parseScanned()
      payments.ts                     # startCheckout(), waitForPaid()
      upload/
        source.ts                     # ChunkSource interface, memorySource()
        openSource.ts                 # openSource(uri) — expo-file-system / web Blob
        sha256.ts                     # hashSource()
        tus.ts                        # tusUpload(), TusStore, asyncStorageTusStore
        mime.ts                       # ALLOWED_MIME_TYPES, MAX_BYTES (mirror of evidence-finalize)
        evidence.ts                   # uploadEvidence(), finalizeEvidence()
      __tests__/*.test.ts             # unit tests for the above
    components/
      EvidenceUploader.tsx            # requirement counters, sources, upload rows (wizard + additional evidence)
      wizard/steps.tsx                # rebuilt steps 9–13 on real functions
      LanguagePicker.tsx
    app/
      _layout.tsx                     # i18n import, routes
      r/[recordId].tsx                # QR deep link → record card
      witness/[token].tsx             # public witness confirmation
      categories.tsx, rules.tsx, how-it-works.tsx
      notifications.tsx
      profile.tsx                     # Profile & Security (edit, language, delete account)
      auth/forgot.tsx, auth/reset.tsx
      application/[id]/status.tsx     # all statuses, evidence requests, resubmit, certificate
      application/[id]/messages.tsx
```

### Test conventions

- Unit tests live in `mobile/src/lib/__tests__/` and `mobile/src/components/__tests__/`; run `cd mobile && npm test`. They never touch the network: `fetch` and `supabase` are mocked.
- Manual check at the end of each task: start the local stack (`supabase start`, `npm run demo:setup`), start Expo web (`cd mobile && CI=1 npx expo start --web --port 8090`), exercise the changed screens, stop the server. Tasks that need Edge Functions also run `npm run fn:serve` (needs `supabase/functions/.env`; copy `.env.example` and fill `APP_LINK_BASE`, `CERT_SIGNING_KEY` from `npm run cert:keys`; Stripe keys only for Task 7).

---
### Task 0: Test harness, functions client, link helpers

**Files:**
- Create: `mobile/jest.setup.ts`, `mobile/src/lib/functions.ts`, `mobile/src/lib/links.ts`, `mobile/src/lib/__tests__/functions.test.ts`, `mobile/src/lib/__tests__/links.test.ts`
- Modify: `mobile/package.json` (devDependencies, `test` script, `jest` config), `mobile/src/lib/records.ts` (use `links.ts`), `mobile/src/app/record/[recordId].tsx` and `mobile/src/app/(tabs)/verify.tsx` (imports), `mobile/scripts/write-env.sh`, `mobile/.env.example`

**Interfaces:**
- Produces:
  - `class FunctionError extends Error { status: number; code: string; body: Record<string, unknown> }` — `status` 0 and `code` `"NETWORK"` when the request never reached the server.
  - `callFunction<T>(name: string, opts?: { method?: 'GET' | 'POST'; body?: unknown; query?: Record<string, string>; auth?: boolean }): Promise<T>` — `auth` defaults to `true` (sends the session's access token when there is one).
  - `LINK_BASE: string`, `recordUrl(recordId: string): string`, `parseScanned(data: string): string | null` (moved from `records.ts`; `records.ts` re-exports nothing of it any more).

- [ ] **Step 1: Install the test tooling**

```bash
cd mobile
npx expo install jest-expo jest @types/jest @testing-library/react-native || true
npm install
```

Expected: `jest-expo` (57.x), `jest`, `@types/jest`, `@testing-library/react-native` appear in `package.json` (move them to `devDependencies` if `expo install` put them in `dependencies`).

- [ ] **Step 2: Jest config** — in `mobile/package.json` add the script `"test": "jest"` and:

```json
"jest": {
  "preset": "jest-expo",
  "setupFiles": ["<rootDir>/jest.setup.ts"],
  "transformIgnorePatterns": [
    "node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|react-native-svg|@noble/.*|i18next|react-i18next)"
  ]
}
```

`mobile/jest.setup.ts`:

```ts
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', languageCode: 'en' }],
}));
```

- [ ] **Step 3: Write the failing tests**

`mobile/src/lib/__tests__/functions.test.ts`:

```ts
import { callFunction, FunctionError } from '../functions';

jest.mock('../supabase', () => ({
  supabase: { auth: { getSession: jest.fn(async () => ({ data: { session: { access_token: 'user-jwt' } } })) } },
}));

const fetchMock = jest.fn();
beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://192.168.1.76:54321';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon';
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

const reply = (status: number, body: unknown) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, text: () => Promise.resolve(JSON.stringify(body)) });

test('POST sends JSON, apikey and the user token', async () => {
  fetchMock.mockReturnValue(reply(200, { ok: true }));
  const out = await callFunction<{ ok: boolean }>('precheck', { body: { application_id: 'a', mode: 'dry_run' } });
  expect(out).toEqual({ ok: true });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('http://192.168.1.76:54321/functions/v1/precheck');
  expect(init.method).toBe('POST');
  expect(init.headers).toMatchObject({ apikey: 'anon', Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' });
  expect(JSON.parse(init.body)).toEqual({ application_id: 'a', mode: 'dry_run' });
});

test('GET encodes the query and can skip auth', async () => {
  fetchMock.mockReturnValue(reply(200, { results: [] }));
  await callFunction('verify', { method: 'GET', query: { q: 'GBR WR' }, auth: false });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('http://192.168.1.76:54321/functions/v1/verify?q=GBR+WR');
  expect(init.headers.Authorization).toBeUndefined();
  expect(init.body).toBeUndefined();
});

test('error bodies become FunctionError with code and body', async () => {
  fetchMock.mockReturnValue(reply(422, { error: 'INCOMPLETE', message: 'Application is incomplete', result: { ready: false } }));
  const err = await callFunction('precheck', { body: {} }).catch((e) => e);
  expect(err).toBeInstanceOf(FunctionError);
  expect(err.status).toBe(422);
  expect(err.code).toBe('INCOMPLETE');
  expect(err.body.result).toEqual({ ready: false });
});

test('non-JSON error falls back to HTTP_<status>', async () => {
  fetchMock.mockReturnValue(Promise.resolve({ ok: false, status: 502, text: () => Promise.resolve('Bad gateway') }));
  const err = await callFunction('verify', { method: 'GET' }).catch((e) => e);
  expect(err.code).toBe('HTTP_502');
});

test('network failure is NETWORK with status 0', async () => {
  fetchMock.mockRejectedValue(new TypeError('Network request failed'));
  const err = await callFunction('verify', { method: 'GET' }).catch((e) => e);
  expect(err).toBeInstanceOf(FunctionError);
  expect(err.status).toBe(0);
  expect(err.code).toBe('NETWORK');
});
```

`mobile/src/lib/__tests__/links.test.ts`:

```ts
describe('links', () => {
  beforeEach(() => jest.resetModules());

  test('recordUrl uses EXPO_PUBLIC_LINK_BASE without a trailing slash', () => {
    process.env.EXPO_PUBLIC_LINK_BASE = 'exp://192.168.1.76:8081/--/';
    const { recordUrl } = require('../links');
    expect(recordUrl('GBR-WR-2026-KZ-000001')).toBe('exp://192.168.1.76:8081/--/r/GBR-WR-2026-KZ-000001');
  });

  test('default base is https://gbr.example', () => {
    delete process.env.EXPO_PUBLIC_LINK_BASE;
    const { LINK_BASE } = require('../links');
    expect(LINK_BASE).toBe('https://gbr.example');
  });

  test('parseScanned understands https, Expo Go and plain text', () => {
    const { parseScanned } = require('../links');
    expect(parseScanned('https://gbr.example/r/GBR-WR-2026-KZ-000001')).toBe('GBR-WR-2026-KZ-000001');
    expect(parseScanned('exp://192.168.1.76:8081/--/r/GBR-WR-2026-KZ-000002?x=1')).toBe('GBR-WR-2026-KZ-000002');
    expect(parseScanned('GBR-WR-2026-KZ-000003')).toBeNull();
  });
});
```

- [ ] **Step 4: Run to verify they fail**

Run: `cd mobile && npm test`
Expected: FAIL — `Cannot find module '../functions'` / `'../links'`.

- [ ] **Step 5: Implement**

`mobile/src/lib/functions.ts`:

```ts
import { supabase } from './supabase';

export class FunctionError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

interface CallOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  query?: Record<string, string>;
  auth?: boolean;
}

/** Calls a Supabase Edge Function and turns `{ error, message }` bodies into FunctionError. */
export async function callFunction<T>(name: string, opts: CallOptions = {}): Promise<T> {
  const base = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '');
  const params = new URLSearchParams(opts.query ?? {}).toString();
  const url = `${base}/functions/v1/${name}${params ? `?${params}` : ''}`;
  const method = opts.method ?? 'POST';

  const headers: Record<string, string> = { apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.auth !== false) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let res: { ok: boolean; status: number; text: () => Promise<string> };
  try {
    res = await fetch(url, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  } catch (e) {
    throw new FunctionError(0, 'NETWORK', e instanceof Error ? e.message : String(e));
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  if (!res.ok) {
    const code = typeof json.error === 'string' ? json.error : `HTTP_${res.status}`;
    const message = typeof json.message === 'string' ? json.message : text;
    throw new FunctionError(res.status, code, message, json);
  }
  return json as T;
}
```

`mobile/src/lib/links.ts`:

```ts
/** Public base for QR codes and shared links; the Expo Go URL during local development. */
export const LINK_BASE = (process.env.EXPO_PUBLIC_LINK_BASE || 'https://gbr.example').replace(/\/+$/, '');

export const recordUrl = (recordId: string) => `${LINK_BASE}/r/${encodeURIComponent(recordId)}`;

/** Record id from a scanned certificate QR (…/r/{id}); null when the payload is plain text. */
export function parseScanned(data: string): string | null {
  const m = /\/r\/([^/?#\s]+)/.exec(data.trim());
  return m ? decodeURIComponent(m[1]) : null;
}
```

In `mobile/src/lib/records.ts` delete `QR_BASE` and `parseScanned`. In `record/[recordId].tsx` replace `` `${QR_BASE}${recordId}` `` with `recordUrl(recordId)` (import from `../../lib/links`); in `(tabs)/verify.tsx` import `parseScanned` from `../../lib/links`.

- [ ] **Step 6: Link base in the env script** — in `mobile/scripts/write-env.sh`, extend the block that writes `.env` so it reads:

```bash
{
  echo "EXPO_PUBLIC_SUPABASE_URL=$URL"
  echo "EXPO_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY"
  echo "EXPO_PUBLIC_LINK_BASE=exp://$LAN_IP:8081/--"
  echo "EXPO_PUBLIC_DEMO_TOOLS=${EXPO_PUBLIC_DEMO_TOOLS:-1}"
} > .env
```

Add `EXPO_PUBLIC_LINK_BASE=` and `EXPO_PUBLIC_DEMO_TOOLS=` (empty) to `mobile/.env.example`.

- [ ] **Step 7: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: 8 tests PASS; tsc clean; export succeeds.

- [ ] **Step 8: Commit**

```bash
git add mobile && git commit -m "chore(mobile): jest harness, edge-function client and link helpers"
```

---
### Task 1: i18n (English + Russian) and error messages

**Files:**
- Create: `mobile/src/lib/i18n.ts`, `mobile/src/lib/errors.ts`, `mobile/src/locales/en.json`, `mobile/src/locales/ru.json`, `mobile/src/lib/__tests__/{i18n,errors,locales,no-cyrillic}.test.ts`
- Modify: every file under `mobile/src/app/` and `mobile/src/components/`, plus `mobile/src/lib/{applications,records,readiness}.ts` (strings → `t()`), `mobile/src/app/_layout.tsx` (import i18n, restore language), `mobile/src/components/AuthForm.tsx` (sign-up sends the current language as `locale`)

**Interfaces:**
- Consumes: `FunctionError` (Task 0).
- Produces:
  - `i18n` (default export of `lib/i18n.ts`, an initialised i18next instance), `LANGUAGES = ['en','ru','kk','tr'] as const`, `type Lang`, `pickLanguage(tags: readonly string[]): Lang` (unknown → `'en'`), `restoreLanguage(): Promise<void>`, `setLanguage(lang: Lang, opts?: { userId?: string }): Promise<void>` (changes language, persists it in AsyncStorage key `gbr.language`, and updates `profiles.locale` when `userId` is given), `currentLang(): Lang`, `formatDate(iso: string | null | undefined, withYear?: boolean): string` (Intl, current language, `'—'` for empty).
  - `errorCode(e: unknown): string` and `errorMessage(e: unknown, overrides?: Record<string, string>): string` — `FunctionError` → its `code`; a Postgres/PostgREST error whose `message` is an UPPER_SNAKE code (e.g. `IMMUTABLE_ROW`) → that code; otherwise `PG_<code>`; then `overrides[code]` (an i18n key) or `errors.<code>`, falling back to `errors.generic` with `{{code}}`.
  - `loc(v: unknown, fallback?: string): string` in `lib/records.ts` now prefers the current language, then `en`, then `ru`.
  - Locale key conventions (later tasks add keys in the same style): `common.*`, `tabs.*`, `home.*`, `records.*`, `record.*`, `verify.*`, `auth.*`, `cabinet.*`, `wizard.steps.<1-13>`, `wizard.meta.<n>.title|hint`, `wizard.*`, `status.<application_status>`, `evidence.<evidence_type>`, `units` (array), `errors.*`.

- [ ] **Step 1: Install**

```bash
cd mobile
npm install i18next react-i18next
npx expo install expo-localization || true
npm install
```

- [ ] **Step 2: Write the failing tests**

`mobile/src/lib/__tests__/i18n.test.ts`:

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';

const update = jest.fn(() => ({ eq: jest.fn(async () => ({ error: null })) }));
jest.mock('../supabase', () => ({ supabase: { from: jest.fn(() => ({ update })) } }));

import i18n, { formatDate, pickLanguage, restoreLanguage, setLanguage } from '../i18n';

test('pickLanguage takes the first supported base language', () => {
  expect(pickLanguage(['de-DE', 'ru-KZ', 'en-US'])).toBe('ru');
  expect(pickLanguage(['kk-KZ'])).toBe('kk');
  expect(pickLanguage(['fr-FR'])).toBe('en');
  expect(pickLanguage([])).toBe('en');
});

test('kk and tr fall back to English strings', async () => {
  await i18n.changeLanguage('kk');
  expect(i18n.t('tabs.home')).toBe('Home');
  await i18n.changeLanguage('ru');
  expect(i18n.t('tabs.home')).toBe('Главная');
});

test('setLanguage persists and updates the profile', async () => {
  await setLanguage('ru', { userId: 'u1' });
  expect(i18n.language).toBe('ru');
  expect(await AsyncStorage.getItem('gbr.language')).toBe('ru');
  expect(update).toHaveBeenCalledWith({ locale: 'ru' });
  await i18n.changeLanguage('en');
  await restoreLanguage();
  expect(i18n.language).toBe('ru');
});

test('formatDate follows the language', async () => {
  await i18n.changeLanguage('en');
  expect(formatDate('2026-09-01')).toBe('September 1, 2026');
  await i18n.changeLanguage('ru');
  expect(formatDate('2026-09-01')).toMatch(/^1 сентября 2026/);
  expect(formatDate(null)).toBe('—');
});
```

`mobile/src/lib/__tests__/errors.test.ts`:

```ts
jest.mock('../supabase', () => ({ supabase: {} }));
import i18n from '../i18n';
import { errorCode, errorMessage } from '../errors';
import { FunctionError } from '../functions';

beforeAll(() => i18n.changeLanguage('en'));

test('function errors map by code', () => {
  const e = new FunctionError(409, 'ALREADY_PAID', 'raw server text');
  expect(errorCode(e)).toBe('ALREADY_PAID');
  expect(errorMessage(e)).toBe(i18n.t('errors.ALREADY_PAID'));
  expect(errorMessage(e)).not.toContain('raw server text');
});

test('postgres raise messages and codes', () => {
  expect(errorCode({ message: 'IMMUTABLE_ROW', code: 'P0001' })).toBe('IMMUTABLE_ROW');
  expect(errorCode({ message: 'insert or update violates foreign key', code: '23503' })).toBe('PG_23503');
});

test('overrides and the generic fallback', () => {
  expect(errorMessage({ code: '23503', message: 'fk' }, { PG_23503: 'errors.DRAFT_HAS_PAYMENT' }))
    .toBe(i18n.t('errors.DRAFT_HAS_PAYMENT'));
  expect(errorMessage(new FunctionError(500, 'SOMETHING_NEW', 'x'))).toBe(i18n.t('errors.generic', { code: 'SOMETHING_NEW' }));
});
```

`mobile/src/lib/__tests__/locales.test.ts`:

```ts
import en from '../../locales/en.json';
import ru from '../../locales/ru.json';

type Tree = { [k: string]: string | string[] | Tree };
const flatten = (o: Tree, p = ''): Record<string, string | string[]> =>
  Object.entries(o).reduce((acc, [k, v]) => {
    const key = p ? `${p}.${k}` : k;
    return typeof v === 'object' && !Array.isArray(v) ? { ...acc, ...flatten(v, key) } : { ...acc, [key]: v };
  }, {} as Record<string, string | string[]>);

const placeholders = (s: string | string[]) => (Array.isArray(s) ? s.join(' ') : s).match(/\{\{\w+\}\}/g)?.sort() ?? [];

test('en and ru have the same keys', () => {
  expect(Object.keys(flatten(ru as Tree)).sort()).toEqual(Object.keys(flatten(en as Tree)).sort());
});

test('placeholders match between languages', () => {
  const e = flatten(en as Tree);
  const r = flatten(ru as Tree);
  for (const k of Object.keys(e)) expect([k, placeholders(r[k])]).toEqual([k, placeholders(e[k])]);
});

test('no empty strings', () => {
  for (const [k, v] of Object.entries(flatten(en as Tree))) expect([k, String(v).trim().length > 0]).toEqual([k, true]);
  for (const [k, v] of Object.entries(flatten(ru as Tree))) expect([k, String(v).trim().length > 0]).toEqual([k, true]);
});
```

`mobile/src/lib/__tests__/no-cyrillic.test.ts`:

```ts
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
```

- [ ] **Step 3: Run to verify they fail**

Run: `cd mobile && npm test`
Expected: FAIL — `Cannot find module '../i18n'`, `../../locales/en.json`, and the no-Cyrillic test lists every Russian literal in the demo code.

- [ ] **Step 4: Implement `lib/i18n.ts`**

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../locales/en.json';
import ru from '../locales/ru.json';
import { supabase } from './supabase';

export const LANGUAGES = ['en', 'ru', 'kk', 'tr'] as const;
export type Lang = (typeof LANGUAGES)[number];
const STORAGE_KEY = 'gbr.language';
const INTL_LOCALE: Record<Lang, string> = { en: 'en-US', ru: 'ru-RU', kk: 'kk-KZ', tr: 'tr-TR' };

export function pickLanguage(tags: readonly string[]): Lang {
  for (const tag of tags) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    if ((LANGUAGES as readonly string[]).includes(base)) return base as Lang;
  }
  return 'en';
}

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ru: { translation: ru } },
  lng: pickLanguage(getLocales().map((l) => l.languageTag)),
  fallbackLng: 'en',
  supportedLngs: [...LANGUAGES],
  interpolation: { escapeValue: false },
  returnNull: false,
  initAsync: false,
});

export const currentLang = (): Lang => pickLanguage([i18n.language]);

export async function restoreLanguage(): Promise<void> {
  try {
    const saved = await AsyncStorage.getItem(STORAGE_KEY);
    if (saved && (LANGUAGES as readonly string[]).includes(saved)) await i18n.changeLanguage(saved);
  } catch {
    // storage unavailable: keep the device language
  }
}

export async function setLanguage(lang: Lang, opts: { userId?: string } = {}): Promise<void> {
  await i18n.changeLanguage(lang);
  await AsyncStorage.setItem(STORAGE_KEY, lang).catch(() => {});
  if (opts.userId) await supabase.from('profiles').update({ locale: lang }).eq('id', opts.userId);
}

export function formatDate(iso: string | null | undefined, withYear = true): string {
  if (!iso) return '—';
  // date-only values are calendar dates: format them in UTC so the day never shifts
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(INTL_LOCALE[currentLang()], {
    day: 'numeric',
    month: 'long',
    ...(withYear ? { year: 'numeric' } : {}),
    ...(iso.length === 10 ? { timeZone: 'UTC' } : {}),
  }).format(d);
}

export default i18n;
```

- [ ] **Step 5: Implement `lib/errors.ts`**

```ts
import i18n from './i18n';
import { FunctionError } from './functions';

export function errorCode(e: unknown): string {
  if (e instanceof FunctionError) return e.code;
  if (e && typeof e === 'object') {
    const o = e as { code?: unknown; message?: unknown };
    if (typeof o.message === 'string' && /^[A-Z][A-Z0-9_]+$/.test(o.message)) return o.message;
    if (typeof o.code === 'string' && o.code) return `PG_${o.code}`;
  }
  return 'UNKNOWN';
}

/** Translated message for any server error; `overrides` maps a code to a more specific i18n key. */
export function errorMessage(e: unknown, overrides: Record<string, string> = {}): string {
  const code = errorCode(e);
  const key = overrides[code] ?? `errors.${code}`;
  return i18n.exists(key) ? i18n.t(key) : i18n.t('errors.generic', { code });
}
```

- [ ] **Step 6: Locale files** — create `mobile/src/locales/en.json` and `ru.json`. Start with these blocks exactly (later steps and tasks add more):

`en.json` (start):

```json
{
  "common": { "back": "Back", "next": "Next", "save": "Save", "saved": "Saved", "saving": "Saving…", "notSaved": "Not saved", "cancel": "Cancel", "close": "Close", "retry": "Try again", "loading": "Loading…", "toCabinet": "To my cabinet", "delete": "Delete", "untitled": "Untitled" },
  "tabs": { "home": "Home", "records": "Registry", "verify": "Verify", "cabinet": "Cabinet" },
  "errors": {
    "generic": "Something went wrong ({{code}}). Please try again.",
    "UNKNOWN": "Something went wrong. Please try again.",
    "NETWORK": "No connection to the server. Check the internet and try again.",
    "INTERNAL": "The server could not complete the request. Please try again later.",
    "UNAUTHENTICATED": "Please sign in again.",
    "FORBIDDEN": "You don't have access to this action.",
    "BAD_REQUEST": "The request is invalid.",
    "BAD_JSON": "The request is invalid.",
    "RATE_LIMITED": "Too many attempts. Please wait a little and try again.",
    "APPLICATION_NOT_FOUND": "Application not found.",
    "NOT_DRAFT": "This application has already been submitted.",
    "INCOMPLETE": "The application is not complete yet.",
    "HOLDER_NAME_REQUIRED": "Add your full name in the profile before submitting.",
    "CATEGORY_REQUIRED": "Choose the record type first.",
    "ALREADY_PAID": "The fee is already paid.",
    "PAYMENT_IN_PROGRESS": "Your payment is being confirmed. This usually takes a minute.",
    "WITNESS_NOT_FOUND": "Witness not found.",
    "WITNESS_NOT_PENDING": "This witness has already answered.",
    "APPLICATION_CLOSED": "The application is closed.",
    "MAIL_FAILED": "The e-mail could not be sent. Please try again.",
    "INVITE_INVALID": "This link is invalid, expired or already used.",
    "STATEMENT_REQUIRED": "Please describe what you saw.",
    "STATEMENT_TOO_LONG": "The statement is too long (5000 characters max).",
    "EVIDENCE_NOT_FOUND": "File not found.",
    "EVIDENCE_LOCKED": "Evidence can't be changed while the application is under review.",
    "EVIDENCE_PATH_INVALID": "The uploaded file was not found. Upload it again.",
    "UNSUPPORTED_MEDIA_TYPE": "This file type is not accepted. Use video, photo, PDF, Word or Excel.",
    "FILE_TOO_LARGE": "The file is too large (5 GB max).",
    "HASH_MISMATCH": "The file was damaged during upload. Upload it again.",
    "RECORD_NOT_FOUND": "Record not found.",
    "RECORD_CANCELLED": "This record has been cancelled.",
    "CERTIFICATE_NOT_FOUND": "The certificate is not ready yet.",
    "BAD_QUERY": "Enter a Record ID, certificate number or name.",
    "CONFIRMATION_REQUIRED": "Type the confirmation word to continue.",
    "STAFF_ACCOUNT": "Staff accounts can't be deleted from the app. Contact GBR.",
    "TRANSITION_NOT_ALLOWED": "This action is not available for the application's current status.",
    "IMMUTABLE_ROW": "This item can no longer be changed.",
    "DRAFT_HAS_PAYMENT": "This draft has a payment and can't be deleted.",
    "DRAFT_WITNESS_SIGNED": "This draft can no longer be deleted: a witness has confirmed it or it was already submitted once.",
    "PG_42501": "You don't have access to this action.",
    "PG_23503": "This item is linked to other data and can't be changed.",
    "PG_23505": "This item already exists."
  }
}
```

`ru.json` (start):

```json
{
  "common": { "back": "Назад", "next": "Далее", "save": "Сохранить", "saved": "Сохранено", "saving": "Сохранение…", "notSaved": "Не сохранено", "cancel": "Отмена", "close": "Закрыть", "retry": "Повторить", "loading": "Загрузка…", "toCabinet": "В кабинет", "delete": "Удалить", "untitled": "Без названия" },
  "tabs": { "home": "Главная", "records": "Реестр", "verify": "Проверить", "cabinet": "Кабинет" },
  "errors": {
    "generic": "Что-то пошло не так ({{code}}). Попробуйте ещё раз.",
    "UNKNOWN": "Что-то пошло не так. Попробуйте ещё раз.",
    "NETWORK": "Нет связи с сервером. Проверьте интернет и повторите.",
    "INTERNAL": "Сервер не смог выполнить запрос. Попробуйте позже.",
    "UNAUTHENTICATED": "Войдите снова.",
    "FORBIDDEN": "У вас нет доступа к этому действию.",
    "BAD_REQUEST": "Некорректный запрос.",
    "BAD_JSON": "Некорректный запрос.",
    "RATE_LIMITED": "Слишком много попыток. Подождите немного и повторите.",
    "APPLICATION_NOT_FOUND": "Заявка не найдена.",
    "NOT_DRAFT": "Эта заявка уже подана.",
    "INCOMPLETE": "Заявка ещё не заполнена.",
    "HOLDER_NAME_REQUIRED": "Перед подачей укажите полное имя в профиле.",
    "CATEGORY_REQUIRED": "Сначала выберите тип рекорда.",
    "ALREADY_PAID": "Сбор уже оплачен.",
    "PAYMENT_IN_PROGRESS": "Оплата подтверждается. Обычно это занимает минуту.",
    "WITNESS_NOT_FOUND": "Свидетель не найден.",
    "WITNESS_NOT_PENDING": "Этот свидетель уже ответил.",
    "APPLICATION_CLOSED": "Заявка закрыта.",
    "MAIL_FAILED": "Не удалось отправить письмо. Попробуйте ещё раз.",
    "INVITE_INVALID": "Ссылка недействительна, устарела или уже использована.",
    "STATEMENT_REQUIRED": "Опишите, что вы видели.",
    "STATEMENT_TOO_LONG": "Слишком длинный текст (не больше 5000 символов).",
    "EVIDENCE_NOT_FOUND": "Файл не найден.",
    "EVIDENCE_LOCKED": "Доказательства нельзя менять, пока заявка на рассмотрении.",
    "EVIDENCE_PATH_INVALID": "Загруженный файл не найден. Загрузите его снова.",
    "UNSUPPORTED_MEDIA_TYPE": "Этот тип файла не принимается. Подойдут видео, фото, PDF, Word или Excel.",
    "FILE_TOO_LARGE": "Файл слишком большой (не больше 5 ГБ).",
    "HASH_MISMATCH": "Файл повредился при загрузке. Загрузите его снова.",
    "RECORD_NOT_FOUND": "Рекорд не найден.",
    "RECORD_CANCELLED": "Этот рекорд аннулирован.",
    "CERTIFICATE_NOT_FOUND": "Сертификат ещё не готов.",
    "BAD_QUERY": "Введите Record ID, номер сертификата или имя.",
    "CONFIRMATION_REQUIRED": "Введите слово подтверждения, чтобы продолжить.",
    "STAFF_ACCOUNT": "Аккаунт сотрудника нельзя удалить из приложения. Свяжитесь с GBR.",
    "TRANSITION_NOT_ALLOWED": "Это действие недоступно в текущем статусе заявки.",
    "IMMUTABLE_ROW": "Этот элемент больше нельзя изменить.",
    "DRAFT_HAS_PAYMENT": "У черновика есть платёж, поэтому его нельзя удалить.",
    "DRAFT_WITNESS_SIGNED": "Этот черновик больше нельзя удалить: свидетель уже подтвердил его или он уже подавался.",
    "PG_42501": "У вас нет доступа к этому действию.",
    "PG_23503": "Элемент связан с другими данными и не может быть изменён.",
    "PG_23505": "Такой элемент уже существует."
  }
}
```

- [ ] **Step 7: Move every existing string into the locale files**

Mechanical procedure, file by file, until the no-Cyrillic test passes:
1. Run `cd mobile && npx jest no-cyrillic` — it prints each offending file and line.
2. In a component, add `const { t } = useTranslation();` (from `react-i18next`) and replace each literal with `t('<area>.<name>')`; outside components use `i18n.t(...)` from `lib/i18n`. Interpolate values with `{{name}}` placeholders (`t('cabinet.hello', { name })`). Avoid plural forms: phrase counts neutrally ("Added: {{have}} of {{min}}" / "Добавлено: {{have}} из {{min}}") so en and ru keep identical key sets.
3. Add the Russian text to `ru.json` under that key and a natural English translation to `en.json`. Use the `area` names from the Interfaces list.
4. Specific conversions:
   - `lib/applications.ts`: `STEPS` → function `stepName(n: number) => i18n.t(\`wizard.steps.${n}\`)`; `STATUS_BADGE` keeps colours but its label becomes `i18n.t(\`status.${status}\`)` computed at render time (export `statusBadge(status)` returning `{ label, fg, bg }`); `EVIDENCE_LABEL` → `evidenceLabel(type) => i18n.t(\`evidence.${type}\`)`; `UNITS` → `units(): string[]` reading `i18n.t('units', { returnObjects: true })` (ru: `["раз","минут","часов","метров","кг","штук"]`, en: `["times","minutes","hours","metres","kg","pieces"]` — the chosen word is stored in the draft as free text, as today); `shortDate` → `formatDate(iso, false)` from `lib/i18n`; month arrays are deleted.
   - `lib/records.ts`: `formatDate` → re-export `formatDate` from `lib/i18n`; `loc()` prefers `currentLang()`, then `en`, then `ru`, then the first string value; error fallback text → `i18n.t('errors.UNKNOWN')`.
   - `components/wizard/steps.tsx` `STEP_META` → `wizard.meta.<n>.title` / `wizard.meta.<n>.hint` read at render time.
   - `app/(tabs)/_layout.tsx` tab titles → `t('tabs.home')` etc. (the layout must re-render on language change — use `useTranslation()` inside `TabsLayout`).
   - `components/AuthForm.tsx`: sign-up `options.data.locale` = `currentLang()`.
   - `app.json` permission strings stay as they are (native config, not in `src/`); add an English variant in Plan 3d.
5. Keep `accessibilityLabel` strings translated too.

- [ ] **Step 8: Wire i18n into the app** — in `mobile/src/app/_layout.tsx` add `import '../lib/i18n';` as the first import, and in `RootLayout` run `restoreLanguage()` once on mount (`useEffect(() => { restoreLanguage(); }, [])`). When a session appears (sign-in or app start with a stored session), read `profiles.locale` and `i18n.changeLanguage()` to it — add this to `lib/session.ts` `useSession` (`onAuthStateChange` → on `SIGNED_IN`/`INITIAL_SESSION` with a session, select `locale` from `profiles` and change language if it differs).

- [ ] **Step 9: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all tests PASS (Task 0's 8 + i18n 4 + errors 3 + locales 3 + no-cyrillic 1); tsc clean; export succeeds.

Manual: run Expo web; with the browser's preferred language set to Russian the app is in Russian, otherwise in English (Chrome → Settings → Languages). The in-app language picker arrives in Task 9.

- [ ] **Step 10: Commit**

```bash
git add mobile && git commit -m "feat(mobile): English and Russian UI via i18next, translated error messages"
```

---
### Task 2: Public part on the Edge Functions — verify, certificate download, QR deep link, info screens

**Files:**
- Create: `mobile/src/lib/verify.ts`, `mobile/src/lib/certificates.ts`, `mobile/src/components/ScreenHeader.tsx`, `mobile/src/app/r/[recordId].tsx`, `mobile/src/app/categories.tsx`, `mobile/src/app/rules.tsx`, `mobile/src/app/how-it-works.tsx`, `mobile/src/lib/__tests__/{verify,certificates}.test.ts`
- Modify: `mobile/src/app/(tabs)/verify.tsx` (use `verifyRecords`), `mobile/src/app/record/[recordId].tsx` (download button), `mobile/src/app/(tabs)/index.tsx` (links to the info screens), `mobile/app.json` (`"scheme": "gbr"`), locale files

**Interfaces:**
- Consumes: `callFunction`, `FunctionError` (Task 0); `errorMessage`, `loc`, `formatDate`, i18n (Task 1).
- Produces:
  - `interface VerifyResult { record_id: string; title: Record<string, string>; holder_name: string; country_code: string | null; category_slug: string | null; category_name: Record<string, string> | null; record_date: string | null; location: string | null; result: string | null; status: string; status_changed_at: string; cancelled_at: string | null; registered_at: string; certificate_number: string | null }`
  - `verifyRecords(q: string): Promise<VerifyResult[]>` — `[]` for `RECORD_NOT_FOUND`; other errors are thrown.
  - `openCertificate(recordId: string): Promise<void>` — fetches a fresh signed URL from `certificate-url` and opens it in the in-app browser.
  - `ScreenHeader({ title, onBack?, dark? })` — 44 px round back button + title, used by every new stack screen.

- [ ] **Step 1: Write the failing tests**

`mobile/src/lib/__tests__/verify.test.ts`:

```ts
import { FunctionError } from '../functions';
import { verifyRecords } from '../verify';

const callFunction = jest.fn();
jest.mock('../functions', () => {
  const actual = jest.requireActual('../functions');
  return { ...actual, callFunction: (...a: unknown[]) => callFunction(...a) };
});

test('returns results from the verify function without auth', async () => {
  callFunction.mockResolvedValue({ results: [{ record_id: 'GBR-WR-2026-KZ-000001' }] });
  const out = await verifyRecords('  gbr-wr-2026-kz-000001 ');
  expect(out.map((r) => r.record_id)).toEqual(['GBR-WR-2026-KZ-000001']);
  expect(callFunction).toHaveBeenCalledWith('verify', { method: 'GET', query: { q: 'gbr-wr-2026-kz-000001' }, auth: false });
});

test('RECORD_NOT_FOUND means no results', async () => {
  callFunction.mockRejectedValue(new FunctionError(404, 'RECORD_NOT_FOUND', 'x'));
  expect(await verifyRecords('nothing')).toEqual([]);
});

test('other errors are thrown', async () => {
  callFunction.mockRejectedValue(new FunctionError(429, 'RATE_LIMITED', 'x'));
  await expect(verifyRecords('a')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
});
```

`mobile/src/lib/__tests__/certificates.test.ts`:

```ts
import * as WebBrowser from 'expo-web-browser';
import { openCertificate } from '../certificates';

const callFunction = jest.fn();
jest.mock('../functions', () => ({ callFunction: (...a: unknown[]) => callFunction(...a) }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }));

test('fetches a fresh signed URL and opens it', async () => {
  callFunction.mockResolvedValue({ url: 'http://x/sign/cert.pdf?token=t', certificate_number: 'GBR-C-2026-0000001', expires_in: 300 });
  await openCertificate('GBR-WR-2026-KZ-000001');
  expect(callFunction).toHaveBeenCalledWith('certificate-url', { method: 'GET', query: { record_id: 'GBR-WR-2026-KZ-000001' }, auth: false });
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('http://x/sign/cert.pdf?token=t');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest verify certificates`
Expected: FAIL — `Cannot find module '../verify'` / `'../certificates'`.

- [ ] **Step 3: Implement the libraries**

`mobile/src/lib/verify.ts`:

```ts
import { callFunction, FunctionError } from './functions';

export interface VerifyResult {
  record_id: string;
  title: Record<string, string>;
  holder_name: string;
  country_code: string | null;
  category_slug: string | null;
  category_name: Record<string, string> | null;
  record_date: string | null;
  location: string | null;
  result: string | null;
  status: string;
  status_changed_at: string;
  cancelled_at: string | null;
  registered_at: string;
  certificate_number: string | null;
}

export async function verifyRecords(q: string): Promise<VerifyResult[]> {
  try {
    const out = await callFunction<{ results: VerifyResult[] }>('verify', { method: 'GET', query: { q: q.trim() }, auth: false });
    return out.results;
  } catch (e) {
    if (e instanceof FunctionError && e.code === 'RECORD_NOT_FOUND') return [];
    throw e;
  }
}
```

`mobile/src/lib/certificates.ts`:

```ts
import * as WebBrowser from 'expo-web-browser';
import { callFunction } from './functions';

/** The signed URL lives 5 minutes: always fetch a new one right before opening. */
export async function openCertificate(recordId: string): Promise<void> {
  const { url } = await callFunction<{ url: string }>('certificate-url', {
    method: 'GET',
    query: { record_id: recordId },
    auth: false,
  });
  await WebBrowser.openBrowserAsync(url);
}
```

`mobile/src/components/ScreenHeader.tsx`:

```tsx
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { colors, fonts } from '../theme';
import { Icon } from './Icon';

export function ScreenHeader({ title, onBack, dark }: { title?: string; onBack?: () => void; dark?: boolean }) {
  const router = useRouter();
  const { t } = useTranslation();
  const back = onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')));
  return (
    <View style={{ gap: 12 }}>
      <Pressable
        onPress={back}
        accessibilityRole="button"
        accessibilityLabel={t('common.back')}
        style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
          backgroundColor: dark ? 'transparent' : colors.bg, borderWidth: dark ? 1 : 0, borderColor: colors.navyLine }}
      >
        <Icon name="back" size={20} color={dark ? colors.white : colors.navy} />
      </Pressable>
      {title ? (
        <Text style={{ fontFamily: fonts.heading, fontSize: 24, lineHeight: 30, color: dark ? colors.white : colors.navy }}>{title}</Text>
      ) : null}
    </View>
  );
}
```

- [ ] **Step 4: Verify screen on `verify`** — in `mobile/src/app/(tabs)/verify.tsx`:
  - replace the `supabase.rpc('search_public_records', …)` call in `search()` with `verifyRecords(v)`; keep the `Result` union but make `found` carry `VerifyResult[]`; on a thrown error set `{ kind: 'error', message: errorMessage(e) }` and render that message in the red card (so `RATE_LIMITED` shows "Too many attempts…").
  - in the found card use `loc(r.title, r.record_id)` for the title, `formatDate(r.record_date)` for the date; when `r.cancelled_at` is set, show the card with the red border and the text `t('verify.cancelled', { date: formatDate(r.cancelled_at) })` instead of the green "found and valid" line.
  - add keys `verify.cancelled` (en: "Cancelled on {{date}}", ru: "Аннулирован {{date}}").

- [ ] **Step 5: Certificate download** — in `mobile/src/app/record/[recordId].tsx` replace the alert handler of the download button with:

```tsx
const [downloading, setDownloading] = useState(false);
const download = async () => {
  setDownloading(true);
  try {
    await openCertificate(recordId);
  } catch (e) {
    notify(t('record.downloadFailedTitle'), errorMessage(e));
  } finally {
    setDownloading(false);
  }
};
```

and show an `ActivityIndicator` (white) inside the button while `downloading`. Keys: `record.downloadFailedTitle` (en "Certificate", ru "Сертификат"). Remove the old "PDF is not generated in the demo" key.

- [ ] **Step 6: QR deep link route** — `mobile/src/app/r/[recordId].tsx`:

```tsx
import { Redirect, useLocalSearchParams } from 'expo-router';

/** Certificate QR codes encode {LINK_BASE}/r/{record_id}; open the record card. */
export default function RecordLink() {
  const { recordId } = useLocalSearchParams<{ recordId: string }>();
  return <Redirect href={{ pathname: '/record/[recordId]', params: { recordId } }} />;
}
```

In `mobile/app.json` set `"scheme": "gbr"`. (Expo Go uses its own `exp://…/--/r/<id>` URLs, which reach the same route.)

- [ ] **Step 7: Info screens**

`mobile/src/app/categories.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../components/ScreenHeader';
import { ErrorText } from '../components/ui';
import { evidenceLabel, formatMoney } from '../lib/applications';
import { loc, useAsync } from '../lib/records';
import { supabase } from '../lib/supabase';
import { colors, fonts, radii, shadow } from '../theme';

async function fetchCategories() {
  const [c, r] = await Promise.all([
    supabase.from('record_categories').select('id, slug, name, description, fee_individual, fee_organization, currency, min_witnesses').eq('active', true).order('slug'),
    supabase.from('category_requirements').select('category_id, evidence_type, min_count, required'),
  ]);
  if (c.error) throw c.error;
  if (r.error) throw r.error;
  return (c.data ?? []).map((cat) => ({ ...cat, reqs: (r.data ?? []).filter((x) => x.category_id === cat.id) }));
}

export default function CategoriesScreen() {
  const { t } = useTranslation();
  const { data, loading, error } = useAsync(fetchCategories, []);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
        <ScreenHeader title={t('categories.title')} />
        {loading && <ActivityIndicator color={colors.navy} />}
        <ErrorText>{error}</ErrorText>
        {data?.map((c) => (
          <View key={c.id} style={{ backgroundColor: colors.white, borderRadius: radii.cardLg, padding: 18, gap: 8, ...shadow }}>
            <Text style={{ fontFamily: fonts.heading, fontSize: 17, color: colors.navy }}>{loc(c.name, c.slug)}</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted }}>{loc(c.description)}</Text>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.navy }}>
              {t('categories.fee', { individual: formatMoney(c.fee_individual, c.currency), organization: formatMoney(c.fee_organization, c.currency) })}
            </Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.muted }}>
              {t('categories.requirements', {
                list: c.reqs.map((q) => `${q.min_count} × ${evidenceLabel(q.evidence_type)}${q.required ? '' : ` (${t('categories.optional')})`}`).join(', '),
                witnesses: c.min_witnesses,
              })}
            </Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
```

`mobile/src/app/rules.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../components/ScreenHeader';
import { ErrorText } from '../components/ui';
import { formatDate } from '../lib/i18n';
import { loc, useAsync } from '../lib/records';
import { supabase } from '../lib/supabase';
import { colors, fonts } from '../theme';

async function fetchRules() {
  const { data, error } = await supabase.from('rule_versions').select('version, body, published_at')
    .not('published_at', 'is', null).order('published_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

export default function RulesScreen() {
  const { t } = useTranslation();
  const { data, loading, error } = useAsync(fetchRules, []);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        <ScreenHeader title={t('rules.title')} />
        {loading && <ActivityIndicator color={colors.navy} />}
        <ErrorText>{error}</ErrorText>
        {data && (
          <>
            <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.muted }}>
              {t('rules.version', { version: data.version, date: formatDate(data.published_at) })}
            </Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 24, color: colors.navy }}>{loc(data.body)}</Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
```

`mobile/src/app/how-it-works.tsx`:

```tsx
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../components/ScreenHeader';
import { Button } from '../components/ui';
import { colors, fonts, radii, shadow } from '../theme';

const STEPS = ['account', 'application', 'evidence', 'witnesses', 'payment', 'review', 'certificate'] as const;

export default function HowItWorksScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        <ScreenHeader title={t('howItWorks.title')} />
        {STEPS.map((s, i) => (
          <View key={s} style={{ flexDirection: 'row', gap: 14, backgroundColor: colors.white, borderRadius: radii.card, padding: 16, ...shadow }}>
            <Text style={{ fontFamily: fonts.heading, fontSize: 18, color: colors.red, width: 26 }}>{i + 1}</Text>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: colors.navy }}>{t(`howItWorks.${s}.title`)}</Text>
              <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted }}>{t(`howItWorks.${s}.text`)}</Text>
            </View>
          </View>
        ))}
        <Button title={t('howItWorks.start')} kind="red" onPress={() => router.push('/(tabs)/cabinet')} height={54} />
      </ScrollView>
    </SafeAreaView>
  );
}
```

Keys to add (en / ru):
- `categories.title` "Record categories" / "Категории рекордов"; `categories.fee` "Fee: {{individual}} for individuals, {{organization}} for organizations" / "Сбор: {{individual}} для частных лиц, {{organization}} для организаций"; `categories.requirements` "Evidence: {{list}}. Witnesses: {{witnesses}}." / "Доказательства: {{list}}. Свидетелей: {{witnesses}}."; `categories.optional` "optional" / "по желанию".
- `rules.title` "GBR Rules" / "Правила GBR"; `rules.version` "Version {{version}} · {{date}}" / "Версия {{version}} · {{date}}".
- `howItWorks.title` "How it works" / "Как это работает"; `howItWorks.start` "Start an application" / "Подать заявку"; for each step `howItWorks.<step>.title` and `.text`:
  - account — "Create an account" / "Создайте кабинет"; "Sign up with your e-mail. Your name will appear in the registry." / "Зарегистрируйтесь по e-mail. Ваше имя появится в реестре."
  - application — "Describe the record" / "Опишите рекорд"; "13 short steps: type, title, result, date and place. The draft saves itself." / "13 коротких шагов: тип, название, результат, дата и место. Черновик сохраняется сам."
  - evidence — "Upload evidence" / "Загрузите доказательства"; "Unedited video, photos and the judges' protocol. Large files resume after a broken connection." / "Видео без монтажа, фото и протокол судей. Большие файлы докачиваются после обрыва связи."
  - witnesses — "Invite witnesses" / "Пригласите свидетелей"; "Each witness gets a personal link and confirms what they saw." / "Каждый свидетель получает личную ссылку и подтверждает, что видел."
  - payment — "Pay the fee" / "Оплатите сбор"; "Secure card payment through Stripe." / "Безопасная оплата картой через Stripe."
  - review — "Expert review" / "Проверка экспертом"; "An automatic check, then a GBR expert reviews the case and may ask for more evidence." / "Сначала автоматическая проверка, затем эксперт GBR изучает заявку и может запросить доказательства."
  - certificate — "Certificate" / "Сертификат"; "Approved records get a Record ID and a signed PDF certificate with a QR code." / "Одобренный рекорд получает Record ID и подписанный PDF-сертификат с QR-кодом."

- [ ] **Step 8: Links on Главная** — in `mobile/src/app/(tabs)/index.tsx`, below the "Set a record?" card add a row of three text links (`flexDirection: 'row', flexWrap: 'wrap', gap: 16`, Manrope 600 14 px, red) to `/categories`, `/how-it-works`, `/rules` with keys `home.categories` "Categories" / "Категории", `home.howItWorks` "How it works" / "Как это работает", `home.rules` "Rules" / "Правила".

- [ ] **Step 9: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS (4 new).

Manual (needs `npm run fn:serve`): on Expo web search `GBR-WR-2026-KZ-000001` → green card; search `zzz` → "not found"; open a demo record → «Скачать сертификат» opens the PDF only for records issued through `decide` (demo seed records have no PDF → "The certificate is not ready yet." — expected); open `/r/GBR-WR-2026-KZ-000001` → record card; the three info screens render.

- [ ] **Step 10: Commit**

```bash
git add mobile && git commit -m "feat(mobile): verify and certificate download via edge functions, QR deep link, info screens"
```

---
### Task 3: Offline-safe autosave for drafts

**Files:**
- Create: `mobile/src/lib/draftSaver.ts`, `mobile/src/lib/__tests__/draftSaver.test.ts`
- Modify: `mobile/src/app/application/[id]/wizard/[step].tsx` (use `DraftSaver` instead of the inline timer/flush), locale files

**Interfaces:**
- Consumes: `AppPatch` (`components/wizard/context.ts`), `supabase`.
- Produces:
  - `type SaveState = 'saved' | 'saving' | 'offline' | 'error'`
  - `class DraftSaver` — `constructor(appId: string, deps?: Partial<DraftSaverDeps>)`; `patch(p: AppPatch): void` (merge, persist outbox, debounce 2000 ms); `flush(): Promise<boolean>` (true when nothing is pending afterwards); `restore(): Promise<void>` (load a persisted outbox and flush it); `subscribe(fn: (s: SaveState, error: string | null) => void): () => void`; `dispose(): void`.
  - `interface DraftSaverDeps { save(appId: string, patch: AppPatch): Promise<{ error: { message: string; code?: string } | null }>; storage: { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void>; removeItem(k: string): Promise<void> }; isOnline(): Promise<boolean>; onOnline(fn: () => void): () => void; debounceMs: number; retryMs: number }` — defaults: supabase update, AsyncStorage, `@react-native-community/netinfo`, 2000, 10000.
  - Outbox key: `gbr.draft-outbox.<appId>`.

- [ ] **Step 1: Install NetInfo**

```bash
cd mobile && npx expo install @react-native-community/netinfo || true && npm install
```

- [ ] **Step 2: Write the failing test** — `mobile/src/lib/__tests__/draftSaver.test.ts`:

```ts
import { DraftSaver, type DraftSaverDeps, type SaveState } from '../draftSaver';

jest.mock('../supabase', () => ({ supabase: {} }));

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: async (k: string) => m.get(k) ?? null,
    setItem: async (k: string, v: string) => void m.set(k, v),
    removeItem: async (k: string) => void m.delete(k),
  };
}

function setup(over: Partial<DraftSaverDeps> = {}) {
  const storage = memoryStorage();
  const saves: Record<string, unknown>[] = [];
  let online = true;
  let wake: (() => void) | null = null;
  const deps: DraftSaverDeps = {
    save: async (_id, p) => { saves.push(p); return { error: null }; },
    storage,
    isOnline: async () => online,
    onOnline: (fn) => { wake = fn; return () => { wake = null; }; },
    debounceMs: 2000,
    retryMs: 10000,
    ...over,
  };
  const saver = new DraftSaver('app-1', deps);
  const states: SaveState[] = [];
  saver.subscribe((s) => states.push(s));
  return { saver, saves, storage, states, goOffline: () => { online = false; }, goOnline: () => { online = true; wake?.(); } };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('debounces patches into one save after 2 s', async () => {
  const { saver, saves, states } = setup();
  saver.patch({ title: 'A' });
  saver.patch({ title: 'AB', city: 'Astana' });
  expect(saves).toHaveLength(0);
  await jest.advanceTimersByTimeAsync(2000);
  expect(saves).toEqual([{ title: 'AB', city: 'Astana' }]);
  expect(states.at(-1)).toBe('saved');
});

test('pending edits are persisted until saved', async () => {
  const { saver, storage } = setup();
  saver.patch({ title: 'A' });
  await Promise.resolve();
  expect(JSON.parse(storage.m.get('gbr.draft-outbox.app-1')!)).toEqual({ title: 'A' });
  await saver.flush();
  expect(storage.m.has('gbr.draft-outbox.app-1')).toBe(false);
});

test('offline: keeps the outbox and retries when back online', async () => {
  const { saver, saves, states, goOffline, goOnline } = setup();
  goOffline();
  saver.patch({ title: 'offline edit' });
  await jest.advanceTimersByTimeAsync(2000);
  expect(saves).toHaveLength(0);
  expect(states.at(-1)).toBe('offline');
  goOnline();
  await jest.advanceTimersByTimeAsync(0);
  expect(saves).toEqual([{ title: 'offline edit' }]);
  expect(states.at(-1)).toBe('saved');
});

test('network error from the save is treated as offline and retried on the timer', async () => {
  let fail = true;
  const { saver, saves, states } = setup({
    save: async (_id, p) => {
      if (fail) return { error: { message: 'TypeError: Network request failed' } };
      saves.push(p);
      return { error: null };
    },
  });
  saver.patch({ title: 'x' });
  await jest.advanceTimersByTimeAsync(2000);
  expect(states.at(-1)).toBe('offline');
  fail = false;
  await jest.advanceTimersByTimeAsync(10000);
  expect(saves).toEqual([{ title: 'x' }]);
});

test('server error is an error state and keeps the edits', async () => {
  const { saver, states } = setup({ save: async () => ({ error: { message: 'new row violates row-level security', code: '42501' } }) });
  saver.patch({ title: 'x' });
  expect(await saver.flush()).toBe(false);
  expect(states.at(-1)).toBe('error');
});

test('restore flushes an outbox left by a previous session', async () => {
  const { saver, saves, storage } = setup();
  storage.m.set('gbr.draft-outbox.app-1', JSON.stringify({ venue: 'Barys Arena' }));
  await saver.restore();
  expect(saves).toEqual([{ venue: 'Barys Arena' }]);
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `cd mobile && npx jest draftSaver`
Expected: FAIL — `Cannot find module '../draftSaver'`.

- [ ] **Step 4: Implement** — `mobile/src/lib/draftSaver.ts`:

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import type { AppPatch } from '../components/wizard/context';
import { supabase } from './supabase';

export type SaveState = 'saved' | 'saving' | 'offline' | 'error';

export interface DraftSaverDeps {
  save(appId: string, patch: AppPatch): Promise<{ error: { message: string; code?: string } | null }>;
  storage: { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void>; removeItem(k: string): Promise<void> };
  isOnline(): Promise<boolean>;
  onOnline(fn: () => void): () => void;
  debounceMs: number;
  retryMs: number;
}

const defaultDeps = (): DraftSaverDeps => ({
  save: async (appId, patch) => {
    const { error } = await supabase.from('applications').update(patch).eq('id', appId);
    return { error: error ? { message: error.message, code: error.code } : null };
  },
  storage: AsyncStorage,
  isOnline: async () => (await NetInfo.fetch()).isConnected !== false,
  onOnline: (fn) => NetInfo.addEventListener((s) => { if (s.isConnected) fn(); }),
  debounceMs: 2000,
  retryMs: 10000,
});

const isNetworkError = (message: string) => /network|fetch|timed? ?out|connection/i.test(message);

/** Debounced autosave for one draft. Edits are written to a persisted outbox first, so nothing is lost offline. */
export class DraftSaver {
  private deps: DraftSaverDeps;
  private pending: AppPatch = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<(s: SaveState, error: string | null) => void>();
  private unsubscribeOnline: () => void;
  private inFlight: Promise<boolean> | null = null;
  private key: string;

  constructor(private appId: string, deps: Partial<DraftSaverDeps> = {}) {
    this.deps = { ...defaultDeps(), ...deps };
    this.key = `gbr.draft-outbox.${appId}`;
    this.unsubscribeOnline = this.deps.onOnline(() => { if (this.hasPending()) void this.flush(); });
  }

  subscribe(fn: (s: SaveState, error: string | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(s: SaveState, error: string | null = null) {
    for (const fn of this.listeners) fn(s, error);
  }

  private hasPending() {
    return Object.keys(this.pending).length > 0;
  }

  private async persist() {
    if (this.hasPending()) await this.deps.storage.setItem(this.key, JSON.stringify(this.pending)).catch(() => {});
    else await this.deps.storage.removeItem(this.key).catch(() => {});
  }

  patch(p: AppPatch): void {
    this.pending = { ...this.pending, ...p };
    this.emit('saving');
    void this.persist();
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, this.deps.debounceMs);
  }

  async restore(): Promise<void> {
    const raw = await this.deps.storage.getItem(this.key).catch(() => null);
    if (!raw) return;
    try {
      this.pending = { ...(JSON.parse(raw) as AppPatch), ...this.pending };
    } catch {
      return;
    }
    await this.flush();
  }

  async flush(): Promise<boolean> {
    if (this.inFlight) await this.inFlight;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.hasPending()) { this.emit('saved'); return true; }
    this.inFlight = this.doFlush();
    try {
      return await this.inFlight;
    } finally {
      this.inFlight = null;
    }
  }

  private async doFlush(): Promise<boolean> {
    if (!(await this.deps.isOnline())) {
      this.emit('offline');
      return false;
    }
    const sending = this.pending;
    this.pending = {};
    this.emit('saving');
    const { error } = await this.deps.save(this.appId, sending);
    if (error) {
      this.pending = { ...sending, ...this.pending };
      await this.persist();
      if (isNetworkError(error.message)) {
        this.emit('offline');
        this.scheduleRetry();
      } else {
        this.emit('error', error.message);
      }
      return false;
    }
    await this.persist();
    this.emit(this.hasPending() ? 'saving' : 'saved');
    return !this.hasPending();
  }

  private scheduleRetry() {
    if (this.retry) clearTimeout(this.retry);
    this.retry = setTimeout(() => { this.retry = null; if (this.hasPending()) void this.flush(); }, this.deps.retryMs);
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.retry) clearTimeout(this.retry);
    this.unsubscribeOnline();
    this.listeners.clear();
  }
}
```

- [ ] **Step 5: Use it in the wizard** — in `mobile/src/app/application/[id]/wizard/[step].tsx`:
  - delete the `pending`/`timer` refs and the inline `flush`/`patch` implementations;
  - create one saver per draft: `const saver = useMemo(() => new DraftSaver(id), [id]);` with `useEffect(() => { const off = saver.subscribe((s, e) => { setSaveState(s); setSaveError(e ? errorMessage({ message: e }) : null); }); saver.restore(); return () => { void saver.flush(); off(); saver.dispose(); }; }, [saver]);`
  - `patch = (p) => { setApp((a) => (a ? { ...a, ...p } as Application : a)); saver.patch(p); }`; `flush = () => saver.flush()`;
  - `next()` must not block on offline: if `await saver.flush()` returns false and the state is `'offline'`, still navigate (the outbox will sync); block only on `'error'`;
  - the header indicator handles four states: saved → `t('common.saved')` (success colour), saving → `t('common.saving')` (muted), offline → `t('wizard.offline')` (warning colour), error → `t('common.notSaved')` (red). Keys: `wizard.offline` en "Offline — will sync", ru "Нет сети — сохраним позже".
  - The `SaveState` type now comes from `lib/draftSaver`.

- [ ] **Step 6: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS (6 new).

Manual: Expo web → open a draft → type a title → after ~2 s "Saved". DevTools → Network → Offline → edit → "Offline — will sync" → back online → "Saved"; reload the page → the edit is in the database.

- [ ] **Step 7: Commit**

```bash
git add mobile && git commit -m "feat(mobile): offline-safe draft autosave with a persisted outbox"
```

---
### Task 4: Real pre-check and submission

**Files:**
- Create: `mobile/src/lib/precheck.ts`, `mobile/src/lib/__tests__/precheck.test.ts`
- Modify: `mobile/src/components/wizard/steps.tsx` (`Checklist`, `ReviewStep`, `SubmitStep`), locale files
- Delete: `mobile/src/lib/readiness.ts`

**Interfaces:**
- Consumes: `callFunction`, `FunctionError` (Task 0); `errorMessage`, i18n, `evidenceLabel` (Task 1); the `precheck` function contract (Plan 2 Task 4: `POST {application_id, mode: 'dry_run' | 'submit'}`; dry run → `PrecheckResult`; submit → `{status: 'under_review', application_number, result}` or `422 {error: 'INCOMPLETE', result}`).
- Produces:
  - `interface PrecheckItem { id: string; step: number; ok: boolean; blocking: boolean; detail?: string }`, `interface PrecheckResult { ready: boolean; readiness: number; items: PrecheckItem[] }`
  - `runPrecheck(appId: string): Promise<PrecheckResult>`
  - `submitApplication(appId: string): Promise<{ ok: true; applicationNumber: string } | { ok: false; result: PrecheckResult }>` — `INCOMPLETE` is returned as `{ ok: false, result }`, every other error is thrown.
  - `itemLabel(item: PrecheckItem): string`

- [ ] **Step 1: Write the failing test** — `mobile/src/lib/__tests__/precheck.test.ts`:

```ts
jest.mock('../supabase', () => ({ supabase: {} }));
import i18n from '../i18n';
import { FunctionError } from '../functions';
import { itemLabel, runPrecheck, submitApplication, type PrecheckResult } from '../precheck';

const callFunction = jest.fn();
jest.mock('../functions', () => {
  const actual = jest.requireActual('../functions');
  return { ...actual, callFunction: (...a: unknown[]) => callFunction(...a) };
});

const result: PrecheckResult = {
  ready: false,
  readiness: 80,
  items: [{ id: 'evidence:photo', step: 8, ok: false, blocking: true, detail: '1/2' }],
};

beforeAll(() => i18n.changeLanguage('en'));

test('dry run', async () => {
  callFunction.mockResolvedValue(result);
  expect(await runPrecheck('app')).toEqual(result);
  expect(callFunction).toHaveBeenCalledWith('precheck', { body: { application_id: 'app', mode: 'dry_run' } });
});

test('submit success and INCOMPLETE', async () => {
  callFunction.mockResolvedValueOnce({ status: 'under_review', application_number: 'APP-2026-000015', result });
  expect(await submitApplication('app')).toEqual({ ok: true, applicationNumber: 'APP-2026-000015' });
  callFunction.mockRejectedValueOnce(new FunctionError(422, 'INCOMPLETE', 'x', { error: 'INCOMPLETE', result }));
  expect(await submitApplication('app')).toEqual({ ok: false, result });
  callFunction.mockRejectedValueOnce(new FunctionError(409, 'NOT_DRAFT', 'x'));
  await expect(submitApplication('app')).rejects.toMatchObject({ code: 'NOT_DRAFT' });
});

test('labels for every item kind', () => {
  expect(itemLabel({ id: 'field:title', step: 3, ok: false, blocking: true })).toBe(i18n.t('precheck.field.title'));
  expect(itemLabel({ id: 'category_active', step: 2, ok: false, blocking: true })).toBe(i18n.t('precheck.category_active'));
  expect(itemLabel({ id: 'evidence:photo', step: 8, ok: false, blocking: true, detail: '1/2' }))
    .toBe(i18n.t('precheck.evidence', { type: i18n.t('evidence.photo'), detail: '1/2' }));
  expect(itemLabel({ id: 'witnesses', step: 9, ok: true, blocking: true, detail: '2/2' })).toBe(i18n.t('precheck.witnesses', { detail: '2/2' }));
  expect(itemLabel({ id: 'payment', step: 12, ok: false, blocking: true, detail: 'pending' }))
    .toBe(i18n.t('precheck.payment', { status: i18n.t('precheck.paymentStatus.pending') }));
  expect(itemLabel({ id: 'duplicates', step: 3, ok: false, blocking: false, detail: 'APP-2026-000001' }))
    .toBe(i18n.t('precheck.duplicates', { numbers: 'APP-2026-000001' }));
  expect(itemLabel({ id: 'unknown_future_item', step: 1, ok: false, blocking: true })).toBe('unknown_future_item');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd mobile && npx jest precheck`
Expected: FAIL — `Cannot find module '../precheck'`.

- [ ] **Step 3: Implement** — `mobile/src/lib/precheck.ts`:

```ts
import { evidenceLabel } from './applications';
import { callFunction, FunctionError } from './functions';
import i18n from './i18n';

export interface PrecheckItem {
  id: string;
  step: number;
  ok: boolean;
  blocking: boolean;
  detail?: string;
}

export interface PrecheckResult {
  ready: boolean;
  readiness: number;
  items: PrecheckItem[];
}

export const runPrecheck = (appId: string) =>
  callFunction<PrecheckResult>('precheck', { body: { application_id: appId, mode: 'dry_run' } });

export async function submitApplication(
  appId: string,
): Promise<{ ok: true; applicationNumber: string } | { ok: false; result: PrecheckResult }> {
  try {
    const out = await callFunction<{ application_number: string }>('precheck', { body: { application_id: appId, mode: 'submit' } });
    return { ok: true, applicationNumber: out.application_number };
  } catch (e) {
    if (e instanceof FunctionError && e.code === 'INCOMPLETE') return { ok: false, result: e.body.result as PrecheckResult };
    throw e;
  }
}

export function itemLabel(item: PrecheckItem): string {
  const t = i18n.t.bind(i18n);
  if (item.id.startsWith('field:')) return t(`precheck.field.${item.id.slice(6)}`);
  if (item.id.startsWith('evidence:')) {
    return t('precheck.evidence', { type: evidenceLabel(item.id.slice(9) as never), detail: item.detail ?? '' });
  }
  switch (item.id) {
    case 'category_active':
    case 'rules':
    case 'declaration':
      return t(`precheck.${item.id}`);
    case 'witnesses':
      return t('precheck.witnesses', { detail: item.detail ?? '' });
    case 'payment':
      return t('precheck.payment', { status: t(`precheck.paymentStatus.${item.detail ?? 'none'}`) });
    case 'duplicates':
      return item.ok ? t('precheck.noDuplicates') : t('precheck.duplicates', { numbers: item.detail ?? '' });
    default:
      return item.id;
  }
}
```

Keys (en / ru):
- `precheck.field.category_id` "Record type chosen" / "Выбран тип рекорда"; `.title` "Title" / "Указано название"; `.description` "Description" / "Добавлено описание"; `.measurement_value` "Result value" / "Указано значение результата"; `.measurement_unit` "Result unit" / "Указана единица"; `.record_date` "Date of the attempt" / "Указана дата"; `.city` "City" / "Указан город"; `.country_code` "Country" / "Указана страна"
- `precheck.category_active` "The record type is accepting applications" / "Тип рекорда принимает заявки"
- `precheck.evidence` "{{type}}: {{detail}}" / "{{type}}: {{detail}}"
- `precheck.witnesses` "Witnesses: {{detail}}" / "Свидетели: {{detail}}"
- `precheck.rules` "Current GBR Rules accepted" / "Приняты действующие Правила GBR"
- `precheck.declaration` "Declaration confirmed" / "Подтверждена декларация"
- `precheck.payment` "Fee: {{status}}" / "Сбор: {{status}}"; `precheck.paymentStatus.none` "not paid" / "не оплачен"; `.pending` "awaiting confirmation" / "ожидает подтверждения"; `.paid` "paid" / "оплачен"; `.failed` "payment failed" / "оплата не прошла"; `.refunded` "refunded" / "возвращён"
- `precheck.duplicates` "Possible duplicate of {{numbers}} — you can still submit" / "Возможный дубликат заявки {{numbers}} — подать всё равно можно"; `precheck.noDuplicates` "No duplicate applications" / "Похожих заявок нет"
- `precheck.readiness` "Ready: {{percent}}%" / "Готовность: {{percent}}%"; `precheck.fix` "Fix →" / "Исправить →"; `precheck.checking` "Checking…" / "Проверяем…"
- `wizard.submitted` "Application {{number}} submitted" / "Заявка {{number}} подана"

- [ ] **Step 4: Rebuild the checklist** — in `mobile/src/components/wizard/steps.tsx`:
  - replace `computeReadiness` with `runPrecheck(app.id)`; the checklist shows `t('precheck.readiness', { percent: result.readiness })` above the list and one row per item: ok → success colours and ✓; blocking and not ok → warning colours, `!` and `t('precheck.fix')` linking to `goto(item.step)`; non-blocking and not ok (duplicates) → neutral `colors.bg` with ⓘ and no fix link;
  - re-run the dry run whenever the step mounts (after `flush()` so pending edits are saved first: `useEffect(() => { flush().then(() => runPrecheck(app.id)).then(setResult).catch((e) => setError(errorMessage(e))); }, [app.id])`);
  - `SubmitStep`: the button is enabled only when `result.ready`; on press: `flush()`, then `submitApplication(app.id)`; on `{ ok: false, result }` show the fresh checklist; on success `router.replace({ pathname: '/application/[id]/status', params: { id: app.id } })`; thrown errors → `errorMessage(e)`; remove the demo info text and add `wizard.submitHint` en "After submission the application goes through an automatic check and then to a GBR expert. It can no longer be edited." / ru "После подачи заявка проходит автоматическую проверку и попадает к эксперту GBR. Редактировать её будет нельзя.";
  - delete `mobile/src/lib/readiness.ts` and the `demo_submit` usage; `lib/demo.ts` keeps only `demo_pay` (removed in Task 7) and `demo_decide`.

- [ ] **Step 5: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS (3 new).

Manual (needs `npm run fn:serve`): a new draft → step 10 shows the server checklist with readiness < 100 % and working "Fix →" links; a complete draft (fill every step; payment can't be completed until Task 7 — check that the payment row says "not paid" and Submit stays disabled).

- [ ] **Step 6: Commit**

```bash
git add mobile && git commit -m "feat(mobile): server-side pre-check and submission"
```

---
### Task 5: Resumable evidence upload (TUS), device SHA-256 and `evidence-finalize`

**Files:**
- Create: `mobile/src/lib/upload/{source,openSource,openSource.native,sha256,tus,mime,evidence}.ts`, `mobile/src/lib/__tests__/{fakeTus,sha256,tus,evidence}.test.ts` (`fakeTus.test.ts` holds the shared fake server plus one self-test), `mobile/src/components/EvidenceUploader.tsx`
- Modify: `mobile/src/components/wizard/steps.tsx` (step 8 renders `EvidenceUploader`), locale files
- Delete: `mobile/src/components/wizard/EvidenceStep.tsx`

**Interfaces:**
- Consumes: `callFunction` (Task 0), `errorMessage`, `evidenceLabel` (Task 1), `supabase`, the `evidence-finalize` contract (`POST {evidence_file_id, storage_path, sha256}` → `{version_id, version, verified}`; path `{application_id}/{evidence_file_id}/{uuid}-{file_name}`), Supabase Storage TUS endpoint `/storage/v1/upload/resumable` (6 MiB chunks).
- Produces:
  - `interface ChunkSource { size: number; read(offset: number, length: number): Promise<Uint8Array>; close(): void }`, `memorySource(bytes: Uint8Array): ChunkSource`, `openSource(uri: string): Promise<ChunkSource>` (native: `expo-file-system` `File.open()`; web: `Blob.slice`).
  - `hashSource(src: ChunkSource, opts?: { chunkSize?: number; onProgress?: (fraction: number) => void; signal?: AbortSignal }): Promise<string>` (lowercase hex SHA-256).
  - `TUS_CHUNK = 6 * 1024 * 1024`; `interface TusStore { get(fp: string): Promise<string | null>; set(fp: string, url: string): Promise<void>; remove(fp: string): Promise<void> }`; `asyncStorageTusStore: TusStore` (keys `gbr.tus.<fp>`); `type FetchLike`; `tusUpload(opts: TusUploadOptions): Promise<void>`; aborting throws `Error('ABORTED')`.
  - `ALLOWED_MIME_TYPES`, `MAX_BYTES = 5368709120`, `guessMime(name: string): string | null`, `safeName(name: string): string`.
  - `uploadEvidence(args: UploadArgs, deps?: Partial<EvidenceDeps>): Promise<{ fileId: string; versionId: string; verified: boolean }>` with `UploadArgs = { appId: string; evidenceType: EvidenceType; uri: string; name: string; mime: string | null; onProgress?: (p: { phase: 'hashing' | 'uploading' | 'verifying'; fraction: number }) => void; signal?: AbortSignal }`. Errors: `Error('UNSUPPORTED_MEDIA_TYPE' | 'FILE_TOO_LARGE' | 'ABORTED')`, `FunctionError` from finalize, `Error('UPLOAD_FAILED')` for TUS failures. A retry of the same file (same app, size and hash) reuses the evidence row, the object name and the TUS upload, and skips the upload when it already completed.
  - `<EvidenceUploader appId categoryId editable onChanged? />`.

- [ ] **Step 1: Install**

```bash
cd mobile
npm install @noble/hashes
npx expo install expo-file-system expo-document-picker || true
npm install
```

- [ ] **Step 2: Shared fake TUS server** — `mobile/src/lib/__tests__/fakeTus.test.ts`:

```ts
import type { FetchLike } from '../upload/tus';

export function fakeTusServer() {
  const uploads = new Map<string, { length: number; offset: number; data: Uint8Array; metadata: string }>();
  const calls: string[] = [];
  let n = 0;
  let failNextPatch = false;
  const res = (status: number, headers: Record<string, string> = {}) => ({
    status,
    headers: { get: (k: string) => headers[k] ?? null },
    text: async () => '',
  });
  const fetchFn: FetchLike = async (url, init) => {
    calls.push(`${init.method} ${url}`);
    if (init.method === 'POST') {
      const id = `u${++n}`;
      const length = Number(init.headers['Upload-Length']);
      uploads.set(id, { length, offset: 0, data: new Uint8Array(length), metadata: init.headers['Upload-Metadata'] });
      // Supabase may answer with its internal host; the client must keep its own origin
      return res(201, { Location: `http://127.0.0.1:54321/storage/v1/upload/resumable/${id}` });
    }
    const u = uploads.get(url.split('/').pop()!);
    if (!u) return res(404);
    if (init.method === 'HEAD') return res(200, { 'Upload-Offset': String(u.offset), 'Upload-Length': String(u.length) });
    if (init.method === 'PATCH') {
      if (failNextPatch) {
        failNextPatch = false;
        throw new TypeError('Network request failed');
      }
      if (Number(init.headers['Upload-Offset']) !== u.offset) return res(409);
      u.data.set(init.body!, u.offset);
      u.offset += init.body!.length;
      return res(204, { 'Upload-Offset': String(u.offset) });
    }
    return res(405);
  };
  return { fetchFn, uploads, calls, failNextPatch: () => { failNextPatch = true; } };
}

test('fake server accepts a single-chunk upload', async () => {
  const s = fakeTusServer();
  const created = await s.fetchFn('http://x/storage/v1/upload/resumable', { method: 'POST', headers: { 'Upload-Length': '3', 'Upload-Metadata': '' } });
  expect(created.status).toBe(201);
  const patched = await s.fetchFn('http://x/storage/v1/upload/resumable/u1', { method: 'PATCH', headers: { 'Upload-Offset': '0' }, body: new Uint8Array([1, 2, 3]) });
  expect(patched.status).toBe(204);
  expect(Array.from(s.uploads.get('u1')!.data)).toEqual([1, 2, 3]);
});
```

- [ ] **Step 3: Write the failing tests**

`mobile/src/lib/__tests__/sha256.test.ts`:

```ts
import { hashSource } from '../upload/sha256';
import { memorySource } from '../upload/source';

const enc = (s: string) => new TextEncoder().encode(s);

test('known vector', async () => {
  expect(await hashSource(memorySource(enc('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('chunked hashing equals one-shot and reports progress', async () => {
  const data = enc('GBR every record is a history '.repeat(100));
  const fractions: number[] = [];
  const chunked = await hashSource(memorySource(data), { chunkSize: 7, onProgress: (f) => fractions.push(f) });
  expect(chunked).toBe(await hashSource(memorySource(data)));
  expect(fractions.at(-1)).toBe(1);
});

test('abort stops hashing', async () => {
  const ac = new AbortController();
  ac.abort();
  await expect(hashSource(memorySource(enc('abc')), { signal: ac.signal })).rejects.toThrow('ABORTED');
});
```

`mobile/src/lib/__tests__/tus.test.ts`:

```ts
import { memorySource } from '../upload/source';
import { encodeMetadata, tusUpload, type TusStore } from '../upload/tus';
import { fakeTusServer } from './fakeTus.test';

function memoryStore(): TusStore & { m: Map<string, string> } {
  const m = new Map<string, string>();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v), remove: async (k) => void m.delete(k) };
}

const ENDPOINT = 'http://192.168.1.76:54321/storage/v1/upload/resumable';
const bytes = new Uint8Array(Array.from({ length: 10 }, (_, i) => i + 1));
const base = (s: ReturnType<typeof fakeTusServer>, store: TusStore) => ({
  endpoint: ENDPOINT,
  headers: { Authorization: 'Bearer t' },
  metadata: { bucketName: 'evidence', objectName: 'app/file/uuid-a.mp4', contentType: 'video/mp4' },
  source: memorySource(bytes),
  fingerprint: 'fp1',
  store,
  chunkSize: 4,
  fetchFn: s.fetchFn,
  retryDelays: [0],
});

test('uploads every chunk on the client origin and clears the store', async () => {
  const s = fakeTusServer();
  const store = memoryStore();
  const progress: number[] = [];
  await tusUpload({ ...base(s, store), onProgress: (sent) => progress.push(sent) });
  expect(Array.from(s.uploads.get('u1')!.data)).toEqual(Array.from(bytes));
  expect(progress).toEqual([4, 8, 10]);
  expect(s.calls.filter((c) => c.startsWith('PATCH')).every((c) => c.includes('192.168.1.76'))).toBe(true);
  expect(store.m.size).toBe(0);
});

test('metadata is base64 of UTF-8', () => {
  expect(encodeMetadata({ objectName: 'a/б.mp4' })).toBe('objectName YS/QsS5tcDQ=');
});

test('abort then resume continues from the server offset with one POST', async () => {
  const s = fakeTusServer();
  const store = memoryStore();
  const ac = new AbortController();
  await expect(tusUpload({ ...base(s, store), signal: ac.signal, onProgress: (sent) => { if (sent >= 4) ac.abort(); } }))
    .rejects.toThrow('ABORTED');
  expect(store.m.get('fp1')).toContain('/u1');
  await tusUpload(base(s, store));
  expect(s.calls.filter((c) => c.startsWith('POST'))).toHaveLength(1);
  expect(s.calls.some((c) => c.startsWith('HEAD'))).toBe(true);
  expect(Array.from(s.uploads.get('u1')!.data)).toEqual(Array.from(bytes));
});

test('a network error during PATCH is retried', async () => {
  const s = fakeTusServer();
  s.failNextPatch();
  await tusUpload(base(s, memoryStore()));
  expect(s.uploads.get('u1')!.offset).toBe(10);
});

test('a stale stored URL starts a new upload', async () => {
  const s = fakeTusServer();
  const store = memoryStore();
  store.m.set('fp1', `${ENDPOINT}/missing`);
  await tusUpload(base(s, store));
  expect(s.uploads.get('u1')!.offset).toBe(10);
});
```

`mobile/src/lib/__tests__/evidence.test.ts`:

```ts
import { FunctionError } from '../functions';
import { memorySource } from '../upload/source';
import { uploadEvidence, type EvidenceDeps } from '../upload/evidence';
import { fakeTusServer } from './fakeTus.test';

jest.mock('../supabase', () => ({ supabase: {} }));

function setup(over: Partial<EvidenceDeps> = {}) {
  const server = fakeTusServer();
  const kv = new Map<string, string>();
  const inserted: Record<string, unknown>[] = [];
  const finalized: Record<string, unknown>[] = [];
  let id = 0;
  const deps: Partial<EvidenceDeps> = {
    openSource: async () => memorySource(new TextEncoder().encode('video-bytes')),
    insertFile: async (row) => { inserted.push(row); return { error: null }; },
    finalize: async (body) => { finalized.push(body); return { version_id: 'v1', version: 1, verified: true }; },
    storage: { getItem: async (k) => kv.get(k) ?? null, setItem: async (k, v) => void kv.set(k, v), removeItem: async (k) => void kv.delete(k) },
    tusEndpoint: () => 'http://192.168.1.76:54321/storage/v1/upload/resumable',
    authHeaders: async () => ({ Authorization: 'Bearer t', apikey: 'anon' }),
    uuid: () => `00000000-0000-4000-8000-00000000000${++id}`,
    fetchFn: server.fetchFn,
    chunkSize: 4,
    ...over,
  };
  return { server, kv, inserted, finalized, deps };
}

const args = { appId: 'app-1', evidenceType: 'video' as const, uri: 'file:///a.mp4', name: 'попытка 1.mp4', mime: 'video/mp4' };

test('hash → evidence row → TUS → finalize', async () => {
  const s = setup();
  const phases: string[] = [];
  const out = await uploadEvidence({ ...args, onProgress: (p) => phases.push(p.phase) }, s.deps);
  expect(out).toEqual({ fileId: '00000000-0000-4000-8000-000000000001', versionId: 'v1', verified: true });
  expect(s.inserted).toEqual([{ id: out.fileId, application_id: 'app-1', evidence_type: 'video', title: 'попытка 1.mp4' }]);
  const path = String(s.finalized[0].storage_path);
  expect(path).toMatch(/^app-1\/00000000-0000-4000-8000-000000000001\/00000000-0000-4000-8000-000000000002-________1\.mp4$/);
  expect(s.finalized[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(new Set(phases)).toEqual(new Set(['hashing', 'uploading', 'verifying']));
  expect(s.kv.size).toBe(0);
});

test('unsupported type and size are rejected before any network call', async () => {
  const s = setup();
  await expect(uploadEvidence({ ...args, mime: 'application/zip' }, s.deps)).rejects.toThrow('UNSUPPORTED_MEDIA_TYPE');
  expect(s.inserted).toHaveLength(0);
  const big = setup({ openSource: async () => ({ size: 5368709121, read: async () => new Uint8Array(), close: () => {} }) });
  await expect(uploadEvidence(args, big.deps)).rejects.toThrow('FILE_TOO_LARGE');
});

test('finalize failure then retry reuses the row and skips the upload', async () => {
  let fail = true;
  const s = setup({
    finalize: async (body) => {
      if (fail) throw new FunctionError(0, 'NETWORK', 'down');
      s.finalized.push(body);
      return { version_id: 'v1', version: 1, verified: true };
    },
  });
  await expect(uploadEvidence(args, s.deps)).rejects.toMatchObject({ code: 'NETWORK' });
  const postsBefore = s.server.calls.filter((c) => c.startsWith('POST')).length;
  fail = false;
  const out = await uploadEvidence(args, s.deps);
  expect(s.inserted).toHaveLength(1);
  expect(out.fileId).toBe('00000000-0000-4000-8000-000000000001');
  expect(s.server.calls.filter((c) => c.startsWith('POST')).length).toBe(postsBefore);
});
```

- [ ] **Step 4: Run to verify they fail**

Run: `cd mobile && npx jest sha256 tus evidence fakeTus`
Expected: FAIL — modules under `../upload/` not found.

- [ ] **Step 5: Implement the upload library**

`mobile/src/lib/upload/source.ts`:

```ts
export interface ChunkSource {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
  close(): void;
}

export function memorySource(bytes: Uint8Array): ChunkSource {
  return {
    size: bytes.length,
    read: async (offset, length) => bytes.slice(offset, Math.min(offset + length, bytes.length)),
    close: () => {},
  };
}
```

`mobile/src/lib/upload/openSource.ts` (web; also what TypeScript sees):

```ts
import type { ChunkSource } from './source';

export async function openSource(uri: string): Promise<ChunkSource> {
  const blob = await (await fetch(uri)).blob();
  return {
    size: blob.size,
    read: async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()),
    close: () => {},
  };
}
```

`mobile/src/lib/upload/openSource.native.ts` (Metro picks it on iOS/Android):

```ts
import { File } from 'expo-file-system';
import type { ChunkSource } from './source';

/** Random-access reads straight from disk: a 2 GB video never sits in memory. */
export async function openSource(uri: string): Promise<ChunkSource> {
  const file = new File(uri);
  const handle = file.open();
  const size = handle.size ?? file.size ?? 0;
  return {
    size,
    read: async (offset, length) => {
      handle.offset = offset;
      return handle.readBytes(Math.min(length, size - offset));
    },
    close: () => handle.close(),
  };
}
```

`mobile/src/lib/upload/sha256.ts`:

```ts
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { ChunkSource } from './source';

export const HASH_CHUNK = 4 * 1024 * 1024;

export async function hashSource(
  src: ChunkSource,
  opts: { chunkSize?: number; onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<string> {
  const step = opts.chunkSize ?? HASH_CHUNK;
  const h = sha256.create();
  for (let offset = 0; offset < src.size; offset += step) {
    if (opts.signal?.aborted) throw new Error('ABORTED');
    h.update(await src.read(offset, step));
    opts.onProgress?.(Math.min(offset + step, src.size) / src.size);
  }
  if (src.size === 0) opts.onProgress?.(1);
  return bytesToHex(h.digest());
}
```

`mobile/src/lib/upload/tus.ts`:

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ChunkSource } from './source';

export const TUS_CHUNK = 6 * 1024 * 1024; // Supabase requires exactly 6 MiB chunks

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: Uint8Array; signal?: AbortSignal },
) => Promise<{ status: number; headers: { get(k: string): string | null }; text(): Promise<string> }>;

export interface TusStore {
  get(fp: string): Promise<string | null>;
  set(fp: string, url: string): Promise<void>;
  remove(fp: string): Promise<void>;
}

export const asyncStorageTusStore: TusStore = {
  get: (fp) => AsyncStorage.getItem(`gbr.tus.${fp}`),
  set: (fp, url) => AsyncStorage.setItem(`gbr.tus.${fp}`, url),
  remove: (fp) => AsyncStorage.removeItem(`gbr.tus.${fp}`),
};

export interface TusUploadOptions {
  endpoint: string;
  headers: Record<string, string>;
  metadata: Record<string, string>;
  source: ChunkSource;
  fingerprint: string;
  store: TusStore;
  chunkSize?: number;
  fetchFn?: FetchLike;
  onProgress?: (sent: number, total: number) => void;
  signal?: AbortSignal;
  retryDelays?: number[];
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (b === undefined ? '=' : B64[(n >> 6) & 63]) + (c === undefined ? '=' : B64[n & 63]);
  }
  return out;
}

export const encodeMetadata = (meta: Record<string, string>) =>
  Object.entries(meta).map(([k, v]) => `${k} ${base64(new TextEncoder().encode(v))}`).join(',');

/** Keep the client's own origin (the LAN IP on a phone) even if the server names its internal host. */
export function resolveLocation(location: string, endpoint: string): string {
  const loc = new URL(location, endpoint);
  return `${new URL(endpoint).origin}${loc.pathname}${loc.search}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function tusUpload(o: TusUploadOptions): Promise<void> {
  const f: FetchLike = o.fetchFn ?? (fetch as unknown as FetchLike);
  const chunk = o.chunkSize ?? TUS_CHUNK;
  const delays = o.retryDelays ?? [1000, 3000, 5000, 10000];
  const base = { ...o.headers, 'Tus-Resumable': '1.0.0' };
  const total = o.source.size;

  const head = async (url: string): Promise<number | null> => {
    const r = await f(url, { method: 'HEAD', headers: base, signal: o.signal });
    if (r.status !== 200 && r.status !== 204) return null;
    return Number(r.headers.get('Upload-Offset') ?? '0');
  };

  let url = await o.store.get(o.fingerprint);
  let offset = 0;
  if (url) {
    const found = await head(url).catch(() => null);
    if (found === null) {
      await o.store.remove(o.fingerprint);
      url = null;
    } else {
      offset = found;
    }
  }
  if (!url) {
    const r = await f(o.endpoint, {
      method: 'POST',
      headers: { ...base, 'Upload-Length': String(total), 'Upload-Metadata': encodeMetadata(o.metadata) },
      signal: o.signal,
    });
    const location = r.headers.get('Location');
    if (r.status !== 201 || !location) throw new Error('UPLOAD_FAILED');
    url = resolveLocation(location, o.endpoint);
    await o.store.set(o.fingerprint, url);
  }

  let failures = 0;
  while (offset < total) {
    if (o.signal?.aborted) throw new Error('ABORTED');
    const body = await o.source.read(offset, chunk);
    try {
      const r = await f(url, {
        method: 'PATCH',
        headers: { ...base, 'Upload-Offset': String(offset), 'Content-Type': 'application/offset+octet-stream' },
        body,
        signal: o.signal,
      });
      if (r.status === 409) {
        offset = (await head(url)) ?? offset;
        continue;
      }
      if (r.status !== 204) throw new Error(`UPLOAD_FAILED`);
      offset = Number(r.headers.get('Upload-Offset') ?? offset + body.length);
      failures = 0;
      o.onProgress?.(offset, total);
    } catch (e) {
      if (o.signal?.aborted) throw new Error('ABORTED');
      if (e instanceof Error && e.message === 'UPLOAD_FAILED') throw e;
      if (failures >= delays.length) throw new Error('UPLOAD_FAILED');
      await sleep(delays[failures++]);
      offset = (await head(url).catch(() => null)) ?? offset;
    }
  }
  await o.store.remove(o.fingerprint);
}
```

`mobile/src/lib/upload/mime.ts`:

```ts
// Same list and limit as supabase/functions/evidence-finalize/handler.ts and the `evidence` bucket.
export const ALLOWED_MIME_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];
export const MAX_BYTES = 5368709120;

const BY_EXT: Record<string, string> = {
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export const guessMime = (name: string): string | null => BY_EXT[name.split('.').pop()?.toLowerCase() ?? ''] ?? null;

export const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, '_').slice(-80) || 'file';
```

`mobile/src/lib/upload/evidence.ts`:

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import type { EvidenceType } from '../applications';
import { callFunction } from '../functions';
import { supabase } from '../supabase';
import { ALLOWED_MIME_TYPES, guessMime, MAX_BYTES, safeName } from './mime';
import { openSource } from './openSource';
import { hashSource } from './sha256';
import type { ChunkSource } from './source';
import { asyncStorageTusStore, tusUpload, type FetchLike, type TusStore } from './tus';

export interface EvidenceDeps {
  openSource(uri: string): Promise<ChunkSource>;
  insertFile(row: { id: string; application_id: string; evidence_type: EvidenceType; title: string }): Promise<{ error: { message: string; code?: string } | null }>;
  finalize(body: { evidence_file_id: string; storage_path: string; sha256: string }): Promise<{ version_id: string; version: number; verified: boolean }>;
  storage: { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void>; removeItem(k: string): Promise<void> };
  tusStore?: TusStore;
  tusEndpoint(): string;
  authHeaders(): Promise<Record<string, string>>;
  uuid(): string;
  fetchFn?: FetchLike;
  chunkSize?: number;
}

export interface UploadArgs {
  appId: string;
  evidenceType: EvidenceType;
  uri: string;
  name: string;
  mime: string | null;
  onProgress?: (p: { phase: 'hashing' | 'uploading' | 'verifying'; fraction: number }) => void;
  signal?: AbortSignal;
}

interface Pending { fileId: string; objectName: string; uploaded: boolean }

const defaults = (): EvidenceDeps => ({
  openSource,
  insertFile: async (row) => {
    const { error } = await supabase.from('evidence_files').insert(row);
    return { error: error ? { message: error.message, code: error.code } : null };
  },
  finalize: (body) => callFunction('evidence-finalize', { body }),
  storage: AsyncStorage,
  tusStore: asyncStorageTusStore,
  tusEndpoint: () => `${(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '')}/storage/v1/upload/resumable`,
  authHeaders: async () => {
    const { data } = await supabase.auth.getSession();
    return { Authorization: `Bearer ${data.session?.access_token ?? ''}`, apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '' };
  },
  uuid: randomUUID,
});

function memoryTusStore(storage: EvidenceDeps['storage']): TusStore {
  return {
    get: (fp) => storage.getItem(`gbr.tus.${fp}`),
    set: (fp, url) => storage.setItem(`gbr.tus.${fp}`, url),
    remove: (fp) => storage.removeItem(`gbr.tus.${fp}`),
  };
}

export async function uploadEvidence(args: UploadArgs, overrides: Partial<EvidenceDeps> = {}) {
  const d = { ...defaults(), ...overrides };
  const tusStore = overrides.tusStore ?? (overrides.storage ? memoryTusStore(d.storage) : d.tusStore!);
  const mime = args.mime ?? guessMime(args.name);
  if (!mime || !ALLOWED_MIME_TYPES.includes(mime)) throw new Error('UNSUPPORTED_MEDIA_TYPE');

  const src = await d.openSource(args.uri);
  try {
    if (src.size > MAX_BYTES) throw new Error('FILE_TOO_LARGE');
    const sha256 = await hashSource(src, {
      signal: args.signal,
      onProgress: (f) => args.onProgress?.({ phase: 'hashing', fraction: f }),
    });

    const fp = `${args.appId}:${src.size}:${sha256}`;
    const key = `gbr.evidence-upload.${fp}`;
    const saved = await d.storage.getItem(key);
    let pending: Pending;
    if (saved) {
      pending = JSON.parse(saved) as Pending;
    } else {
      const fileId = d.uuid();
      const { error } = await d.insertFile({ id: fileId, application_id: args.appId, evidence_type: args.evidenceType, title: args.name });
      if (error) throw error;
      pending = { fileId, objectName: `${args.appId}/${fileId}/${d.uuid()}-${safeName(args.name)}`, uploaded: false };
      await d.storage.setItem(key, JSON.stringify(pending));
    }

    if (!pending.uploaded) {
      try {
        await tusUpload({
          endpoint: d.tusEndpoint(),
          headers: await d.authHeaders(),
          metadata: { bucketName: 'evidence', objectName: pending.objectName, contentType: mime, cacheControl: '3600' },
          source: src,
          fingerprint: fp,
          store: tusStore,
          chunkSize: d.chunkSize,
          fetchFn: d.fetchFn,
          signal: args.signal,
          onProgress: (sent, total) => args.onProgress?.({ phase: 'uploading', fraction: sent / total }),
        });
      } catch (e) {
        if (e instanceof Error && e.message === 'ABORTED') throw e;
        throw new Error('UPLOAD_FAILED');
      }
      pending.uploaded = true;
      await d.storage.setItem(key, JSON.stringify(pending));
    }

    args.onProgress?.({ phase: 'verifying', fraction: 1 });
    const out = await d.finalize({ evidence_file_id: pending.fileId, storage_path: pending.objectName, sha256 });
    await d.storage.removeItem(key);
    return { fileId: pending.fileId, versionId: out.version_id, verified: out.verified };
  } finally {
    src.close();
  }
}
```

Run `cd mobile && npx jest sha256 tus evidence fakeTus` — all new tests pass. (If `@noble/hashes` v2 paths differ, use the paths from its package.json `exports`; keep the API.)

- [ ] **Step 6: The uploader component** — `mobile/src/components/EvidenceUploader.tsx`:

```tsx
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, Text, View } from 'react-native';
import { evidenceLabel, type EvidenceType } from '../lib/applications';
import { errorCode, errorMessage } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { uploadEvidence } from '../lib/upload/evidence';
import { ALLOWED_MIME_TYPES } from '../lib/upload/mime';
import { colors, fonts, radii } from '../theme';
import { Chip, ErrorText } from './ui';

type RowState = 'hashing' | 'uploading' | 'verifying' | 'done' | 'paused' | 'error' | 'incomplete';
interface Picked { uri: string; name: string; mime: string | null; size?: number }
interface Row { key: string; fileId?: string; name: string; type: EvidenceType; size?: number; state: RowState; fraction: number; error?: string; picked?: Picked }
interface DbFile { id: string; evidence_type: EvidenceType; title: string | null; current_version_id: string | null }
interface Requirement { id: string; evidence_type: EvidenceType; min_count: number; required: boolean }

const TYPES: EvidenceType[] = ['video', 'photo', 'protocol', 'document'];
const fmtSize = (n?: number) => (n === undefined ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function EvidenceUploader({ appId, categoryId, editable, onChanged }: {
  appId: string; categoryId: string | null; editable: boolean; onChanged?: () => void;
}) {
  const { t } = useTranslation();
  const [reqs, setReqs] = useState<Requirement[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [type, setType] = useState<EvidenceType>('video');
  const [error, setError] = useState<string | null>(null);
  const controllers = useRef(new Map<string, AbortController>());

  const loadFiles = useCallback(async () => {
    const { data } = await supabase.from('evidence_files').select('id, evidence_type, title, current_version_id')
      .eq('application_id', appId).order('created_at');
    setRows((prev) => {
      const active = prev.filter((r) => r.state !== 'done' && r.state !== 'incomplete');
      const db = ((data ?? []) as DbFile[])
        .filter((f) => !active.some((a) => a.fileId === f.id))
        .map<Row>((f) => ({ key: f.id, fileId: f.id, name: f.title ?? 'file', type: f.evidence_type, state: f.current_version_id ? 'done' : 'incomplete', fraction: 1 }));
      return [...db, ...active];
    });
  }, [appId]);

  useEffect(() => {
    loadFiles();
    if (categoryId) {
      supabase.from('category_requirements').select('id, evidence_type, min_count, required').eq('category_id', categoryId)
        .then(({ data }) => { setReqs((data ?? []) as Requirement[]); if (data?.length) setType(data[0].evidence_type as EvidenceType); });
    }
  }, [categoryId, loadFiles]);

  const update = (key: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const start = async (key: string, picked: Picked, evType: EvidenceType) => {
    const ac = new AbortController();
    controllers.current.set(key, ac);
    update(key, { state: 'hashing', fraction: 0, error: undefined });
    try {
      const out = await uploadEvidence({
        appId, evidenceType: evType, uri: picked.uri, name: picked.name, mime: picked.mime, signal: ac.signal,
        onProgress: (p) => update(key, { state: p.phase, fraction: p.fraction }),
      });
      update(key, { state: 'done', fraction: 1, fileId: out.fileId });
      await loadFiles();
      onChanged?.();
    } catch (e) {
      if (errorCode(e) === 'ABORTED') update(key, { state: 'paused' });
      else update(key, { state: 'error', error: errorMessage(e) });
    } finally {
      controllers.current.delete(key);
    }
  };

  const add = (items: Picked[]) => {
    for (const p of items) {
      const key = `${Date.now()}-${Math.random()}`;
      setRows((rs) => [...rs, { key, name: p.name, type, size: p.size, state: 'hashing', fraction: 0, picked: p }]);
      void start(key, p, type);
    }
  };

  const pickMedia = async (source: 'camera' | 'library') => {
    setError(null);
    try {
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) return Alert.alert(t('evidenceUpload.noCameraTitle'), t('evidenceUpload.noCameraText'));
      }
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images', 'videos'], quality: 1 };
      const res = source === 'camera'
        ? await ImagePicker.launchCameraAsync(opts)
        : await ImagePicker.launchImageLibraryAsync({ ...opts, allowsMultipleSelection: true });
      if (res.canceled) return;
      add(res.assets.map((a) => ({ uri: a.uri, name: a.fileName ?? `${type}-${Date.now()}.${a.type === 'video' ? 'mp4' : 'jpg'}`, mime: a.mimeType ?? null, size: a.fileSize })));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const pickFiles = async () => {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true, type: ALLOWED_MIME_TYPES });
    if (res.canceled) return;
    add(res.assets.map((a) => ({ uri: a.uri, name: a.name, mime: a.mimeType ?? null, size: a.size ?? undefined })));
  };

  const remove = async (row: Row) => {
    if (row.fileId) {
      const { error: e } = await supabase.from('evidence_files').delete().eq('id', row.fileId);
      if (e) return setError(errorMessage(e));
    }
    setRows((rs) => rs.filter((r) => r.key !== row.key));
    onChanged?.();
  };

  const have = (tp: EvidenceType) => rows.filter((r) => r.type === tp && r.state === 'done').length;

  return (
    <View style={{ gap: 16 }}>
      {reqs.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {reqs.map((r) => {
            const ok = have(r.evidence_type) >= r.min_count;
            return (
              <View key={r.id} style={{ width: '31.5%', borderRadius: 14, paddingVertical: 10, paddingHorizontal: 12, gap: 4, backgroundColor: ok ? colors.successBg : colors.bg }}>
                <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: colors.muted }}>{evidenceLabel(r.evidence_type)}</Text>
                <Text style={{ fontFamily: fonts.heading, fontSize: 17, color: ok ? colors.success : colors.navy }}>{have(r.evidence_type)}/{r.min_count}</Text>
              </View>
            );
          })}
        </View>
      )}

      {editable && (
        <>
          <View style={{ gap: 8 }}>
            <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{t('evidenceUpload.whatType')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {TYPES.map((tp) => <Chip key={tp} label={evidenceLabel(tp)} active={type === tp} onPress={() => setType(tp)} />)}
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {([['camera', () => pickMedia('camera')], ['library', () => pickMedia('library')], ['files', pickFiles]] as const).map(([k, fn]) => (
              <Pressable key={k} onPress={fn} accessibilityRole="button"
                style={{ flex: 1, height: 76, borderRadius: radii.card, borderWidth: 1, borderStyle: 'dashed', borderColor: '#A9B4C4', backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                <Text style={{ fontFamily: fonts.bold, fontSize: 22, color: colors.navy, marginTop: -4 }}>+</Text>
                <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{t(`evidenceUpload.source.${k}`)}</Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
      <ErrorText>{error}</ErrorText>

      {rows.map((r) => {
        const busy = r.state === 'hashing' || r.state === 'uploading' || r.state === 'verifying';
        const pct = Math.round(r.fraction * 100);
        const badge = busy ? { text: t(`evidenceUpload.state.${r.state}`, { percent: pct }), fg: colors.navy, bg: colors.chip }
          : r.state === 'done' ? { text: t('evidenceUpload.state.done'), fg: colors.success, bg: colors.successBg }
          : r.state === 'paused' ? { text: t('evidenceUpload.state.paused'), fg: colors.warning, bg: colors.warningBg }
          : r.state === 'incomplete' ? { text: t('evidenceUpload.state.incomplete'), fg: colors.warning, bg: colors.warningBg }
          : { text: t('evidenceUpload.state.error'), fg: colors.redDark, bg: '#FBE4E8' };
        return (
          <View key={r.key} style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radii.card, padding: 14, gap: 10 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1, gap: 3 }}>
                <Text numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: 14, color: colors.navy }}>{r.name}</Text>
                <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{evidenceLabel(r.type)}{r.size ? ` · ${fmtSize(r.size)}` : ''}</Text>
              </View>
              <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: badge.fg, backgroundColor: badge.bg, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' }}>{badge.text}</Text>
            </View>
            {busy && (
              <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.chip, overflow: 'hidden' }}>
                <View style={{ width: `${pct}%`, height: 6, backgroundColor: colors.red }} />
              </View>
            )}
            {r.state === 'error' && <ErrorText>{r.error}</ErrorText>}
            <View style={{ flexDirection: 'row', gap: 16 }}>
              {busy && r.state === 'uploading' && (
                <Pressable onPress={() => controllers.current.get(r.key)?.abort()} accessibilityRole="button">
                  <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{t('evidenceUpload.pause')}</Text>
                </Pressable>
              )}
              {(r.state === 'paused' || r.state === 'error') && r.picked && (
                <Pressable onPress={() => start(r.key, r.picked!, r.type)} accessibilityRole="button">
                  <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{r.state === 'paused' ? t('evidenceUpload.resume') : t('common.retry')}</Text>
                </Pressable>
              )}
              {editable && !busy && (
                <Pressable onPress={() => remove(r)} accessibilityRole="button">
                  <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.red }}>{t('common.delete')}</Text>
                </Pressable>
              )}
            </View>
          </View>
        );
      })}
      <Text style={{ fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.muted }}>{t('evidenceUpload.footer')}</Text>
    </View>
  );
}
```

Removing an uploaded file is allowed only while the case is a draft (RLS); in additional-evidence mode (`editable` but status `additional_evidence`) the delete fails with `FORBIDDEN` and the message is shown — acceptable.

Keys (en / ru): `evidenceUpload.whatType` "What are you uploading" / "Что вы загружаете"; `evidenceUpload.source.camera` "Camera" / "Камера"; `.library` "Gallery" / "Галерея"; `.files` "Files" / "Файлы"; `evidenceUpload.state.hashing` "Checking {{percent}}%" / "Проверка {{percent}}%"; `.uploading` "{{percent}}%" / "{{percent}}%"; `.verifying` "Verifying…" / "Сверяем…"; `.done` "Verified" / "Проверено"; `.paused` "Paused" / "Пауза"; `.incomplete` "Not uploaded" / "Не загружено"; `.error` "Error" / "Ошибка"; `evidenceUpload.pause` "Pause" / "Пауза"; `evidenceUpload.resume` "Resume" / "Продолжить"; `evidenceUpload.noCameraTitle` "No camera access" / "Нет доступа к камере"; `evidenceUpload.noCameraText` "Allow camera access in the phone settings." / "Разрешите доступ к камере в настройках телефона."; `evidenceUpload.footer` "Each file's SHA-256 checksum is computed on the phone and checked on the server. An interrupted upload continues from where it stopped — keep the app open while uploading large videos." / "Контрольная сумма SHA-256 каждого файла считается на телефоне и сверяется на сервере. Прерванная загрузка продолжается с места остановки — не закрывайте приложение, пока загружается большое видео."; add `UPLOAD_FAILED` and `ABORTED` to `errors.*` (en "The upload failed. Check the connection and tap Try again." / ru "Загрузка не удалась. Проверьте связь и нажмите «Повторить»."; en "Upload paused." / ru "Загрузка на паузе.").

- [ ] **Step 7: Use it in the wizard** — in `steps.tsx` the step 8 body becomes `({ app }: StepProps) => <EvidenceUploader appId={app.id} categoryId={app.category_id} editable />`; delete `components/wizard/EvidenceStep.tsx`.

- [ ] **Step 8: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS (1 + 3 + 5 + 3 new).

Manual (needs `npm run fn:serve`): Expo web → draft step 8 → upload a photo → row goes Checking → % → Verifying → Verified; counters update; a `.zip` from "Files" → "This file type is not accepted…" without any request. On the phone (Expo Go): upload a video from the gallery, toggle airplane mode mid-upload, wait for the error, turn the network back on, tap "Try again" → it continues (the % does not restart from 0 after the hashing phase).

- [ ] **Step 9: Commit**

```bash
git add mobile && git commit -m "feat(mobile): resumable evidence upload with on-device SHA-256 and server verification"
```

---
### Task 6: Witness invitations and the public witness screen

**Files:**
- Create: `mobile/src/lib/witnesses.ts`, `mobile/src/lib/__tests__/witnesses.test.ts`, `mobile/src/app/witness/[token].tsx`
- Modify: `mobile/src/components/wizard/steps.tsx` (`WitnessStep`), locale files

**Interfaces:**
- Consumes: `callFunction`, `FunctionError` (Task 0); `errorMessage`, `formatDate` (Task 1); `ScreenHeader` (Task 2); functions `witness-invite` (`POST {witness_id}` → `{witness_id, invited_at, expires_at}`; 3 per witness per day) and `witness-confirm` (`GET ?token=` → `{witness_name, record_title, record_date, city, country_code, venue, applicant_name}`; `POST {token, confirmed, statement, id_last4?}` → `{status: 'verified' | 'declined'}`); RPC `witness_is_invited(p_witness uuid) returns boolean`.
- Produces:
  - `type WitnessView = { id: string; full_name: string; email: string; status: 'pending' | 'verified' | 'declined'; invited: boolean }`
  - `loadWitnesses(appId: string): Promise<WitnessView[]>`, `inviteWitness(witnessId: string): Promise<{ expires_at: string }>`
  - `interface InviteDetails { witness_name: string; record_title: string | null; record_date: string | null; city: string | null; country_code: string | null; venue: string | null; applicant_name: string | null }`
  - `witnessDetails(token: string): Promise<InviteDetails>`, `confirmWitness(token: string, confirmed: boolean, statement: string, idLast4?: string): Promise<'verified' | 'declined'>`
  - Route `/witness/[token]` (public; reached from the e-mail link `{APP_LINK_BASE}/witness/{token}`).

- [ ] **Step 1: Write the failing test** — `mobile/src/lib/__tests__/witnesses.test.ts`:

```ts
import { confirmWitness, inviteWitness, loadWitnesses, witnessDetails } from '../witnesses';

const callFunction = jest.fn();
jest.mock('../functions', () => ({ callFunction: (...a: unknown[]) => callFunction(...a) }));

const rows = [
  { id: 'w1', full_name: 'A', email: 'a@x', status: 'pending' },
  { id: 'w2', full_name: 'B', email: 'b@x', status: 'verified' },
];
const rpc = jest.fn(async (_fn: string, args: { p_witness: string }) => ({ data: args.p_witness === 'w1', error: null }));
jest.mock('../supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: rows, error: null }) }) }) }),
    rpc: (fn: string, args: { p_witness: string }) => rpc(fn, args),
  },
}));

test('loadWitnesses asks the server only about pending witnesses', async () => {
  const out = await loadWitnesses('app');
  expect(out).toEqual([
    { id: 'w1', full_name: 'A', email: 'a@x', status: 'pending', invited: true },
    { id: 'w2', full_name: 'B', email: 'b@x', status: 'verified', invited: true },
  ]);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith('witness_is_invited', { p_witness: 'w1' });
});

test('inviteWitness posts the id', async () => {
  callFunction.mockResolvedValue({ witness_id: 'w1', invited_at: 'x', expires_at: '2026-10-19T00:00:00Z' });
  expect(await inviteWitness('w1')).toEqual({ expires_at: '2026-10-19T00:00:00Z' });
  expect(callFunction).toHaveBeenCalledWith('witness-invite', { body: { witness_id: 'w1' } });
});

test('public witness calls go without auth', async () => {
  callFunction.mockResolvedValueOnce({ witness_name: 'A', record_title: 'T' });
  await witnessDetails('tok');
  expect(callFunction).toHaveBeenLastCalledWith('witness-confirm', { method: 'GET', query: { token: 'tok' }, auth: false });
  callFunction.mockResolvedValueOnce({ status: 'verified' });
  expect(await confirmWitness('tok', true, ' I saw it ', '1234')).toBe('verified');
  expect(callFunction).toHaveBeenLastCalledWith('witness-confirm', {
    body: { token: 'tok', confirmed: true, statement: 'I saw it', id_last4: '1234' },
    auth: false,
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd mobile && npx jest witnesses`
Expected: FAIL — `Cannot find module '../witnesses'`.

- [ ] **Step 3: Implement** — `mobile/src/lib/witnesses.ts`:

```ts
import { callFunction } from './functions';
import { supabase } from './supabase';

export type WitnessView = { id: string; full_name: string; email: string; status: 'pending' | 'verified' | 'declined'; invited: boolean };

export async function loadWitnesses(appId: string): Promise<WitnessView[]> {
  const { data, error } = await supabase.from('witnesses').select('id, full_name, email, status').eq('application_id', appId).order('created_at');
  if (error) throw error;
  return Promise.all((data ?? []).map(async (w) => {
    if (w.status !== 'pending') return { ...w, invited: true } as WitnessView;
    const { data: invited } = await supabase.rpc('witness_is_invited', { p_witness: w.id });
    return { ...w, invited: invited === true } as WitnessView;
  }));
}

export async function inviteWitness(witnessId: string): Promise<{ expires_at: string }> {
  const out = await callFunction<{ expires_at: string }>('witness-invite', { body: { witness_id: witnessId } });
  return { expires_at: out.expires_at };
}

export interface InviteDetails {
  witness_name: string;
  record_title: string | null;
  record_date: string | null;
  city: string | null;
  country_code: string | null;
  venue: string | null;
  applicant_name: string | null;
}

export const witnessDetails = (token: string) =>
  callFunction<InviteDetails>('witness-confirm', { method: 'GET', query: { token }, auth: false });

export async function confirmWitness(token: string, confirmed: boolean, statement: string, idLast4?: string) {
  const body: Record<string, unknown> = { token, confirmed, statement: statement.trim() };
  if (idLast4?.trim()) body.id_last4 = idLast4.trim();
  const out = await callFunction<{ status: 'verified' | 'declined' }>('witness-confirm', { body, auth: false });
  return out.status;
}
```

- [ ] **Step 4: Witness step** — rewrite `WitnessStep` in `steps.tsx`:
  - state: `list: WitnessView[]` from `loadWitnesses(app.id)`, `busyId`, `error`, `min` (as now);
  - each row shows name, e-mail and a badge: `verified` → `t('witnesses.state.verified')` success colours; `declined` → `t('witnesses.state.declined')` red; `invited` → `t('witnesses.state.invited')` warning colours; otherwise `t('witnesses.state.notInvited')` chip colours;
  - actions: not invited → «Пригласить» (`t('witnesses.invite')`, navy text) and «Удалить» (existing delete); invited and pending → «Отправить ещё раз» (`t('witnesses.resend')`); verified/declined → none;
  - invite handler: `setBusyId(w.id); try { const { expires_at } = await inviteWitness(w.id); setInfo(t('witnesses.sent', { email: w.email, date: formatDate(expires_at) })); await load(); } catch (e) { setError(errorMessage(e)); } finally { setBusyId(null); }`;
  - the counter counts all witnesses (`t('witnesses.count', { have: list.length, min })`); hint text `wizard.meta.9.hint` becomes en "Each witness gets an e-mail with a personal link and confirms what they saw. You can invite them now or after submitting." / ru "Каждый свидетель получит письмо с личной ссылкой и подтвердит, что видел. Пригласить можно сейчас или после подачи.";
  - add-witness form stays; e-mail validation message → `t('witnesses.badEmail')`, empty name → `t('witnesses.noName')`.

Keys (en / ru): `witnesses.state.verified` "Confirmed" / "Подтвердил"; `.declined` "Declined" / "Отказался"; `.invited` "Invited" / "Приглашён"; `.notInvited` "Not invited" / "Не приглашён"; `witnesses.invite` "Invite" / "Пригласить"; `witnesses.resend` "Send again" / "Отправить ещё раз"; `witnesses.sent` "Invitation sent to {{email}}. The link is valid until {{date}}." / "Приглашение отправлено на {{email}}. Ссылка действует до {{date}}."; `witnesses.count` "Added: {{have}} of {{min}}" / "Добавлено: {{have}} из {{min}}"; `witnesses.badEmail` "Check the witness's e-mail." / "Проверьте e-mail свидетеля."; `witnesses.noName` "Enter the witness's name." / "Укажите имя свидетеля."; `witnesses.name` "Witness's name" / "Имя свидетеля"; `witnesses.email` "Witness's e-mail" / "E-mail свидетеля"; `witnesses.add` "Add witness" / "Добавить свидетеля".

- [ ] **Step 5: Public witness screen** — `mobile/src/app/witness/[token].tsx`:

```tsx
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ErrorText, Field } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/i18n';
import { confirmWitness, witnessDetails, type InviteDetails } from '../../lib/witnesses';
import { colors, fonts, radii, shadow } from '../../theme';

export default function WitnessScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const { t } = useTranslation();
  const [details, setDetails] = useState<InviteDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statement, setStatement] = useState('');
  const [idLast4, setIdLast4] = useState('');
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<'verified' | 'declined' | null>(null);

  useEffect(() => {
    witnessDetails(token).then(setDetails).catch((e) => setLoadError(errorMessage(e)));
  }, [token]);

  const answer = async (confirmed: boolean) => {
    setError(null);
    if (confirmed && !statement.trim()) return setError(t('errors.STATEMENT_REQUIRED'));
    setBusy(confirmed ? 'yes' : 'no');
    try {
      setDone(await confirmWitness(token, confirmed, statement, idLast4));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const place = details ? [details.venue, details.city, details.country_code].filter(Boolean).join(', ') : '';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.navy }} edges={['top']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <View style={{ backgroundColor: colors.navy, padding: 20, paddingTop: 12, gap: 8 }}>
            <Text style={{ fontFamily: fonts.bold, fontSize: 11, letterSpacing: 2, color: colors.accentOnNavy }}>GBR · THE WORLD BOOK OF RECORDS</Text>
            <Text style={{ fontFamily: fonts.heading, fontSize: 24, lineHeight: 30, color: colors.white }}>{t('witnessScreen.title')}</Text>
          </View>
          <View style={{ padding: 20, gap: 16 }}>
            {!details && !loadError && <ActivityIndicator color={colors.navy} />}
            {loadError && <ErrorText>{loadError}</ErrorText>}
            {details && !done && (
              <>
                <View style={{ backgroundColor: colors.white, borderRadius: radii.cardLg, padding: 18, gap: 8, ...shadow }}>
                  <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('witnessScreen.hello', { name: details.witness_name })}</Text>
                  <Text style={{ fontFamily: fonts.heading, fontSize: 18, lineHeight: 24, color: colors.navy }}>{details.record_title ?? t('common.untitled')}</Text>
                  <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted }}>
                    {t('witnessScreen.attempt', { applicant: details.applicant_name ?? '—', date: formatDate(details.record_date), place: place || '—' })}
                  </Text>
                </View>
                <Field label={t('witnessScreen.statement')} value={statement} onChangeText={setStatement} multiline maxLength={5000} placeholder={t('witnessScreen.statementPlaceholder')} />
                <Field label={t('witnessScreen.idLast4')} value={idLast4} onChangeText={(v) => setIdLast4(v.replace(/[^0-9A-Za-z]/g, '').slice(0, 4))} autoCapitalize="characters" maxLength={4} />
                <Text style={{ fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.muted }}>{t('witnessScreen.privacy')}</Text>
                <ErrorText>{error}</ErrorText>
                <Button title={t('witnessScreen.confirm')} kind="red" onPress={() => answer(true)} loading={busy === 'yes'} disabled={busy !== null} height={54} />
                <Button title={t('witnessScreen.decline')} kind="ghost" onPress={() => answer(false)} loading={busy === 'no'} disabled={busy !== null} height={52} />
              </>
            )}
            {done && (
              <View style={{ backgroundColor: done === 'verified' ? colors.successBg : colors.white, borderRadius: radii.cardLg, padding: 20, gap: 8 }}>
                <Text style={{ fontFamily: fonts.heading, fontSize: 18, color: done === 'verified' ? colors.success : colors.navy }}>
                  {t(done === 'verified' ? 'witnessScreen.thanksConfirmed' : 'witnessScreen.thanksDeclined')}
                </Text>
                <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted }}>{t('witnessScreen.closeHint')}</Text>
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
```

Keys (en / ru): `witnessScreen.title` "Witness confirmation" / "Подтверждение свидетеля"; `.hello` "Hello, {{name}}. You were named as a witness of this record attempt:" / "Здравствуйте, {{name}}. Вас указали свидетелем этой попытки рекорда:"; `.attempt` "Applicant: {{applicant}} · {{date}} · {{place}}" / "Заявитель: {{applicant}} · {{date}} · {{place}}"; `.statement` "What did you see?" / "Что вы видели?"; `.statementPlaceholder` "Describe the attempt in your own words" / "Опишите попытку своими словами"; `.idLast4` "Last 4 characters of your ID document (optional)" / "Последние 4 символа вашего документа (необязательно)"; `.privacy` "Your statement, the time and your IP address are stored with the application and seen only by GBR experts." / "Ваше заявление, время и IP-адрес хранятся вместе с заявкой; их видят только эксперты GBR."; `.confirm` "I confirm" / "Подтверждаю"; `.decline` "I can't confirm" / "Не могу подтвердить"; `.thanksConfirmed` "Thank you! Your confirmation is recorded." / "Спасибо! Ваше подтверждение записано."; `.thanksDeclined` "Thank you, your answer is recorded." / "Спасибо, ваш ответ записан."; `.closeHint` "You can close this page." / "Эту страницу можно закрыть."

- [ ] **Step 6: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS (3 new).

Manual (needs `npm run fn:serve` with `APP_LINK_BASE=exp://<LAN-IP>:8081/--` in `supabase/functions/.env`; e-mails go to the console because `RESEND_API_KEY` is empty): add a witness in step 9 → «Пригласить» → the `fn:serve` log prints the e-mail with the link → open the link in the browser as `http://localhost:8090/witness/<token>` (Expo web) → confirm with a statement → the witness row in the wizard shows «Подтвердил»; opening the same link again shows "This link is invalid, expired or already used."

- [ ] **Step 7: Commit**

```bash
git add mobile && git commit -m "feat(mobile): witness invitations and public witness confirmation"
```

---
### Task 7: Card payment through Stripe Checkout

**Files:**
- Create: `mobile/src/lib/payments.ts`, `mobile/src/lib/__tests__/payments.test.ts`
- Modify: `mobile/src/components/wizard/steps.tsx` (`PaymentStep`), `mobile/src/lib/demo.ts` (drop `demo_pay`), locale files

**Interfaces:**
- Consumes: `callFunction`, `FunctionError` (Task 0); `errorMessage`, `formatMoney` (Task 1); function `payment-create-checkout` (`POST {application_id}` → `{url, session_id}`; errors `ALREADY_PAID`, `PAYMENT_IN_PROGRESS`, `NOT_DRAFT`, `CATEGORY_REQUIRED`); table `payments` (applicant can read own); RPC `application_fee(p_app)`.
- Produces:
  - `type PaymentStatus = 'none' | 'pending' | 'paid' | 'failed' | 'refunded'`
  - `latestPaymentStatus(appId: string): Promise<PaymentStatus>` (newest row's status, `'none'` without rows)
  - `startCheckout(appId: string, openBrowser?: (url: string) => Promise<unknown>): Promise<'opened' | 'already_paid' | 'in_progress'>`
  - `waitForPaid(appId: string, opts?: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal }): Promise<PaymentStatus>` — polls until `paid` (or `failed`/`refunded`) or the timeout (default 60 s, interval 2 s), returns the last status.

- [ ] **Step 1: Write the failing test** — `mobile/src/lib/__tests__/payments.test.ts`:

```ts
import { FunctionError } from '../functions';
import { latestPaymentStatus, startCheckout, waitForPaid } from '../payments';

const callFunction = jest.fn();
jest.mock('../functions', () => {
  const actual = jest.requireActual('../functions');
  return { ...actual, callFunction: (...a: unknown[]) => callFunction(...a) };
});

let statuses: string[] = [];
jest.mock('../supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: statuses.length ? [{ status: statuses.shift() }] : [], error: null }) }) }) }) }),
  },
}));

test('latestPaymentStatus', async () => {
  statuses = [];
  expect(await latestPaymentStatus('a')).toBe('none');
  statuses = ['pending'];
  expect(await latestPaymentStatus('a')).toBe('pending');
});

test('startCheckout opens the Stripe URL', async () => {
  const open = jest.fn(async () => ({ type: 'dismiss' }));
  callFunction.mockResolvedValueOnce({ url: 'https://checkout.stripe.com/c/pay/cs_test_1', session_id: 'cs_test_1' });
  expect(await startCheckout('a', open)).toBe('opened');
  expect(open).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1');
  expect(callFunction).toHaveBeenCalledWith('payment-create-checkout', { body: { application_id: 'a' } });
});

test('startCheckout maps ALREADY_PAID and PAYMENT_IN_PROGRESS', async () => {
  const open = jest.fn();
  callFunction.mockRejectedValueOnce(new FunctionError(409, 'ALREADY_PAID', 'x'));
  expect(await startCheckout('a', open)).toBe('already_paid');
  callFunction.mockRejectedValueOnce(new FunctionError(409, 'PAYMENT_IN_PROGRESS', 'x'));
  expect(await startCheckout('a', open)).toBe('in_progress');
  callFunction.mockRejectedValueOnce(new FunctionError(409, 'NOT_DRAFT', 'x'));
  await expect(startCheckout('a', open)).rejects.toMatchObject({ code: 'NOT_DRAFT' });
  expect(open).not.toHaveBeenCalled();
});

test('waitForPaid polls until paid', async () => {
  statuses = ['pending', 'pending', 'paid'];
  expect(await waitForPaid('a', { intervalMs: 1, timeoutMs: 1000 })).toBe('paid');
});

test('waitForPaid gives up after the timeout', async () => {
  statuses = Array(100).fill('pending');
  expect(await waitForPaid('a', { intervalMs: 5, timeoutMs: 20 })).toBe('pending');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd mobile && npx jest payments`
Expected: FAIL — `Cannot find module '../payments'`.

- [ ] **Step 3: Implement** — `mobile/src/lib/payments.ts`:

```ts
import * as WebBrowser from 'expo-web-browser';
import { callFunction, FunctionError } from './functions';
import { supabase } from './supabase';

export type PaymentStatus = 'none' | 'pending' | 'paid' | 'failed' | 'refunded';

export async function latestPaymentStatus(appId: string): Promise<PaymentStatus> {
  const { data, error } = await supabase.from('payments').select('status').eq('application_id', appId)
    .order('created_at', { ascending: false }).limit(1);
  if (error) throw error;
  return (data?.[0]?.status as PaymentStatus | undefined) ?? 'none';
}

/** Stripe Checkout runs in the in-app browser; the payment is confirmed only by the webhook. */
export async function startCheckout(
  appId: string,
  openBrowser: (url: string) => Promise<unknown> = (url) => WebBrowser.openBrowserAsync(url),
): Promise<'opened' | 'already_paid' | 'in_progress'> {
  try {
    const { url } = await callFunction<{ url: string; session_id: string }>('payment-create-checkout', { body: { application_id: appId } });
    await openBrowser(url);
    return 'opened';
  } catch (e) {
    if (e instanceof FunctionError && e.code === 'ALREADY_PAID') return 'already_paid';
    if (e instanceof FunctionError && e.code === 'PAYMENT_IN_PROGRESS') return 'in_progress';
    throw e;
  }
}

export async function waitForPaid(
  appId: string,
  opts: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal } = {},
): Promise<PaymentStatus> {
  const until = Date.now() + (opts.timeoutMs ?? 60000);
  let status: PaymentStatus = 'none';
  while (!opts.signal?.aborted) {
    status = await latestPaymentStatus(appId);
    if (status === 'paid' || status === 'failed' || status === 'refunded' || Date.now() >= until) break;
    await new Promise((r) => setTimeout(r, opts.intervalMs ?? 2000));
  }
  return status;
}
```

- [ ] **Step 4: Payment step** — rewrite `PaymentStep` in `steps.tsx`:

```tsx
export function PaymentStep({ app, reload }: StepProps) {
  const { t } = useTranslation();
  const [fee, setFee] = useState<{ amount: number; currency: string } | null>(null);
  const [status, setStatus] = useState<PaymentStatus | null>(null);
  const [phase, setPhase] = useState<'idle' | 'opening' | 'waiting'>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    latestPaymentStatus(app.id).then(setStatus).catch((e) => setError(errorMessage(e)));
    if (app.category_id) supabase.rpc('application_fee', { p_app: app.id }).then(({ data }) => data?.[0] && setFee(data[0]));
  }, [app.id, app.category_id]);

  const confirm = async () => {
    setPhase('waiting');
    const s = await waitForPaid(app.id);
    setStatus(s);
    setPhase('idle');
    if (s === 'paid') await reload();
  };

  const pay = async () => {
    setError(null);
    setPhase('opening');
    try {
      const out = await startCheckout(app.id);
      if (out === 'already_paid') { setStatus('paid'); setPhase('idle'); await reload(); return; }
      await confirm(); // 'opened' (browser closed) or 'in_progress'
    } catch (e) {
      setError(errorMessage(e));
      setPhase('idle');
    }
  };

  if (!app.category_id) return <InfoBox>{t('payment.chooseTypeFirst')}</InfoBox>;
  return (
    <View style={{ gap: 14 }}>
      <View style={{ backgroundColor: colors.navy, borderRadius: 20, padding: 20, gap: 6 }}>
        <Text style={{ fontFamily: fonts.bold, fontSize: 12, letterSpacing: 2, color: colors.accentOnNavy }}>{t('payment.toPay')}</Text>
        <Text style={{ fontFamily: fonts.heading, fontSize: 26, color: colors.white }}>{fee ? formatMoney(fee.amount, fee.currency) : '…'}</Text>
        <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: colors.onNavySoft }}>{t('payment.feeNote')}</Text>
      </View>
      {status === 'paid' ? (
        <View style={{ backgroundColor: colors.successBg, borderRadius: radii.card, padding: 14 }}>
          <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: colors.success }}>{t('payment.paid')}</Text>
        </View>
      ) : phase === 'waiting' ? (
        <InfoBox>{t('payment.confirming')}</InfoBox>
      ) : (
        <>
          {status === 'pending' && <InfoBox>{t('payment.pendingHint')}</InfoBox>}
          {status === 'failed' && <ErrorText>{t('payment.failed')}</ErrorText>}
          <Button title={t('payment.payByCard')} kind="red" onPress={pay} loading={phase === 'opening'} disabled={status === null} height={54} />
          {status === 'pending' && <Button title={t('payment.checkAgain')} kind="ghost" onPress={confirm} height={48} />}
          <Text style={{ fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.muted }}>{t('payment.secureNote')}</Text>
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}
```

Remove `demo_pay` from `lib/demo.ts` (keep `demo_decide`). Keys (en / ru): `payment.chooseTypeFirst` "Choose the record type on step 2 first." / "Сначала выберите тип рекорда на шаге 2."; `payment.toPay` "TO PAY" / "К ОПЛАТЕ"; `payment.feeNote` "Application review fee" / "Регистрационный сбор за рассмотрение заявки"; `payment.paid` "Paid" / "Оплачено"; `payment.confirming` "Waiting for the payment confirmation from Stripe…" / "Ждём подтверждения оплаты от Stripe…"; `payment.pendingHint` "A payment was started but not confirmed yet. If you completed it, tap "Check again"; otherwise pay again." / "Оплата начата, но ещё не подтверждена. Если вы её завершили, нажмите «Проверить ещё раз», иначе оплатите снова."; `payment.failed` "The previous payment did not go through." / "Предыдущая оплата не прошла."; `payment.payByCard` "Pay by card" / "Оплатить картой"; `payment.checkAgain` "Check again" / "Проверить ещё раз"; `payment.secureNote` "Payment opens on Stripe's secure page. GBR never sees your card details." / "Оплата откроется на защищённой странице Stripe. GBR не видит данные вашей карты."

- [ ] **Step 5: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS (5 new).

Manual: needs a Stripe **test** account. In `supabase/functions/.env` set `STRIPE_SECRET_KEY=sk_test_…` and `CHECKOUT_SUCCESS_URL` / `CHECKOUT_CANCEL_URL` (any https page, e.g. `https://example.org/gbr/paid`), run `stripe listen --forward-to http://127.0.0.1:54321/functions/v1/stripe-webhook` (Stripe CLI, `brew install stripe/stripe-cli/stripe`) and put the printed `whsec_…` into `STRIPE_WEBHOOK_SECRET`, then `npm run fn:serve`. In the app: step 12 → «Оплатить картой» → Stripe test page → card `4242 4242 4242 4242`, any future date and CVC → close the browser → "Waiting…" → "Paid". Without Stripe keys the button shows the translated `INTERNAL` error — expected; the subagent reports which path it could test.

- [ ] **Step 6: Commit**

```bash
git add mobile && git commit -m "feat(mobile): fee payment through Stripe Checkout with webhook confirmation"
```

---
### Task 8: Following the case — status timeline, evidence requests, messages, notifications, certificate

**Files:**
- Create: `mobile/src/lib/cases.ts`, `mobile/src/lib/messages.ts`, `mobile/src/lib/notifications.ts`, `mobile/src/lib/__tests__/{cases,notifications}.test.ts`, `mobile/src/app/application/[id]/messages.tsx`, `mobile/src/app/notifications.tsx`
- Modify: `mobile/src/app/application/[id]/status.tsx` (rewrite), `mobile/src/app/(tabs)/cabinet.tsx` (bell with unread count, status badges via `statusBadge`), locale files

**Interfaces:**
- Consumes: `supabase`; `statusBadge`, `formatMoney`, `formatDate`, `errorMessage` (Task 1); `ScreenHeader` (Task 2); `openCertificate` (Task 2); `EvidenceUploader` (Task 5); `demoRpc('demo_decide')` (dev only).
- Produces:
  - `type StepState = 'done' | 'current' | 'upcoming' | 'failed'`; `interface TimelineStep { key: 'draft' | 'payment' | 'submitted' | 'review' | 'decision' | 'certificate'; state: StepState; note: string }`
  - `buildTimeline(input: { status: AppStatus; createdAt: string; submittedAt: string | null; updatedAt: string; paidAt: string | null; paidAmount: string | null }): TimelineStep[]` — pure; labels come from `case.timeline.<key>`; notes from `case.note.*`.
  - `interface CaseInfo { app: Application; payment: { status: string; amount: number; currency: string; created_at: string } | null; record: { record_id: string; certificate_number: string | null } | null; requests: { id: string; message: string; due_at: string | null; resolved_at: string | null; created_at: string }[]; unreadMessages: number }`
  - `loadCase(appId: string, userId: string): Promise<CaseInfo>`, `resubmitAfterEvidence(appId: string): Promise<void>` (applicant transition `additional_evidence → under_review`).
  - `loadMessages(appId)`, `sendMessage(appId, body)`, `markMessagesRead(appId, userId)`.
  - `interface AppNotification { id: string; type: string; payload: Record<string, unknown>; created_at: string; read_at: string | null }`; `loadNotifications(): Promise<AppNotification[]>`, `unreadNotificationCount(userId): Promise<number>`, `markNotificationsRead(userId): Promise<void>`, `notificationText(n: AppNotification): string`.

- [ ] **Step 1: Write the failing tests**

`mobile/src/lib/__tests__/cases.test.ts`:

```ts
jest.mock('../supabase', () => ({ supabase: {} }));
import i18n from '../i18n';
import { buildTimeline } from '../cases';

beforeAll(() => i18n.changeLanguage('en'));
const base = { createdAt: '2026-09-01T10:00:00Z', submittedAt: '2026-09-02T10:00:00Z', updatedAt: '2026-09-05T10:00:00Z', paidAt: '2026-09-02T09:00:00Z', paidAmount: '150 USD' };
const states = (s: ReturnType<typeof buildTimeline>) => s.map((x) => `${x.key}:${x.state}`);

test('under review', () => {
  expect(states(buildTimeline({ ...base, status: 'under_review' }))).toEqual([
    'draft:done', 'payment:done', 'submitted:done', 'review:current', 'decision:upcoming', 'certificate:upcoming',
  ]);
});

test('additional evidence is a current review step with its own note', () => {
  const t = buildTimeline({ ...base, status: 'additional_evidence' });
  expect(t[3]).toEqual({ key: 'review', state: 'current', note: i18n.t('case.note.additionalEvidence') });
});

test('rejected ends at a failed decision without a certificate step', () => {
  expect(states(buildTimeline({ ...base, status: 'rejected' }))).toEqual([
    'draft:done', 'payment:done', 'submitted:done', 'review:done', 'decision:failed',
  ]);
});

test('certified', () => {
  expect(states(buildTimeline({ ...base, status: 'certified' }))).toEqual([
    'draft:done', 'payment:done', 'submitted:done', 'review:done', 'decision:done', 'certificate:done',
  ]);
});
```

`mobile/src/lib/__tests__/notifications.test.ts`:

```ts
jest.mock('../supabase', () => ({ supabase: {} }));
import i18n from '../i18n';
import { notificationText } from '../notifications';

beforeAll(() => i18n.changeLanguage('en'));
const n = (type: string, payload: Record<string, unknown>) => ({ id: '1', type, payload, created_at: '2026-10-05T10:00:00Z', read_at: null });

test('status change', () => {
  expect(notificationText(n('status_changed', { to: 'additional_evidence' })))
    .toBe(i18n.t('notifications.status_changed', { status: i18n.t('status.additional_evidence') }));
});

test('payment received in major units', () => {
  expect(notificationText(n('payment_received', { amount: 15000, currency: 'USD' })))
    .toBe(i18n.t('notifications.payment_received', { amount: '150 USD' }));
});

test('unknown types fall back to a generic text', () => {
  expect(notificationText(n('something_new', {}))).toBe(i18n.t('notifications.generic'));
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest cases notifications`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement the libraries**

`mobile/src/lib/cases.ts`:

```ts
import type { AppStatus, Application } from './applications';
import i18n, { formatDate } from './i18n';
import { supabase } from './supabase';

export type StepState = 'done' | 'current' | 'upcoming' | 'failed';
export interface TimelineStep { key: 'draft' | 'payment' | 'submitted' | 'review' | 'decision' | 'certificate'; state: StepState; note: string }

const IN_REVIEW: AppStatus[] = ['under_review', 'additional_evidence', 'committee_review', 'appeal'];
const DECIDED: AppStatus[] = ['approved', 'rejected', 'certified'];

export function buildTimeline(i: {
  status: AppStatus; createdAt: string; submittedAt: string | null; updatedAt: string; paidAt: string | null; paidAmount: string | null;
}): TimelineStep[] {
  const t = i18n.t.bind(i18n);
  const d = (iso: string | null) => formatDate(iso, false);
  const decided = DECIDED.includes(i.status);
  const reviewNote =
    i.status === 'additional_evidence' ? t('case.note.additionalEvidence')
    : i.status === 'committee_review' ? t('case.note.committee')
    : i.status === 'appeal' ? t('case.note.appeal')
    : IN_REVIEW.includes(i.status) ? t('case.note.now')
    : decided ? t('case.note.finished', { date: d(i.updatedAt) }) : t('case.note.waiting');

  const steps: TimelineStep[] = [
    { key: 'draft', state: 'done', note: d(i.createdAt) },
    { key: 'payment', state: i.paidAt ? 'done' : 'upcoming', note: i.paidAt ? `${i.paidAmount ?? ''} · ${d(i.paidAt)}` : t('case.note.waiting') },
    { key: 'submitted', state: i.submittedAt ? 'done' : 'current', note: i.submittedAt ? d(i.submittedAt) : t('case.note.now') },
    { key: 'review', state: decided ? 'done' : IN_REVIEW.includes(i.status) ? 'current' : 'upcoming', note: reviewNote },
  ];
  if (i.status === 'rejected') {
    steps.push({ key: 'decision', state: 'failed', note: t('case.note.rejected', { date: d(i.updatedAt) }) });
    return steps;
  }
  steps.push({ key: 'decision', state: decided ? 'done' : 'upcoming', note: decided ? t('case.note.approved', { date: d(i.updatedAt) }) : t('case.note.waiting') });
  steps.push({ key: 'certificate', state: i.status === 'certified' ? 'done' : 'upcoming', note: i.status === 'certified' ? t('case.note.issued', { date: d(i.updatedAt) }) : t('case.note.afterApproval') });
  return steps;
}

export interface CaseInfo {
  app: Application;
  payment: { status: string; amount: number; currency: string; created_at: string } | null;
  record: { record_id: string; certificate_number: string | null } | null;
  requests: { id: string; message: string; due_at: string | null; resolved_at: string | null; created_at: string }[];
  unreadMessages: number;
}

export async function loadCase(appId: string, userId: string): Promise<CaseInfo> {
  const { data: app, error } = await supabase.from('applications').select('*').eq('id', appId).maybeSingle();
  if (error) throw error;
  if (!app) throw new Error('APPLICATION_NOT_FOUND');
  const [pay, rec, req, unread] = await Promise.all([
    supabase.from('payments').select('status, amount, currency, created_at').eq('application_id', appId).eq('status', 'paid').maybeSingle(),
    supabase.from('records').select('record_id, certificates(certificate_number, revoked_at)').eq('application_id', appId).maybeSingle(),
    supabase.from('evidence_requests').select('id, message, due_at, resolved_at, created_at').eq('application_id', appId).order('created_at', { ascending: false }),
    supabase.from('messages').select('id', { count: 'exact', head: true }).eq('application_id', appId).neq('sender_id', userId).is('read_at', null),
  ]);
  const certs = (rec.data as unknown as { certificates: { certificate_number: string; revoked_at: string | null }[] | null } | null)?.certificates ?? [];
  const active = certs.find((c) => !c.revoked_at);
  return {
    app,
    payment: pay.data ?? null,
    record: rec.data ? { record_id: rec.data.record_id, certificate_number: active?.certificate_number ?? null } : null,
    requests: req.data ?? [],
    unreadMessages: unread.count ?? 0,
  };
}

export async function resubmitAfterEvidence(appId: string): Promise<void> {
  const { error } = await supabase.rpc('transition_application', { p_app: appId, p_to: 'under_review', p_reason: 'additional evidence provided' });
  if (error) throw error;
}
```

`mobile/src/lib/messages.ts`:

```ts
import { supabase } from './supabase';

export interface Message { id: string; body: string; sender_id: string; created_at: string; read_at: string | null }

export async function loadMessages(appId: string): Promise<Message[]> {
  const { data, error } = await supabase.from('messages').select('id, body, sender_id, created_at, read_at').eq('application_id', appId).order('created_at');
  if (error) throw error;
  return data ?? [];
}

export async function sendMessage(appId: string, body: string): Promise<void> {
  const { error } = await supabase.from('messages').insert({ application_id: appId, body: body.trim() });
  if (error) throw error;
}

export async function markMessagesRead(appId: string, userId: string): Promise<void> {
  await supabase.from('messages').update({ read_at: new Date().toISOString() })
    .eq('application_id', appId).neq('sender_id', userId).is('read_at', null);
}
```

`mobile/src/lib/notifications.ts`:

```ts
import { formatMoney } from './applications';
import i18n from './i18n';
import { supabase } from './supabase';

export interface AppNotification { id: string; type: string; payload: Record<string, unknown>; created_at: string; read_at: string | null }

export async function loadNotifications(): Promise<AppNotification[]> {
  const { data, error } = await supabase.from('notifications').select('id, type, payload, created_at, read_at')
    .order('created_at', { ascending: false }).limit(100);
  if (error) throw error;
  return (data ?? []) as AppNotification[];
}

export async function unreadNotificationCount(userId: string): Promise<number> {
  const { count } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('read_at', null);
  return count ?? 0;
}

export async function markNotificationsRead(userId: string): Promise<void> {
  await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', userId).is('read_at', null);
}

export function notificationText(n: AppNotification): string {
  const t = i18n.t.bind(i18n);
  if (n.type === 'status_changed') return t('notifications.status_changed', { status: t(`status.${String(n.payload.to)}`) });
  if (n.type === 'payment_received') {
    return t('notifications.payment_received', { amount: formatMoney(Number(n.payload.amount), String(n.payload.currency)) });
  }
  return t('notifications.generic');
}
```

- [ ] **Step 4: Status screen** — replace `mobile/src/app/application/[id]/status.tsx`:

```tsx
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EvidenceUploader } from '../../../components/EvidenceUploader';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { Badge, Button, ErrorText, InfoBox } from '../../../components/ui';
import { formatMoney, statusBadge } from '../../../lib/applications';
import { buildTimeline, loadCase, resubmitAfterEvidence, type CaseInfo } from '../../../lib/cases';
import { openCertificate } from '../../../lib/certificates';
import { demoRpc } from '../../../lib/demo';
import { errorMessage } from '../../../lib/errors';
import { formatDate } from '../../../lib/i18n';
import { useSession } from '../../../lib/session';
import { colors, fonts, shadow } from '../../../theme';

const DEMO_TOOLS = __DEV__ && process.env.EXPO_PUBLIC_DEMO_TOOLS === '1';

export default function StatusScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useSession();
  const [info, setInfo] = useState<CaseInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    try {
      const c = await loadCase(id, session.user.id);
      if (c.app.status === 'draft') {
        router.replace({ pathname: '/application/[id]/wizard/[step]', params: { id, step: String(c.app.current_step) } });
        return;
      }
      setInfo(c);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id, session, router]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try { await fn(); await load(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  };

  if (!info) {
    return (
      <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: colors.bg }}>
        {error ? <><ErrorText>{error}</ErrorText><Button title={t('common.toCabinet')} onPress={() => router.replace('/(tabs)/cabinet')} /></> : <ActivityIndicator color={colors.navy} />}
      </SafeAreaView>
    );
  }

  const { app, payment, record, requests, unreadMessages } = info;
  const badge = statusBadge(app.status);
  const steps = buildTimeline({
    status: app.status, createdAt: app.created_at, submittedAt: app.submitted_at, updatedAt: app.updated_at,
    paidAt: payment?.created_at ?? null, paidAmount: payment ? formatMoney(payment.amount, payment.currency) : null,
  });
  const openRequests = requests.filter((r) => !r.resolved_at);
  const needsEvidence = app.status === 'additional_evidence';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <ScrollView>
        <View style={{ padding: 20, paddingTop: 8, gap: 12, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.chip }}>
          <ScreenHeader onBack={() => router.replace('/(tabs)/cabinet')} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: colors.muted }}>{app.application_number}</Text>
            <Badge label={badge.label} fg={badge.fg} bg={badge.bg} />
          </View>
          <Text style={{ fontFamily: fonts.heading, fontSize: 21, lineHeight: 26, color: colors.navy }}>{app.title ?? t('common.untitled')}</Text>
          {DEMO_TOOLS && (app.status === 'under_review' || app.status === 'committee_review') && (
            <Button title={t('case.demoApprove')} kind="navy" height={44} loading={busy === 'demo'}
              onPress={() => run('demo', async () => { const { error: e } = await demoRpc('demo_decide', id); if (e) throw e; })} />
          )}
        </View>

        <View style={{ padding: 20, gap: 16 }}>
          <ErrorText>{error}</ErrorText>

          {needsEvidence && (
            <View style={{ backgroundColor: colors.warningBg, borderRadius: 18, padding: 16, gap: 10 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: colors.warning }}>{t('case.evidenceRequested')}</Text>
              {openRequests.map((r) => (
                <View key={r.id} style={{ gap: 4 }}>
                  <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.navy }}>{r.message}</Text>
                  {r.due_at && <Text style={{ fontFamily: fonts.semibold, fontSize: 12, color: colors.warning }}>{t('case.dueBy', { date: formatDate(r.due_at) })}</Text>}
                </View>
              ))}
            </View>
          )}

          <View style={{ backgroundColor: colors.white, borderRadius: 18, paddingVertical: 18, paddingHorizontal: 16, ...shadow }}>
            {steps.map((s, i) => {
              const dot = s.state === 'done' ? colors.navy : s.state === 'current' ? colors.red : s.state === 'failed' ? colors.redDark : colors.white;
              const border = s.state === 'upcoming' ? '#C3CBD6' : dot;
              return (
                <View key={s.key} style={{ flexDirection: 'row', gap: 14 }}>
                  <View style={{ alignItems: 'center' }}>
                    <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: border, backgroundColor: dot }} />
                    {i < steps.length - 1 && <View style={{ width: 2, flex: 1, minHeight: 22, backgroundColor: colors.line }} />}
                  </View>
                  <View style={{ gap: 2, paddingBottom: 16, flex: 1 }}>
                    <Text style={{ fontFamily: s.state === 'current' ? fonts.bold : fonts.semibold, fontSize: 15, color: s.state === 'upcoming' ? '#7A8899' : s.state === 'failed' ? colors.redDark : colors.navy }}>
                      {t(`case.timeline.${s.key}`)}
                    </Text>
                    <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: colors.muted }}>{s.note}</Text>
                  </View>
                </View>
              );
            })}
          </View>

          {needsEvidence && (
            <View style={{ backgroundColor: colors.white, borderRadius: 18, padding: 16, gap: 14, ...shadow }}>
              <Text style={{ fontFamily: fonts.heading, fontSize: 16, color: colors.navy }}>{t('case.addEvidence')}</Text>
              <EvidenceUploader appId={app.id} categoryId={app.category_id} editable />
              <Button title={t('case.resubmit')} kind="red" height={52} loading={busy === 'resubmit'}
                onPress={() => run('resubmit', () => resubmitAfterEvidence(app.id))} />
            </View>
          )}

          <Pressable onPress={() => router.push({ pathname: '/application/[id]/messages', params: { id: app.id } })} accessibilityRole="button"
            style={{ backgroundColor: colors.white, borderRadius: 18, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12, ...shadow }}>
            <Text style={{ flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.navy }}>{t('case.messages')}</Text>
            {unreadMessages > 0 && <Badge label={String(unreadMessages)} fg={colors.white} bg={colors.red} />}
          </Pressable>

          {app.status === 'certified' && record && (
            <View style={{ backgroundColor: colors.navy, borderRadius: 20, padding: 20, gap: 12 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 11, letterSpacing: 2, color: colors.accentOnNavy }}>CERTIFICATE OF WORLD RECORD</Text>
              <Text style={{ fontFamily: fonts.heading, fontSize: 18, lineHeight: 24, color: colors.white }}>{t('case.registered')}</Text>
              <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.onNavySoft }}>
                {record.record_id}{record.certificate_number ? ` · ${t('case.certificateNo', { number: record.certificate_number })}` : ''}
              </Text>
              <Button title={t('case.downloadCertificate')} kind="red" height={48} loading={busy === 'cert'}
                onPress={() => run('cert', () => openCertificate(record.record_id))} />
              <Button title={t('case.openRecord')} kind="ghost" height={44}
                onPress={() => router.push({ pathname: '/record/[recordId]', params: { recordId: record.record_id } })} />
            </View>
          )}
          {app.status === 'rejected' && <InfoBox>{t('case.rejectedHint')}</InfoBox>}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
```

- [ ] **Step 5: Messages screen** — `mobile/src/app/application/[id]/messages.tsx`:

```tsx
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { Button, ErrorText } from '../../../components/ui';
import { errorMessage } from '../../../lib/errors';
import { formatDate } from '../../../lib/i18n';
import { loadMessages, markMessagesRead, sendMessage, type Message } from '../../../lib/messages';
import { useSession } from '../../../lib/session';
import { colors, fonts, radii } from '../../../theme';

export default function MessagesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const { session } = useSession();
  const me = session?.user.id;
  const [list, setList] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scroll = useRef<ScrollView>(null);

  const load = useCallback(async () => {
    if (!me) return;
    try {
      setList(await loadMessages(id));
      await markMessagesRead(id, me);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id, me]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [load]);

  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await sendMessage(id, text);
      setText('');
      await load();
      scroll.current?.scrollToEnd({ animated: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ padding: 20, paddingBottom: 8 }}><ScreenHeader title={t('case.messages')} /></View>
        <ScrollView ref={scroll} contentContainerStyle={{ padding: 20, gap: 10 }} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
          {list.length === 0 && <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('messages.empty')}</Text>}
          {list.map((m) => {
            const mine = m.sender_id === me;
            return (
              <View key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '85%', gap: 4 }}>
                {!mine && <Text style={{ fontFamily: fonts.bold, fontSize: 11, color: colors.muted }}>{t('messages.fromGbr')}</Text>}
                <View style={{ backgroundColor: mine ? colors.navy : colors.white, borderRadius: radii.card, padding: 12 }}>
                  <Text style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, color: mine ? colors.white : colors.navy }}>{m.body}</Text>
                </View>
                <Text style={{ fontFamily: fonts.regular, fontSize: 11, color: colors.mutedLight, alignSelf: mine ? 'flex-end' : 'flex-start' }}>{formatDate(m.created_at)}</Text>
              </View>
            );
          })}
        </ScrollView>
        <View style={{ padding: 12, gap: 8, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.white }}>
          <ErrorText>{error}</ErrorText>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
            <TextInput value={text} onChangeText={setText} multiline maxLength={5000} placeholder={t('messages.placeholder')} placeholderTextColor={colors.mutedLight}
              accessibilityLabel={t('messages.placeholder')}
              style={{ flex: 1, minHeight: 44, maxHeight: 120, borderRadius: radii.button, borderWidth: 1, borderColor: colors.line2, paddingHorizontal: 12, paddingVertical: 10, fontFamily: fonts.medium, fontSize: 15, color: colors.navy }} />
            <View style={{ width: 110 }}><Button title={t('messages.send')} onPress={send} loading={busy} disabled={!text.trim()} height={44} /></View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
```

- [ ] **Step 6: Notifications screen** — `mobile/src/app/notifications.tsx`:

```tsx
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../components/ScreenHeader';
import { ErrorText } from '../components/ui';
import { errorMessage } from '../lib/errors';
import { formatDate } from '../lib/i18n';
import { loadNotifications, markNotificationsRead, notificationText, type AppNotification } from '../lib/notifications';
import { useSession } from '../lib/session';
import { colors, fonts, radii, shadow } from '../theme';

export default function NotificationsScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { session } = useSession();
  const [list, setList] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    if (!session) return;
    loadNotifications()
      .then((items) => { setList(items); return markNotificationsRead(session.user.id); })
      .catch((e) => setError(errorMessage(e)));
  }, [session]));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
        <ScreenHeader title={t('notifications.title')} />
        {list === null && !error && <ActivityIndicator color={colors.navy} />}
        <ErrorText>{error}</ErrorText>
        {list?.length === 0 && <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('notifications.empty')}</Text>}
        {list?.map((n) => {
          const appId = typeof n.payload.application_id === 'string' ? n.payload.application_id : null;
          return (
            <Pressable key={n.id} disabled={!appId} accessibilityRole="button"
              onPress={() => appId && router.push({ pathname: '/application/[id]/status', params: { id: appId } })}
              style={{ backgroundColor: colors.white, borderRadius: radii.card, padding: 16, gap: 6, borderLeftWidth: n.read_at ? 0 : 4, borderLeftColor: colors.red, ...shadow }}>
              <Text style={{ fontFamily: fonts.semibold, fontSize: 15, lineHeight: 21, color: colors.navy }}>{notificationText(n)}</Text>
              <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{formatDate(n.created_at)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}
```

- [ ] **Step 7: Cabinet bell** — in `mobile/src/app/(tabs)/cabinet.tsx` load `unreadNotificationCount(userId)` together with the applications; put a 44 px round bell button (inline stroke SVG bell, same as `Cabinet.dc.html`) right of the greeting, with a 9 px red dot when the count is > 0; `accessibilityLabel={t('notifications.title')}`; press → `router.push('/notifications')`. Use `statusBadge(a.status)` for the badges. Add the `bell` icon to `components/Icon.tsx` (`IconName` gets `'bell'`; paths `M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9` and `M10.3 21a1.94 1.94 0 0 0 3.4 0`).

Keys (en / ru):
- `case.timeline.draft` "Draft" / "Черновик"; `.payment` "Payment" / "Оплата"; `.submitted` "Submitted and checked automatically" / "Подана и проверена автоматически"; `.review` "Expert review" / "Рассмотрение экспертом"; `.decision` "Decision" / "Решение"; `.certificate` "Certificate" / "Сертификат"
- `case.note.waiting` "pending" / "ожидается"; `.now` "now" / "сейчас"; `.additionalEvidence` "additional evidence requested" / "запрошены дополнительные доказательства"; `.committee` "with the committee" / "у комиссии"; `.appeal` "appeal in progress" / "идёт апелляция"; `.finished` "finished {{date}}" / "завершено {{date}}"; `.approved` "approved {{date}}" / "одобрено {{date}}"; `.rejected` "rejected {{date}}" / "отклонено {{date}}"; `.issued` "issued {{date}}" / "выпущен {{date}}"; `.afterApproval` "after approval" / "после одобрения"
- `case.evidenceRequested` "The expert asks for more evidence" / "Эксперт просит дополнительные доказательства"; `case.dueBy` "Due by {{date}}" / "Срок: {{date}}"; `case.addEvidence` "Add evidence" / "Добавьте доказательства"; `case.resubmit` "Send for review again" / "Отправить на повторное рассмотрение"; `case.messages` "Messages" / "Сообщения"; `case.registered` "Record registered" / "Рекорд зарегистрирован"; `case.certificateNo` "certificate {{number}}" / "сертификат {{number}}"; `case.downloadCertificate` "Download certificate (PDF)" / "Скачать сертификат (PDF)"; `case.openRecord` "Open the record card" / "Открыть карточку рекорда"; `case.rejectedHint` "The application was rejected. See the messages for the expert's explanation." / "Заявка отклонена. Пояснение эксперта — в сообщениях."; `case.demoApprove` "Demo: approve the application" / "Демо: одобрить заявку"
- `messages.empty` "No messages yet. Write to GBR if you have a question about the application." / "Сообщений пока нет. Напишите в GBR, если есть вопрос по заявке."; `messages.fromGbr` "GBR" / "GBR"; `messages.placeholder` "Message" / "Сообщение"; `messages.send` "Send" / "Отправить"
- `notifications.title` "Notifications" / "Уведомления"; `notifications.empty` "No notifications yet." / "Уведомлений пока нет."; `notifications.status_changed` "Application status: {{status}}" / "Статус заявки: {{status}}"; `notifications.payment_received` "Payment received: {{amount}}" / "Оплата получена: {{amount}}"; `notifications.generic` "Update on your application" / "Обновление по заявке"

- [ ] **Step 8: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS (4 + 3 new).

Manual: with `EXPO_PUBLIC_DEMO_TOOLS=1` (default from `write-env.sh`) a submitted case shows the timeline; «Демо: одобрить заявку» → certified → «Скачать сертификат (PDF)» opens the PDF (decide via `demo_decide` creates no PDF — the button shows "The certificate is not ready yet."; the real PDF path is exercised in Plan 3c through `decide`); to see additional evidence, run in Studio's SQL editor (as postgres): `update public.applications set status = 'additional_evidence' where id = '<app>'; insert into public.evidence_requests (application_id, requested_by, message) values ('<app>', '<any user id>', 'Please add the judges'' protocol');` → the case shows the request, the uploader and «Отправить на повторное рассмотрение» → status under review. Messages: send one → appears on the right; insert a staff reply in Studio (`insert into messages (application_id, sender_id, body) …` with another user id) → appears on the left within 10 s and the unread badge clears. Notifications: the bell shows a dot after any status change and the list opens the case.

- [ ] **Step 9: Commit**

```bash
git add mobile && git commit -m "feat(mobile): case timeline, evidence requests and resubmission, messages, notifications, certificate download"
```

---
### Task 9: Account — password reset, Profile & Security, language, draft deletion, account deletion

**Files:**
- Create: `mobile/src/lib/account.ts`, `mobile/src/lib/__tests__/account.test.ts`, `mobile/src/components/LanguagePicker.tsx`, `mobile/src/app/profile.tsx`, `mobile/src/app/auth/forgot.tsx`, `mobile/src/app/auth/reset.tsx`
- Modify: `mobile/src/lib/supabase.ts` (`flowType: 'pkce'`), `mobile/src/app/auth/sign-in.tsx` (link "Forgot password?"), `mobile/src/app/(tabs)/cabinet.tsx` (profile button, delete-draft action, remove the sign-out link — it moves to the profile), `supabase/config.toml` (auth redirect URLs), locale files

**Interfaces:**
- Consumes: `callFunction` (Task 0); `errorMessage`, `setLanguage`, `LANGUAGES`, `Lang` (Task 1); `ScreenHeader` (Task 2); function `account-delete` (`POST {confirm: 'DELETE'}` → `{deleted, deleted_drafts, kept_applications, storage_cleanup_failed}`; `STAFF_ACCOUNT` 409).
- Produces:
  - `interface Profile { full_name: string | null; country_code: string | null; phone: string | null; locale: string }`
  - `loadProfile(userId: string): Promise<Profile>`, `saveProfile(userId: string, p: Pick<Profile, 'full_name' | 'country_code' | 'phone'>): Promise<void>`
  - `deleteDraft(appId: string): Promise<void>` — throws the PostgREST error (callers show it with `errorMessage(e, DRAFT_DELETE_ERRORS)`), `DRAFT_DELETE_ERRORS = { PG_23503: 'errors.DRAFT_HAS_PAYMENT', IMMUTABLE_ROW: 'errors.DRAFT_WITNESS_SIGNED' }`
  - `deleteAccount(): Promise<{ deleted_drafts: number; kept_applications: number }>` — calls `account-delete`, then signs out locally.
  - `<LanguagePicker userId? />` — four chips (`languages.<code>` labels), calls `setLanguage`.

- [ ] **Step 1: Write the failing test** — `mobile/src/lib/__tests__/account.test.ts`:

```ts
import { deleteAccount, deleteDraft, DRAFT_DELETE_ERRORS } from '../account';

const callFunction = jest.fn();
jest.mock('../functions', () => ({ callFunction: (...a: unknown[]) => callFunction(...a) }));

const signOut = jest.fn(async () => ({ error: null }));
let deleteResult: { error: { message: string; code: string } | null } = { error: null };
const eq = jest.fn(async () => deleteResult);
jest.mock('../supabase', () => ({
  supabase: { auth: { signOut: () => signOut() }, from: () => ({ delete: () => ({ eq }) }) },
}));

test('deleteAccount confirms with DELETE and signs out locally', async () => {
  callFunction.mockResolvedValue({ deleted: true, deleted_drafts: 2, kept_applications: 1, storage_cleanup_failed: 0 });
  expect(await deleteAccount()).toEqual({ deleted_drafts: 2, kept_applications: 1 });
  expect(callFunction).toHaveBeenCalledWith('account-delete', { body: { confirm: 'DELETE' } });
  expect(signOut).toHaveBeenCalled();
});

test('deleteAccount does not sign out when the server refuses', async () => {
  signOut.mockClear();
  callFunction.mockRejectedValue(Object.assign(new Error('x'), { code: 'STAFF_ACCOUNT' }));
  await expect(deleteAccount()).rejects.toBeTruthy();
  expect(signOut).not.toHaveBeenCalled();
});

test('deleteDraft throws the database error for the caller to translate', async () => {
  deleteResult = { error: { message: 'update or delete on table "applications" violates foreign key', code: '23503' } };
  await expect(deleteDraft('app')).rejects.toMatchObject({ code: '23503' });
  expect(eq).toHaveBeenCalledWith('id', 'app');
  expect(DRAFT_DELETE_ERRORS.PG_23503).toBe('errors.DRAFT_HAS_PAYMENT');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd mobile && npx jest account`
Expected: FAIL — `Cannot find module '../account'`.

- [ ] **Step 3: Implement** — `mobile/src/lib/account.ts`:

```ts
import { callFunction } from './functions';
import { supabase } from './supabase';

export interface Profile { full_name: string | null; country_code: string | null; phone: string | null; locale: string }

export async function loadProfile(userId: string): Promise<Profile> {
  const { data, error } = await supabase.from('profiles').select('full_name, country_code, phone, locale').eq('id', userId).single();
  if (error) throw error;
  return data;
}

export async function saveProfile(userId: string, p: Pick<Profile, 'full_name' | 'country_code' | 'phone'>): Promise<void> {
  const { error } = await supabase.from('profiles').update({
    full_name: p.full_name?.trim() || null,
    country_code: p.country_code,
    phone: p.phone?.trim() || null,
  }).eq('id', userId);
  if (error) throw error;
}

export const DRAFT_DELETE_ERRORS = { PG_23503: 'errors.DRAFT_HAS_PAYMENT', IMMUTABLE_ROW: 'errors.DRAFT_WITNESS_SIGNED' };

export async function deleteDraft(appId: string): Promise<void> {
  const { error } = await supabase.from('applications').delete().eq('id', appId);
  if (error) throw error;
}

export async function deleteAccount(): Promise<{ deleted_drafts: number; kept_applications: number }> {
  const out = await callFunction<{ deleted_drafts: number; kept_applications: number }>('account-delete', { body: { confirm: 'DELETE' } });
  await supabase.auth.signOut();
  return { deleted_drafts: out.deleted_drafts, kept_applications: out.kept_applications };
}
```

`mobile/src/components/LanguagePicker.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { currentLang, LANGUAGES, setLanguage } from '../lib/i18n';
import { Chip } from './ui';

export function LanguagePicker({ userId }: { userId?: string }) {
  const { t, i18n } = useTranslation();
  const active = currentLang();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} key={i18n.language}>
      {LANGUAGES.map((l) => (
        <Chip key={l} label={t(`languages.${l}`)} active={active === l} onPress={() => setLanguage(l, { userId })} />
      ))}
    </View>
  );
}
```

- [ ] **Step 4: PKCE and redirect URLs** — in `mobile/src/lib/supabase.ts` add `flowType: 'pkce'` to the `auth` options. In `supabase/config.toml` under `[auth]` set `additional_redirect_urls = ["https://127.0.0.1:3000", "gbr://**", "exp://**", "http://localhost:8090/**"]`, then `supabase stop && supabase start` (Docker keeps the data; re-run `npm run demo:setup` only if records are missing).

- [ ] **Step 5: Password reset screens**

`mobile/src/app/auth/forgot.tsx`:

```tsx
import * as Linking from 'expo-linking';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Button, ErrorText, Field, InfoBox } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import { colors } from '../../theme';

export default function ForgotScreen() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: Linking.createURL('/auth/reset') });
    setBusy(false);
    if (e) setError(errorMessage(e));
    else setSent(true); // same message whether or not the account exists
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={t('auth.forgotTitle')} />
        {sent ? (
          <InfoBox>{t('auth.forgotSent', { email: email.trim() })}</InfoBox>
        ) : (
          <>
            <Field label={t('auth.email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
            <ErrorText>{error}</ErrorText>
            <Button title={t('auth.forgotSend')} onPress={send} loading={busy} disabled={!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
```

`mobile/src/app/auth/reset.tsx`:

```tsx
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Button, ErrorText, Field } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import { colors } from '../../theme';

export default function ResetScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { code } = useLocalSearchParams<{ code?: string }>();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!code) return setError(t('auth.resetLinkInvalid'));
    supabase.auth.exchangeCodeForSession(code).then(({ error: e }) => (e ? setError(t('auth.resetLinkInvalid')) : setReady(true)));
  }, [code, t]);

  const save = async () => {
    if (password.length < 8) return setError(t('auth.passwordTooShort'));
    if (password !== repeat) return setError(t('auth.passwordsDiffer'));
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (e) return setError(errorMessage(e));
    router.replace('/(tabs)/cabinet');
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={t('auth.resetTitle')} onBack={() => router.replace('/(tabs)/cabinet')} />
        {!ready && !error && <ActivityIndicator color={colors.navy} />}
        {ready && (
          <>
            <Field label={t('auth.newPassword')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
            <Field label={t('auth.repeatPassword')} value={repeat} onChangeText={setRepeat} secureTextEntry autoComplete="new-password" />
            <Button title={t('auth.savePassword')} onPress={save} loading={busy} />
          </>
        )}
        <ErrorText>{error}</ErrorText>
      </ScrollView>
    </SafeAreaView>
  );
}
```

In `auth/sign-in.tsx` (or `AuthForm.tsx` in sign-in mode) add a text button `t('auth.forgotLink')` → `router.push('/auth/forgot')`.

- [ ] **Step 6: Profile & Security** — `mobile/src/app/profile.tsx`:

```tsx
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LanguagePicker } from '../components/LanguagePicker';
import { ScreenHeader } from '../components/ScreenHeader';
import { Button, Chip, ErrorText, Field, InfoBox } from '../components/ui';
import { deleteAccount, loadProfile, saveProfile, type Profile } from '../lib/account';
import { errorMessage } from '../lib/errors';
import { loc } from '../lib/records';
import { useSession } from '../lib/session';
import { supabase } from '../lib/supabase';
import { colors, fonts, radii } from '../theme';

export default function ProfileScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { session, loading } = useSession();
  const userId = session?.user.id;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [countries, setCountries] = useState<{ code: string; name: unknown }[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmWord, setConfirmWord] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!userId) return;
    loadProfile(userId).then(setProfile).catch((e) => setError(errorMessage(e)));
    supabase.from('countries').select('code, name').then(({ data }) => setCountries(data ?? []));
  }, [userId]);

  useEffect(() => { if (!loading && !session) router.replace('/(tabs)/cabinet'); }, [loading, session, router]);

  if (!profile || !userId) {
    return <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={colors.navy} /><ErrorText>{error}</ErrorText></SafeAreaView>;
  }

  const save = async () => {
    setSaving(true); setError(null); setMessage(null);
    try { await saveProfile(userId, profile); setMessage(t('profile.saved')); } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); }
  };

  const doDelete = async () => {
    setDeleting(true); setError(null);
    try {
      const out = await deleteAccount();
      const text = t('profile.deletedText', { drafts: out.deleted_drafts, kept: out.kept_applications });
      if (Platform.OS === 'web') window.alert(text); else Alert.alert(t('profile.deletedTitle'), text);
      router.replace('/');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  const signOut = async () => { await supabase.auth.signOut(); router.replace('/(tabs)/cabinet'); };
  const word = t('profile.deleteWord');

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={t('profile.title')} />
        <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{session?.user.email}</Text>
        <Field label={t('profile.fullName')} value={profile.full_name ?? ''} onChangeText={(v) => setProfile({ ...profile, full_name: v })} autoComplete="name" />
        <InfoBox>{t('profile.fullNameHint')}</InfoBox>
        <View style={{ gap: 8 }}>
          <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{t('profile.country')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {countries.map((c) => <Chip key={c.code} label={loc(c.name, c.code)} active={profile.country_code === c.code} onPress={() => setProfile({ ...profile, country_code: c.code })} />)}
          </View>
        </View>
        <Field label={t('profile.phone')} value={profile.phone ?? ''} onChangeText={(v) => setProfile({ ...profile, phone: v })} keyboardType="phone-pad" autoComplete="tel" />
        <Button title={t('common.save')} onPress={save} loading={saving} />
        {message && <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.success }}>{message}</Text>}

        <View style={{ gap: 8 }}>
          <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{t('profile.language')}</Text>
          <LanguagePicker userId={userId} />
        </View>

        <Button title={t('profile.signOut')} kind="ghost" onPress={signOut} />

        <View style={{ borderWidth: 1, borderColor: '#F2C4CC', borderRadius: radii.card, padding: 16, gap: 12 }}>
          <Text style={{ fontFamily: fonts.heading, fontSize: 16, color: colors.redDark }}>{t('profile.deleteTitle')}</Text>
          <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.navy }}>{t('profile.deleteExplain')}</Text>
          <Field label={t('profile.deleteTypeWord', { word })} value={confirmWord} onChangeText={setConfirmWord} autoCapitalize="characters" />
          <Button title={t('profile.deleteButton')} kind="red" onPress={doDelete} loading={deleting} disabled={confirmWord.trim().toUpperCase() !== word.toUpperCase()} />
        </View>
        <ErrorText>{error}</ErrorText>
      </ScrollView>
    </SafeAreaView>
  );
}
```

- [ ] **Step 7: Cabinet changes** — in `mobile/src/app/(tabs)/cabinet.tsx`: a 44 px round button with the `user` icon next to the bell → `router.push('/profile')` (`accessibilityLabel={t('profile.title')}`); remove the bottom "Sign out" link; on each draft card add a small «Удалить черновик» text button (`t('cabinet.deleteDraft')`, red, bottom-right) that asks for confirmation (`Alert.alert(t('cabinet.deleteDraftTitle'), t('cabinet.deleteDraftText'), [cancel, { text: t('common.delete'), style: 'destructive', onPress }])`; on web `window.confirm`) and then `deleteDraft(a.id)`; errors → `setError(errorMessage(e, DRAFT_DELETE_ERRORS))`; success → reload.

Keys (en / ru):
- `languages.en` "English" / "English"; `languages.ru` "Русский" / "Русский"; `languages.kk` "Қазақша" / "Қазақша"; `languages.tr` "Türkçe" / "Türkçe" (native names in both files)
- `auth.forgotLink` "Forgot password?" / "Забыли пароль?"; `auth.forgotTitle` "Reset password" / "Сброс пароля"; `auth.forgotSend` "Send reset link" / "Отправить ссылку"; `auth.forgotSent` "If an account exists for {{email}}, we've sent a link to reset the password." / "Если аккаунт с адресом {{email}} существует, мы отправили ссылку для сброса пароля."; `auth.resetTitle` "New password" / "Новый пароль"; `auth.resetLinkInvalid` "The reset link is invalid or has expired. Request a new one." / "Ссылка для сброса недействительна или устарела. Запросите новую."; `auth.newPassword` "New password" / "Новый пароль"; `auth.repeatPassword` "Repeat the password" / "Повторите пароль"; `auth.savePassword` "Save password" / "Сохранить пароль"; `auth.passwordTooShort` "At least 8 characters." / "Не меньше 8 символов."; `auth.passwordsDiffer` "The passwords don't match." / "Пароли не совпадают."; `auth.email` reuse if it exists from Task 1 (else en "E-mail" / ru "E-mail")
- `profile.title` "Profile & security" / "Профиль и безопасность"; `profile.fullName` "Full name" / "Полное имя"; `profile.fullNameHint` "This name is printed on certificates and shown in the public registry for records you submit from now on." / "Это имя печатается в сертификатах и показывается в публичном реестре для заявок, поданных после изменения."; `profile.country` "Country" / "Страна"; `profile.phone` "Phone" / "Телефон"; `profile.saved` "Saved" / "Сохранено"; `profile.language` "Language" / "Язык"; `profile.signOut` "Sign out" / "Выйти"; `profile.deleteTitle` "Delete account" / "Удаление аккаунта"; `profile.deleteExplain` "Unsubmitted drafts, uploaded draft files and notifications are deleted, your profile is cleared and you can no longer sign in. Submitted applications, payments, published records and certificates stay in the registry, as GBR rules require." / "Неподанные черновики, их файлы и уведомления удаляются, профиль очищается, войти больше будет нельзя. Поданные заявки, платежи, опубликованные рекорды и сертификаты остаются в реестре, как требуют правила GBR."; `profile.deleteWord` "DELETE" / "УДАЛИТЬ"; `profile.deleteTypeWord` "Type {{word}} to confirm" / "Введите {{word}} для подтверждения"; `profile.deleteButton` "Delete my account" / "Удалить мой аккаунт"; `profile.deletedTitle` "Account deleted" / "Аккаунт удалён"; `profile.deletedText` "Deleted drafts: {{drafts}}. Applications kept in the registry: {{kept}}." / "Удалено черновиков: {{drafts}}. Осталось заявок в реестре: {{kept}}."
- `cabinet.deleteDraft` "Delete draft" / "Удалить черновик"; `cabinet.deleteDraftTitle` "Delete the draft?" / "Удалить черновик?"; `cabinet.deleteDraftText` "The draft and its files will be deleted. This can't be undone." / "Черновик и его файлы будут удалены. Это нельзя отменить."

- [ ] **Step 8: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS (3 new).

Manual (Expo web on port 8090, `npm run fn:serve`): profile → change the name and country → Saved; switch the language to English → the whole app switches and `profiles.locale` is `en`; sign out/in → still English. Forgot password → Mailpit (http://127.0.0.1:54324) shows the mail → the link opens `/auth/reset?code=…` on Expo web → new password works for sign-in. Delete a fresh draft → gone; delete a draft with a payment (insert one in Studio) → "This draft has a payment…". Delete account with a test user → signed out, sign-in with the old password fails.

- [ ] **Step 9: Commit**

```bash
git add mobile supabase/config.toml && git commit -m "feat(mobile): password reset, profile and language, draft and account deletion"
```

---
### Task 10: Cleanup, documentation and full verification

**Files:**
- Modify: `supabase/demo/02_demo_flow.sql` (keep only `demo__as_system` helpers + `demo_decide`; drop `demo_pay`/`demo_submit`), `mobile/src/lib/demo.ts`, `mobile/README.md`, `README.md` (mobile section pointer)
- Create: `docs/superpowers/notes/2026-10-05-applicant-app-handoff.md`

**Interfaces:**
- Consumes: everything above.
- Produces: the handoff note for Plan 3c.

- [ ] **Step 1: Trim the demo SQL** — in `supabase/demo/02_demo_flow.sql` delete the `demo_pay` and `demo_submit` functions and add at the top (after the comment header):

```sql
drop function if exists public.demo_pay(uuid);
drop function if exists public.demo_submit(uuid);
```

Keep the header comment, the helper(s) `demo_decide` needs and `demo_decide` itself; update the header comment to say "Only demo_decide remains (dev builds with EXPO_PUBLIC_DEMO_TOOLS=1) until Plan 3c staff mode." In `mobile/src/lib/demo.ts` narrow the type to `'demo_decide'`. Run `npm run demo:setup` and confirm `select proname from pg_proc where proname like 'demo_%'` lists no `demo_pay`/`demo_submit` (`docker exec -i supabase_db_GBR psql -U postgres -d postgres -c "…"`).

- [ ] **Step 2: `mobile/README.md`** — rewrite the run section:

````markdown
# GBR mobile app

## Run locally on a phone (Expo Go)

1. `supabase start` and `npm run demo:setup` (demo records; re-run after `npm run db:reset`).
2. Functions: `cp supabase/functions/.env.example supabase/functions/.env`, set
   - `APP_LINK_BASE=exp://<your Mac's LAN IP>:8081/--` (witness e-mail links then open Expo Go),
   - `CERT_SIGNING_KEY` / `CERT_PUBLIC_KEY` from `npm run cert:keys`,
   - optional Stripe test keys (see "Payments").
   Then `npm run fn:serve` in a separate terminal. E-mails are printed in that terminal while `RESEND_API_KEY` is empty.
3. `npm run demo:start` and scan the QR code with Expo Go (same Wi-Fi as the Mac).

`mobile/scripts/write-env.sh` writes `mobile/.env`: Supabase URL with the LAN IP, anon key, `EXPO_PUBLIC_LINK_BASE` (Expo Go URL) and `EXPO_PUBLIC_DEMO_TOOLS=1` (shows "Demo: approve" on submitted cases until staff mode exists).

## Payments (Stripe test mode)

Put `STRIPE_SECRET_KEY=sk_test_…`, `CHECKOUT_SUCCESS_URL` and `CHECKOUT_CANCEL_URL` (any https page) into `supabase/functions/.env`; run `stripe listen --forward-to http://127.0.0.1:54321/functions/v1/stripe-webhook` and copy the printed `whsec_…` into `STRIPE_WEBHOOK_SECRET`; restart `npm run fn:serve`. Test card: 4242 4242 4242 4242, any future date, any CVC.
Without Stripe, mark a draft as paid for testing in Studio's SQL editor: `insert into public.payments (application_id, amount, currency, status, stripe_session_id) select id, 15000, 'USD', 'paid', 'cs_test_manual_' || id from public.applications where id = '<draft id>';` (amount and currency must equal the category fee).

## Tests

`cd mobile && npm test` (Jest), `npx tsc --noEmit`, `npx expo export --platform web`.

## Languages

English and Russian are complete; Kazakh and Turkish fall back to English. All strings live in `src/locales/{en,ru}.json`; a test fails on Russian text in code.
````

In the root `README.md` add one line under the existing mobile/demo mention: "Mobile app: see `mobile/README.md`."

- [ ] **Step 3: Handoff note for Plan 3c** — `docs/superpowers/notes/2026-10-05-applicant-app-handoff.md`:

```markdown
# Applicant app — handoff notes for Plan 3c (staff mode)

The applicant side of `mobile/` runs on the real backend (Plan 3b). Library layer: `mobile/src/lib/` — `callFunction`/`FunctionError`, `errorMessage` (codes → i18n), `i18n` (en/ru, `formatDate`), `DraftSaver`, `precheck`, `upload/*` (TUS + SHA-256 + `evidence-finalize`), `payments`, `witnesses`, `cases`, `messages`, `notifications`, `account`.

## Plan 3c must

- Replace the dev-only "Demo: approve" button (`demo_decide`, `EXPO_PUBLIC_DEMO_TOOLS`) with staff mode: expert queue, case view, `request_additional_evidence`, `submit_expert_review`, super-admin `assign_expert` and the `decide` function. Then delete `supabase/demo/02_demo_flow.sql` and `mobile/src/lib/demo.ts`.
- Staff features require MFA (aal2): enrol and verify TOTP with `supabase.auth.mfa` before showing staff screens; `has_role()` is false at aal1.
- Messages from staff appear to applicants as "GBR" (no profile joins). Staff UI may show staff names only to super admins.
- Evidence viewing for staff: signed URLs from Storage (`evidence` bucket) — RLS already lets reviewers read objects of cases they can review. Witness statements: select explicit columns, use `witness_statement_audit(witness_id)` for IP/user agent.
- Reuse `EvidenceUploader` read-only (`editable={false}`) for the file list, and `buildTimeline` for the case timeline.

## Known gaps (for 3c/3d)

- True background uploads (app killed) are not supported; an interrupted upload resumes when the user taps "Try again" with the same file (fingerprint = app + size + SHA-256).
- Password reset links from the local stack point at `127.0.0.1` and only work on the Mac (Expo web); real domains come with Plan 3d.
- Only `status_changed` and `payment_received` notifications have texts.
- App name, icons, bundle ids, universal links, dark mode and Sign in with Apple are Plan 3d.
```

- [ ] **Step 4: Full verification**

```bash
cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export
cd .. && npm run demo:setup
```

Expected: every Jest suite passes (report the count), tsc clean, export succeeds.

End-to-end smoke on Expo web (`CI=1 npx expo start --web --port 8090` from `mobile/`, plus `npm run fn:serve`), using a new user: sign up → new application → fill steps 1–7 → upload a photo, a "protocol" PDF and a short video (step 8) → add two witnesses and invite them (step 9) → step 10 checklist → accept rules (11) → mark paid via Studio SQL (README) or pay with Stripe test → step 13 submit → status "under review" → open a witness link from the `fn:serve` log and confirm → «Демо: одобрить заявку» → certified → the record appears in Реестр and in Проверить. Switch the language to English once during the run. Report every step's result in the task report; anything that fails is fixed before committing (use superpowers:systematic-debugging).

- [ ] **Step 5: Commit**

```bash
git add mobile supabase/demo README.md docs/superpowers/notes && git commit -m "chore(mobile): drop demo payment/submit, docs and handoff for staff mode"
```
