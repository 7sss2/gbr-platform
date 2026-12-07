# GBR Staging and CI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every PR is tested by GitHub Actions; every green merge to `main` is deployed to a hosted staging (Supabase Free in Frankfurt + Cloudflare Pages).

**Architecture:** One workflow `ci.yml` with three test jobs (`db`, `web`, `mobile`, path-filtered on PRs) and a `deploy-staging` job (migrations → functions → web → smoke). A scheduled `keepalive.yml` keeps the Free project awake. A one-time Deno script `scripts/staging-bootstrap.ts`, run by the user, prepares the hosted project. Small pure helpers live in `scripts/lib/` with Deno tests run by the existing `npm run scripts:test`.

**Tech Stack:** GitHub Actions, Supabase CLI 2.119.0, Deno 2.9, Node 24, Cloudflare Pages + `wrangler`, `dorny/paths-filter`, `npm:postgres` (Vault SQL from the bootstrap).

**Spec:** `docs/superpowers/specs/2026-10-15-gbr-staging-ci-design.md`

## Global Constraints

- Work on branch `feat/staging-ci` from `main`; one PR at the end. Other Claude sessions may work in the same checkout: run `git status` before each commit and `git add` only this task's paths.
- Versions: Node `24`, Deno `v2.9.x`, Supabase CLI `2.119.0`, `wrangler` pinned to the exact version found in Task 7 Step 1 (never `latest`).
- Staging Supabase region Frankfurt (`eu-central-1`); free tiers only.
- Portal origin is a GitHub Environment **variable** `PORTAL_URL` (the `*.pages.dev` subdomain is assigned by Cloudflare and may get a suffix), never hard-coded in workflows.
- CI never holds function secrets (Stripe, Resend, signing key); they live only in Supabase, set from git-ignored `supabase/functions/.env.staging`.
- Staging uses the **legacy** JWT API keys (`anon`, `service_role`) — the same model as local; `notify` compares `Authorization: Bearer <service key>`.
- No demo data on staging. No secret values in commits, chat, or logs; the user types every password, token and key.
- Commit messages: `<type>: <description>` (feat, fix, docs, ci, chore, test).

## Review Focus

1. A function secret value contains `=` (base64 Ed25519 keys end with `=` padding) — the env-file parser must keep everything after the first `=`.
2. `.env.staging` saved with CRLF line endings or quoted values (`KEY="value"`) — values must come out without `\r` or quotes; a value of only spaces counts as missing.
3. `APP_LINK_BASE`/`PORTAL_URL` written as `http://…` or with a trailing path — rejected before anything is deployed (links in e-mails and QR codes would be wrong).
4. Cloudflare serves the new deployment a few seconds after `wrangler` returns — the smoke step retries instead of failing the first deploy.
5. The super admin e-mail already exists (e.g. registered in the app, different letter case) — reused, password untouched, role added once.

---

### Task 1: Static host files for the portal

**Files:**
- Create: `web/public/_redirects`
- Create: `web/public/_headers`
- Test: `web/src/test/hostConfig.test.ts`

**Interfaces:**
- Produces: `web/dist/_redirects`, `web/dist/_headers` after `npm run build` (Vite copies `public/`); Task 3's smoke checks rely on `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and the SPA fallback.

- [ ] **Step 1: Create the branch**

```bash
git switch -c feat/staging-ci main
```

- [ ] **Step 2: Write the failing test**

`web/src/test/hostConfig.test.ts`:

```ts
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (name: string) => readFileSync(fileURLToPath(new URL(`../../public/${name}`, import.meta.url)), 'utf8');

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
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npm --prefix web test -- hostConfig`
Expected: FAIL with `ENOENT` for `public/_redirects`.

- [ ] **Step 4: Add the files**

`web/public/_redirects`:

```
/* /index.html 200
```

`web/public/_headers`:

```
/*
  X-Frame-Options: DENY
  Content-Security-Policy: frame-ancestors 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
```

- [ ] **Step 5: Run the test and the build**

Run: `npm --prefix web test -- hostConfig && npm run web:build && ls web/dist/_redirects web/dist/_headers`
Expected: 2 tests PASS; both files listed in `web/dist/`.

- [ ] **Step 6: Commit**

```bash
git status --short
git add web/public/_redirects web/public/_headers web/src/test/hostConfig.test.ts
git commit -m "feat(web): Cloudflare Pages SPA fallback and security headers"
```

---

### Task 2: Staging env file parsing and validation

**Files:**
- Create: `scripts/lib/staging-env.ts`
- Test: `scripts/lib/staging-env.test.ts`
- Create: `supabase/functions/.env.staging.example`
- Modify: `.gitignore` (add `supabase/functions/.env.staging`)

**Interfaces:**
- Produces (used by Task 5):
  - `parseEnvFile(text: string): Record<string, string>`
  - `REQUIRED_STAGING_SECRETS: readonly string[]`
  - `stagingEnvProblems(env: Record<string, string>): string[]` — empty array means valid; each entry is a human-readable problem naming the key.

- [ ] **Step 1: Write the failing tests**

`scripts/lib/staging-env.test.ts`:

```ts
import { assertEquals } from "@std/assert";
import { parseEnvFile, REQUIRED_STAGING_SECRETS, stagingEnvProblems } from "./staging-env.ts";

const valid = (): Record<string, string> => ({
  APP_LINK_BASE: "https://gbr-staging.pages.dev",
  PORTAL_URL: "https://gbr-staging.pages.dev",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  CHECKOUT_SUCCESS_URL: "https://gbr-staging.pages.dev/pay/success",
  CHECKOUT_CANCEL_URL: "https://gbr-staging.pages.dev/pay/cancel",
  CERT_SIGNING_KEY: "MC4CAQAwBQYDK2VwBCIEIA==",
});

Deno.test("parseEnvFile keeps everything after the first = (base64 padding)", () => {
  assertEquals(parseEnvFile("CERT_SIGNING_KEY=abc==\n"), { CERT_SIGNING_KEY: "abc==" });
});

Deno.test("parseEnvFile skips comments and blank lines, strips CRLF and quotes", () => {
  const text = '# comment\r\n\r\nA="one"\r\nB=\'two\'\r\nC= three \r\n';
  assertEquals(parseEnvFile(text), { A: "one", B: "two", C: "three" });
});

Deno.test("a complete file has no problems", () => {
  assertEquals(stagingEnvProblems(valid()), []);
});

Deno.test("every required secret is reported when missing or blank", () => {
  const env = { ...valid(), STRIPE_SECRET_KEY: "   " };
  delete (env as Record<string, string>).CERT_SIGNING_KEY;
  assertEquals(stagingEnvProblems(env), ["STRIPE_SECRET_KEY is empty", "CERT_SIGNING_KEY is empty"]);
});

Deno.test("link bases must be bare https origins", () => {
  const env = { ...valid(), APP_LINK_BASE: "http://gbr-staging.pages.dev", PORTAL_URL: "https://gbr-staging.pages.dev/app/" };
  assertEquals(stagingEnvProblems(env), [
    "APP_LINK_BASE must be an https origin without a path, e.g. https://gbr-staging.pages.dev",
    "PORTAL_URL must be an https origin without a path, e.g. https://gbr-staging.pages.dev",
  ]);
});

Deno.test("a live Stripe key is refused on staging", () => {
  assertEquals(stagingEnvProblems({ ...valid(), STRIPE_SECRET_KEY: "sk_live_x" }), [
    "STRIPE_SECRET_KEY must be a test-mode key (sk_test_…) on staging",
  ]);
});

Deno.test("the required list matches the spec", () => {
  assertEquals([...REQUIRED_STAGING_SECRETS], [
    "APP_LINK_BASE", "PORTAL_URL", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET",
    "CHECKOUT_SUCCESS_URL", "CHECKOUT_CANCEL_URL", "CERT_SIGNING_KEY",
  ]);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `deno test --allow-all --config supabase/functions/deno.json scripts/lib/staging-env.test.ts`
Expected: FAIL — module `./staging-env.ts` not found.

- [ ] **Step 3: Implement**

`scripts/lib/staging-env.ts`:

```ts
/** Parsing and checks for supabase/functions/.env.staging (function secrets of the staging project). */

export const REQUIRED_STAGING_SECRETS = [
  "APP_LINK_BASE",
  "PORTAL_URL",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "CHECKOUT_SUCCESS_URL",
  "CHECKOUT_CANCEL_URL",
  "CERT_SIGNING_KEY",
] as const;

const ORIGIN_KEYS = ["APP_LINK_BASE", "PORTAL_URL"] as const;

function unquote(v: string): string {
  const q = v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0];
  return q ? v.slice(1, -1) : v;
}

/** KEY=VALUE lines; `#` comments and blank lines skipped; value is everything after the first `=`. */
export function parseEnvFile(text: string): Record<string, string> {
  const entries = text.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), unquote(line.slice(i + 1).trim())] as const;
    });
  return Object.fromEntries(entries);
}

function isBareHttpsOrigin(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "https:" && (u.pathname === "/" || u.pathname === "") && !u.search && !u.hash &&
      !v.endsWith("/");
  } catch {
    return false;
  }
}

/** Problems that must stop the bootstrap; empty when the file is usable. */
export function stagingEnvProblems(env: Record<string, string>): string[] {
  const empty = REQUIRED_STAGING_SECRETS
    .filter((k) => (env[k] ?? "").trim() === "")
    .map((k) => `${k} is empty`);
  const origins = ORIGIN_KEYS
    .filter((k) => (env[k] ?? "").trim() !== "" && !isBareHttpsOrigin(env[k]))
    .map((k) => `${k} must be an https origin without a path, e.g. https://gbr-staging.pages.dev`);
  const stripe = (env.STRIPE_SECRET_KEY ?? "").trim();
  const live = stripe !== "" && !stripe.startsWith("sk_test_")
    ? ["STRIPE_SECRET_KEY must be a test-mode key (sk_test_…) on staging"]
    : [];
  return [...empty, ...origins, ...live];
}
```

- [ ] **Step 4: Run the tests**

Run: `deno test --allow-all --config supabase/functions/deno.json scripts/lib/staging-env.test.ts`
Expected: 7 tests PASS.

- [ ] **Step 5: Template and ignore rule**

`supabase/functions/.env.staging.example` (copy of `.env.example` with staging notes):

```
# Edge Function secrets of the STAGING project. Copy to supabase/functions/.env.staging (git-ignored),
# fill in, then run scripts/staging-bootstrap.ts (see docs/staging.md). Never commit the filled file.
# SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are injected by the runtime.

# Portal origin from the GitHub variable PORTAL_URL, e.g. https://gbr-staging.pages.dev (no trailing slash)
APP_LINK_BASE=
PORTAL_URL=

# E-mail (Resend). Empty = no e-mail is sent (notifications still appear in the app).
# Without a verified domain Resend delivers only to the Resend account owner's address.
RESEND_API_KEY=
EMAIL_FROM=

# Stripe TEST mode only on staging (sk_test_…); webhook endpoint https://<ref>.supabase.co/functions/v1/stripe-webhook
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
CHECKOUT_SUCCESS_URL=
CHECKOUT_CANCEL_URL=

# New key pair for staging: npm run cert:keys (not the local one)
CERT_SIGNING_KEY=
CERT_PUBLIC_KEY=
```

Append to `.gitignore` after `supabase/functions/**/.env`:

```
supabase/functions/.env.staging
```

Check: `printf 'X=1\n' > supabase/functions/.env.staging && git status --short supabase/functions/ && rm supabase/functions/.env.staging`
Expected: only `?? supabase/functions/.env.staging.example` is listed.

- [ ] **Step 6: Commit**

```bash
git status --short
git add scripts/lib/staging-env.ts scripts/lib/staging-env.test.ts supabase/functions/.env.staging.example .gitignore
git commit -m "feat(scripts): staging function-secret file parsing and checks"
```

---

### Task 3: Smoke checks against a deployed staging

**Files:**
- Create: `scripts/lib/smoke.ts`
- Test: `scripts/lib/smoke.test.ts`
- Create: `scripts/staging-smoke.ts`

**Interfaces:**
- Produces:
  - `type FetchFn = (url: string, init?: RequestInit) => Promise<Response>`
  - `interface SmokeTarget { portalUrl: string; supabaseUrl: string; anonKey: string }`
  - `runSmoke(t: SmokeTarget, fetchFn?: FetchFn): Promise<string[]>` — empty means all checks passed.
  - CLI: `deno run --allow-net --config supabase/functions/deno.json scripts/staging-smoke.ts <portal-url> <supabase-url> <anon-key>`; exit 0 on success, 1 after the last failed attempt (6 attempts, 10 s apart). Used by Task 7.

- [ ] **Step 1: Write the failing tests**

`scripts/lib/smoke.test.ts`:

```ts
import { assertEquals } from "@std/assert";
import { type FetchFn, runSmoke } from "./smoke.ts";

const T = { portalUrl: "https://p.example", supabaseUrl: "https://ref.supabase.co", anonKey: "anon" };
const INDEX = "<!doctype html><div id=root></div>";
const HEADERS = { "x-frame-options": "DENY", "referrer-policy": "no-referrer", "content-type": "text/html" };

function fakeFetch(overrides: Record<string, () => Response> = {}): { fn: FetchFn; seen: Array<[string, RequestInit | undefined]> } {
  const seen: Array<[string, RequestInit | undefined]> = [];
  const routes: Record<string, () => Response> = {
    "https://p.example/": () => new Response(INDEX, { headers: HEADERS }),
    "https://p.example/admin/records": () => new Response(INDEX, { headers: HEADERS }),
    "https://ref.supabase.co/functions/v1/verify?q=GBR-SMOKE-NOT-A-RECORD": () =>
      Response.json({ error: "RECORD_NOT_FOUND", message: "RECORD_NOT_FOUND" }, { status: 404 }),
    ...overrides,
  };
  const fn: FetchFn = (url, init) => {
    seen.push([url, init]);
    const r = routes[url];
    return Promise.resolve(r ? r() : new Response("no route", { status: 599 }));
  };
  return { fn, seen };
}

Deno.test("a healthy staging passes every check", async () => {
  assertEquals(await runSmoke(T, fakeFetch().fn), []);
});

Deno.test("verify is called with the anon key", async () => {
  const f = fakeFetch();
  await runSmoke(T, f.fn);
  const call = f.seen.find(([u]) => u.includes("/verify"));
  assertEquals(new Headers(call?.[1]?.headers).get("apikey"), "anon");
});

Deno.test("a deep link that is not index.html fails the SPA fallback check", async () => {
  const f = fakeFetch({ "https://p.example/admin/records": () => new Response("Not found", { status: 404, headers: HEADERS }) });
  assertEquals(await runSmoke(T, f.fn), ["SPA fallback: /admin/records returned 404, expected index.html with 200"]);
});

Deno.test("missing security headers are reported by name", async () => {
  const f = fakeFetch({ "https://p.example/": () => new Response(INDEX, { headers: { "content-type": "text/html" } }) });
  assertEquals(await runSmoke(T, f.fn), [
    "header X-Frame-Options is null, expected DENY",
    "header Referrer-Policy is null, expected no-referrer",
  ]);
});

Deno.test("a broken verify function is reported with its status", async () => {
  const f = fakeFetch({
    "https://ref.supabase.co/functions/v1/verify?q=GBR-SMOKE-NOT-A-RECORD": () => Response.json({ error: "INTERNAL" }, { status: 500 }),
  });
  assertEquals(await runSmoke(T, f.fn), ["verify returned 500 INTERNAL, expected 404 RECORD_NOT_FOUND"]);
});

Deno.test("a network error becomes a failure, not a crash", async () => {
  const fn: FetchFn = () => Promise.reject(new TypeError("connection refused"));
  const out = await runSmoke(T, fn);
  assertEquals(out.length, 3);
  assertEquals(out[0], "portal / request failed: connection refused");
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `deno test --allow-all --config supabase/functions/deno.json scripts/lib/smoke.test.ts`
Expected: FAIL — module `./smoke.ts` not found.

- [ ] **Step 3: Implement the checks**

`scripts/lib/smoke.ts`:

```ts
/** Post-deploy checks of a hosted GBR environment: portal routing and headers, and one Edge Function. */

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface SmokeTarget {
  portalUrl: string;
  supabaseUrl: string;
  anonKey: string;
}

const NOT_A_RECORD = "GBR-SMOKE-NOT-A-RECORD";
const EXPECTED_HEADERS = [["X-Frame-Options", "DENY"], ["Referrer-Policy", "no-referrer"]] as const;

type Got = { ok: true; res: Response; body: string } | { ok: false; error: string };

async function get(fetchFn: FetchFn, url: string, init?: RequestInit): Promise<Got> {
  try {
    const res = await fetchFn(url, init);
    return { ok: true, res, body: await res.text() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function portalChecks(t: SmokeTarget, fetchFn: FetchFn): Promise<string[]> {
  const base = t.portalUrl.replace(/\/+$/, "");
  const root = await get(fetchFn, `${base}/`);
  if (!root.ok) return [`portal / request failed: ${root.error}`, "portal checks skipped"];
  if (root.res.status !== 200) return [`portal / returned ${root.res.status}, expected 200`];

  const headers = EXPECTED_HEADERS
    .filter(([name, value]) => root.res.headers.get(name) !== value)
    .map(([name, value]) => `header ${name} is ${root.res.headers.get(name)}, expected ${value}`);

  const deep = await get(fetchFn, `${base}/admin/records`);
  const spa = !deep.ok
    ? [`SPA fallback: /admin/records request failed: ${deep.error}`]
    : deep.res.status !== 200 || deep.body !== root.body
    ? [`SPA fallback: /admin/records returned ${deep.res.status}, expected index.html with 200`]
    : [];
  return [...headers, ...spa];
}

async function verifyCheck(t: SmokeTarget, fetchFn: FetchFn): Promise<string[]> {
  const url = `${t.supabaseUrl.replace(/\/+$/, "")}/functions/v1/verify?q=${NOT_A_RECORD}`;
  const got = await get(fetchFn, url, { headers: { apikey: t.anonKey, Authorization: `Bearer ${t.anonKey}` } });
  if (!got.ok) return [`verify request failed: ${got.error}`];
  let code = "";
  try {
    code = String((JSON.parse(got.body) as { error?: unknown }).error ?? "");
  } catch {
    code = "non-JSON body";
  }
  return got.res.status === 404 && code === "RECORD_NOT_FOUND"
    ? []
    : [`verify returned ${got.res.status} ${code}, expected 404 RECORD_NOT_FOUND`];
}

/** Runs every check; returns the failures (empty = healthy). */
export async function runSmoke(t: SmokeTarget, fetchFn: FetchFn = fetch): Promise<string[]> {
  const [portal, verify] = await Promise.all([portalChecks(t, fetchFn), verifyCheck(t, fetchFn)]);
  return [...portal, ...verify];
}
```

Note: the network-error test expects 3 failures: `portal / request failed: …`, `portal checks skipped`, `verify request failed: …`.

- [ ] **Step 4: Run the tests**

Run: `deno test --allow-all --config supabase/functions/deno.json scripts/lib/smoke.test.ts`
Expected: 6 tests PASS.

- [ ] **Step 5: CLI with retries**

`scripts/staging-smoke.ts`:

```ts
// Post-deploy smoke checks: deno run --allow-net --config supabase/functions/deno.json scripts/staging-smoke.ts <portal-url> <supabase-url> <anon-key>
// Retries because Cloudflare serves a new deployment a few seconds after `wrangler pages deploy` returns.
import { runSmoke } from "./lib/smoke.ts";

const ATTEMPTS = 6;
const DELAY_MS = 10_000;

const [portalUrl, supabaseUrl, anonKey] = Deno.args;
if (!portalUrl || !supabaseUrl || !anonKey) {
  console.error("usage: staging-smoke.ts <portal-url> <supabase-url> <anon-key>");
  Deno.exit(2);
}

for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
  const failures = await runSmoke({ portalUrl, supabaseUrl, anonKey });
  if (failures.length === 0) {
    console.log(`smoke: all checks passed (attempt ${attempt})`);
    Deno.exit(0);
  }
  console.error(`smoke attempt ${attempt}/${ATTEMPTS}:\n  ${failures.join("\n  ")}`);
  if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, DELAY_MS));
}
Deno.exit(1);
```

Check against the local stack (portal checks fail, verify passes): `supabase start` running, then
Run: `eval "$(supabase status -o env | sed 's/^/export /')"; timeout 15 deno run --allow-net --config supabase/functions/deno.json scripts/staging-smoke.ts http://127.0.0.1:9 "$API_URL" "$ANON_KEY"`
Expected: first attempt prints `portal / request failed: …` and `portal checks skipped`, and no `verify` line (local `verify` answers 404 RECORD_NOT_FOUND). `timeout` stops it before the retries finish.

- [ ] **Step 6: Commit**

```bash
git status --short
git add scripts/lib/smoke.ts scripts/lib/smoke.test.ts scripts/staging-smoke.ts
git commit -m "feat(scripts): post-deploy smoke checks for staging"
```

---

### Task 4: Super admin bootstrap helper

**Files:**
- Create: `scripts/lib/super-admin.ts`
- Test: `scripts/lib/super-admin.test.ts` (integration, needs `supabase start`)

**Interfaces:**
- Consumes: `localSupabase()` from `scripts/lib/local.ts` (tests only).
- Produces (used by Task 5): `ensureSuperAdmin(svc: SupabaseClient, email: string, password: string): Promise<{ userId: string; created: boolean }>` — throws `Error` with a readable message on invalid input or API errors.

- [ ] **Step 1: Write the failing tests**

`scripts/lib/super-admin.test.ts`:

```ts
import { assertEquals, assertRejects } from "@std/assert";
import { createClient } from "@supabase/supabase-js";
import { localSupabase } from "./local.ts";
import { ensureSuperAdmin } from "./super-admin.ts";

const env = await localSupabase();
const svc = createClient(env.url, env.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const PASSWORD = "Bootstrap-Pass-123!";

async function roles(userId: string): Promise<string[]> {
  const { data, error } = await svc.from("staff_roles").select("role").eq("user_id", userId);
  if (error) throw error;
  return data.map((r) => r.role as string).sort();
}

Deno.test("creates a confirmed user with the super_admin role", async () => {
  const email = `sa-${crypto.randomUUID()}@test.local`;
  const out = await ensureSuperAdmin(svc, email, PASSWORD);
  try {
    assertEquals(out.created, true);
    assertEquals(await roles(out.userId), ["super_admin"]);
    const { data } = await svc.auth.admin.getUserById(out.userId);
    assertEquals(Boolean(data.user?.email_confirmed_at), true);
  } finally {
    await svc.auth.admin.deleteUser(out.userId);
  }
});

Deno.test("reuses an existing user by e-mail in any letter case and adds the role once", async () => {
  const email = `sa-${crypto.randomUUID()}@test.local`;
  const first = await ensureSuperAdmin(svc, email, PASSWORD);
  try {
    const again = await ensureSuperAdmin(svc, email.toUpperCase(), "Another-Pass-456!");
    assertEquals(again, { userId: first.userId, created: false });
    assertEquals(await roles(first.userId), ["super_admin"]);
    const signIn = await createClient(env.url, env.anonKey, { auth: { persistSession: false } })
      .auth.signInWithPassword({ email, password: PASSWORD });
    assertEquals(signIn.error, null); // the password of an existing user is not changed
  } finally {
    await svc.auth.admin.deleteUser(first.userId);
  }
});

Deno.test("refuses a malformed e-mail or a short password", async () => {
  await assertRejects(() => ensureSuperAdmin(svc, "not-an-email", PASSWORD), Error, "e-mail");
  await assertRejects(() => ensureSuperAdmin(svc, "a@b.test", "short"), Error, "at least 12");
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `supabase start` (if not running), then `deno test --allow-all --config supabase/functions/deno.json scripts/lib/super-admin.test.ts`
Expected: FAIL — module `./super-admin.ts` not found.

- [ ] **Step 3: Implement**

`scripts/lib/super-admin.ts`:

```ts
/** Creates (or reuses) the first super admin of a fresh environment. MFA is enrolled at the first portal sign-in. */
import type { SupabaseClient } from "@supabase/supabase-js";

const MIN_PASSWORD = 12;
const PAGE = 1000;

async function findUserId(svc: SupabaseClient, email: string): Promise<string | null> {
  for (let page = 1; ; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: PAGE });
    if (error) throw new Error(`listing users failed: ${error.message}`);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit.id;
    if (data.users.length < PAGE) return null;
  }
}

export async function ensureSuperAdmin(
  svc: SupabaseClient,
  rawEmail: string,
  password: string,
): Promise<{ userId: string; created: boolean }> {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`not a valid e-mail: ${rawEmail}`);
  if (password.length < MIN_PASSWORD) throw new Error(`password must be at least ${MIN_PASSWORD} characters`);

  const existing = await findUserId(svc, email);
  const userId = existing ?? await (async () => {
    const { data, error } = await svc.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name: "GBR Super Admin", locale: "en" },
    });
    if (error || !data.user) throw new Error(`creating the user failed: ${error?.message ?? "no user returned"}`);
    return data.user.id;
  })();

  const { error } = await svc.from("staff_roles")
    .upsert({ user_id: userId, role: "super_admin" }, { onConflict: "user_id,role", ignoreDuplicates: true });
  if (error) throw new Error(`granting super_admin failed: ${error.message}`);
  return { userId, created: existing === null };
}
```

- [ ] **Step 4: Run the tests and the whole scripts suite**

Run: `deno test --allow-all --config supabase/functions/deno.json scripts/lib/super-admin.test.ts && npm run scripts:test`
Expected: 3 tests PASS; `scripts:test` all green (totp, staging-env, smoke, super-admin).

- [ ] **Step 5: Commit**

```bash
git status --short
git add scripts/lib/super-admin.ts scripts/lib/super-admin.test.ts
git commit -m "feat(scripts): idempotent first super admin for a fresh environment"
```

---

### Task 5: One-time staging bootstrap script

**Files:**
- Create: `scripts/staging-bootstrap.ts`
- Modify: `package.json` (script `staging:bootstrap`)

**Interfaces:**
- Consumes: `parseEnvFile`, `stagingEnvProblems` (Task 2); `ensureSuperAdmin` (Task 4).
- Produces: `npm run staging:bootstrap` — reads env `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, optional `SUPABASE_DB_URL` (session-pooler URI override), and `supabase/functions/.env.staging`.

- [ ] **Step 1: Write the script**

`scripts/staging-bootstrap.ts`:

```ts
// One-time setup of the hosted STAGING project (docs/staging.md). Run by a person, not by CI:
//   npm run staging:bootstrap
// Needs env SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, SUPABASE_DB_PASSWORD, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
// and supabase/functions/.env.staging. Safe to re-run: every step is idempotent.
import { createClient } from "@supabase/supabase-js";
import postgres from "npm:postgres@3.4.7";
import { parseEnvFile, stagingEnvProblems } from "./lib/staging-env.ts";
import { ensureSuperAdmin } from "./lib/super-admin.ts";

const ENV_FILE = "supabase/functions/.env.staging";
const PAGES_PROJECT = "gbr-staging";
const WRANGLER = "wrangler@WRANGLER_VERSION"; // exact version, same as in .github/workflows/ci.yml (Task 7)
const REQUIRED_ENV = ["SUPABASE_ACCESS_TOKEN", "SUPABASE_PROJECT_REF", "SUPABASE_DB_PASSWORD", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"];

function fail(msg: string): never {
  console.error(`\n✗ ${msg}`);
  Deno.exit(1);
}

async function run(cmd: string, args: string[], opts: { capture?: boolean } = {}): Promise<string> {
  console.log(`$ ${cmd} ${args.filter((a) => !a.startsWith("--password=")).join(" ")}`);
  const out = await new Deno.Command(cmd, {
    args, stdout: opts.capture ? "piped" : "inherit", stderr: "inherit",
  }).output();
  if (!out.success) fail(`${cmd} ${args[0]} failed (exit ${out.code})`);
  return new TextDecoder().decode(out.stdout);
}

async function readHidden(label: string): Promise<string> {
  await Deno.stdout.write(new TextEncoder().encode(label));
  Deno.stdin.setRaw(true);
  const buf = new Uint8Array(1);
  let value = "";
  try {
    while (true) {
      const n = await Deno.stdin.read(buf);
      if (n === null || buf[0] === 13 || buf[0] === 10) break;
      if (buf[0] === 3) fail("cancelled");
      if (buf[0] === 127) value = value.slice(0, -1);
      else value += String.fromCharCode(buf[0]);
    }
  } finally {
    Deno.stdin.setRaw(false);
    console.log();
  }
  return value;
}

async function dbUrl(ref: string, password: string): Promise<string> {
  const override = Deno.env.get("SUPABASE_DB_URL");
  const raw = override ?? await Deno.readTextFile("supabase/.temp/pooler-url").catch(() =>
    fail("no supabase/.temp/pooler-url after `supabase link`; set SUPABASE_DB_URL to the Session pooler URI from Dashboard → Connect")
  );
  const u = new URL(raw.trim());
  u.password = encodeURIComponent(password);
  if (!u.username.includes(ref)) fail(`pooler URL user ${u.username} is not for project ${ref}`);
  return u.toString();
}

// 0. inputs
const missingEnv = REQUIRED_ENV.filter((k) => !Deno.env.get(k));
if (missingEnv.length) fail(`missing environment variables: ${missingEnv.join(", ")}`);
const ref = Deno.env.get("SUPABASE_PROJECT_REF")!;
const dbPassword = Deno.env.get("SUPABASE_DB_PASSWORD")!;
const secrets = parseEnvFile(await Deno.readTextFile(ENV_FILE).catch(() => fail(`${ENV_FILE} not found; copy it from ${ENV_FILE}.example`)));
const problems = stagingEnvProblems(secrets);
if (problems.length) fail(`${ENV_FILE}:\n  ${problems.join("\n  ")}`);

// 1. schema and reference data (the CLI records the seed and does not apply it twice)
await run("supabase", ["link", "--project-ref", ref, `--password=${dbPassword}`]);
await run("supabase", ["db", "push", "--include-seed", `--password=${dbPassword}`, "--yes"]);

// 2. service-role key (legacy JWT key, as locally)
const keys = JSON.parse(await run("supabase", ["projects", "api-keys", "--project-ref", ref, "--reveal", "-o", "json"], { capture: true })) as Array<{ name: string; api_key: string }>;
const serviceKey = keys.find((k) => k.name === "service_role")?.api_key;
if (!serviceKey) fail("no legacy service_role key: enable legacy API keys in Dashboard → Settings → API Keys");

// 3. Vault: the notifications trigger calls the hosted notify function (same SQL as scripts/local-secrets.sh)
const sql = postgres(await dbUrl(ref, dbPassword), { prepare: false, max: 1 });
try {
  await sql`delete from vault.secrets where name in ('notify_url', 'service_role_key')`;
  await sql`select vault.create_secret(${`https://${ref}.supabase.co/functions/v1/notify`}, 'notify_url')`;
  await sql`select vault.create_secret(${serviceKey}, 'service_role_key')`;
  console.log("✓ Vault secrets set");
} finally {
  await sql.end();
}

// 4. function secrets and functions
await run("supabase", ["secrets", "set", "--env-file", ENV_FILE, "--project-ref", ref]);
await run("supabase", ["functions", "deploy", "--project-ref", ref]);

// 5. Cloudflare Pages project (the first web deploy comes from CI)
const projects = await run("npx", ["--yes", WRANGLER, "pages", "project", "list"], { capture: true });
if (!projects.includes(PAGES_PROJECT)) {
  await run("npx", ["--yes", WRANGLER, "pages", "project", "create", PAGES_PROJECT, "--production-branch", "main"]);
} else console.log(`✓ Pages project ${PAGES_PROJECT} exists`);

// 6. first super admin (typed by the person running this script)
const email = prompt("Super admin e-mail:")?.trim() ?? "";
const password = await readHidden("Super admin password (min 12, not shown): ");
const svc = createClient(`https://${ref}.supabase.co`, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const admin = await ensureSuperAdmin(svc, email, password).catch((e) => fail(e.message));
console.log(`✓ super admin ${admin.created ? "created" : "already existed"}; enrol MFA at the first portal sign-in`);
console.log("\nDone. Run the deploy: GitHub → Actions → CI → Run workflow (branch main).");
```

- [ ] **Step 2: npm script**

In root `package.json` `scripts`, after `"scripts:test"`:

```json
"staging:bootstrap": "deno run --allow-all --config supabase/functions/deno.json scripts/staging-bootstrap.ts",
"staging:smoke": "deno run --allow-net --config supabase/functions/deno.json scripts/staging-smoke.ts",
```

- [ ] **Step 3: Type check and the input guards**

Run: `deno check --config supabase/functions/deno.json scripts/staging-bootstrap.ts scripts/staging-smoke.ts`
Expected: no errors (`deno.lock` may gain the `postgres` entry — keep it).

Run: `env -u SUPABASE_ACCESS_TOKEN npm run staging:bootstrap`
Expected: exit 1 with `✗ missing environment variables: SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, …`. Nothing else runs.

Run: `SUPABASE_ACCESS_TOKEN=x SUPABASE_PROJECT_REF=x SUPABASE_DB_PASSWORD=x CLOUDFLARE_API_TOKEN=x CLOUDFLARE_ACCOUNT_ID=x npm run staging:bootstrap`
Expected: exit 1 with `✗ supabase/functions/.env.staging not found; …`.

The `WRANGLER` placeholder is replaced in Task 7 Step 1; the real run is Task 9.

- [ ] **Step 4: Commit**

```bash
git status --short
git add scripts/staging-bootstrap.ts package.json supabase/functions/deno.lock
git commit -m "feat(scripts): one-time staging bootstrap (schema, seed, Vault, secrets, Pages, super admin)"
```

---

### Task 6: CI checks workflow

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Produces: jobs named `changes`, `db`, `web`, `mobile` (the three test jobs become required checks; Task 7 adds `deploy-staging` with `needs: [db, web, mobile]`).

- [ ] **Step 1: Write the workflow**

`.github/workflows/ci.yml`:

```yaml
name: CI

on:
  pull_request:
    branches: [main]
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

env:
  NODE_VERSION: "24"
  DENO_VERSION: "v2.9.x"
  SUPABASE_CLI_VERSION: "2.119.0"

jobs:
  changes:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: read
    outputs:
      db: ${{ steps.filter.outputs.db }}
      web: ${{ steps.filter.outputs.web }}
      mobile: ${{ steps.filter.outputs.mobile }}
    steps:
      - uses: actions/checkout@v5
      - uses: dorny/paths-filter@v3
        id: filter
        with:
          filters: |
            db:
              - 'supabase/**'
              - 'scripts/**'
              - 'shared/**'
              - 'package.json'
              - '.github/workflows/ci.yml'
            web:
              - 'web/**'
              - 'shared/**'
              - '.github/workflows/ci.yml'
            mobile:
              - 'mobile/**'
              - 'shared/**'
              - '.github/workflows/ci.yml'

  # On pull requests a job whose files did not change is skipped; a skipped job counts as passed for required checks.
  db:
    needs: changes
    if: github.event_name != 'pull_request' || needs.changes.outputs.db == 'true'
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v5
      - uses: supabase/setup-cli@v1
        with:
          version: ${{ env.SUPABASE_CLI_VERSION }}
      - uses: denoland/setup-deno@v2
        with:
          deno-version: ${{ env.DENO_VERSION }}
          cache: true
          cache-hash: ${{ hashFiles('supabase/functions/deno.lock') }}
      - name: Start Supabase (without services the tests do not use)
        run: supabase start -x studio,imgproxy,logflare,vector,supavisor
      - name: Lint database
        run: npm run db:lint
      - name: pgTAP (needs the fresh database, so before the Deno tests)
        run: npm run db:test
      - name: Generated types are up to date
        run: |
          supabase gen types typescript --local --schema public > "$RUNNER_TEMP/database.types.ts"
          diff -u shared/database.types.ts "$RUNNER_TEMP/database.types.ts"
          diff -u shared/database.types.ts supabase/functions/_shared/database.types.ts
      - name: Type check functions
        run: npm run fn:check
      - name: Function tests
        run: npm run fn:test
      - name: Script tests
        run: npm run scripts:test

  web:
    needs: changes
    if: github.event_name != 'pull_request' || needs.changes.outputs.web == 'true'
    runs-on: ubuntu-latest
    timeout-minutes: 15
    defaults:
      run:
        working-directory: web
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: npm
          cache-dependency-path: web/package-lock.json
      - run: npm ci
      - run: npm run typecheck
      - run: npm test
      - name: Build
        run: npm run build
        env:
          VITE_SUPABASE_URL: http://127.0.0.1:54321
          VITE_SUPABASE_ANON_KEY: ci-placeholder

  mobile:
    needs: changes
    if: github.event_name != 'pull_request' || needs.changes.outputs.mobile == 'true'
    runs-on: ubuntu-latest
    timeout-minutes: 15
    defaults:
      run:
        working-directory: mobile
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: npm
          cache-dependency-path: mobile/package-lock.json
      - run: npm ci
      - run: npm test
      - run: npm run lint
```

- [ ] **Step 2: Lint the workflow**

Run: `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.7 -color`
Expected: no output, exit 0.

- [ ] **Step 3: Reproduce the CI commands locally on a clean database**

Run: `supabase db reset && npm run db:lint && npm run db:test && supabase gen types typescript --local --schema public | diff -u shared/database.types.ts - && npm run fn:check && npm run fn:test && npm run scripts:test`
Expected: all green, empty diff. Then `cd mobile && npm test && npm run lint` and `cd web && npm run typecheck && npm test`: all green. If `mobile` lint fails on existing code, fix the lint findings in a separate commit `chore(mobile): fix expo lint findings` before continuing.

- [ ] **Step 4: Commit and run on GitHub (ask the user before the first push)**

```bash
git status --short
git add .github/workflows/ci.yml
git commit -m "ci: database, web and mobile checks on pull requests and main"
git push -u origin feat/staging-ci
gh pr create --draft --base main --title "ci: staging environment and CI" --body "Draft; see docs/superpowers/plans/2026-10-15-gbr-staging-ci.md"
```

Watch the run: `gh pr checks --watch`.
Expected: `changes`, `db`, `web`, `mobile` green. If a job fails only on the runner (memory, a Linux-only path or case-sensitivity issue, React Compiler), fix the cause in a focused commit (`fix(ci): …` or `fix(<area>): …`), push, re-check. Record each such fix for the handoff note.

---

### Task 7: Deploy job and keepalive

**Files:**
- Modify: `.github/workflows/ci.yml` (add `deploy-staging`)
- Create: `.github/workflows/keepalive.yml`
- Modify: `scripts/staging-bootstrap.ts` (`WRANGLER` constant)

**Interfaces:**
- Consumes: jobs `db`, `web`, `mobile` (Task 6); `scripts/staging-smoke.ts` (Task 3); GitHub Environment `staging` with secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and variable `PORTAL_URL`.

- [ ] **Step 1: Pin wrangler**

Run: `npm view wrangler version`
Use the printed version `X.Y.Z` (must be at least two weeks old: `npm view wrangler time --json | grep '"X.Y.Z"'`; otherwise take the newest version older than two weeks). Replace `wrangler@WRANGLER_VERSION` in `scripts/staging-bootstrap.ts` with `wrangler@X.Y.Z`.

- [ ] **Step 2: Add the deploy job**

Append to `jobs:` in `.github/workflows/ci.yml` (replace `X.Y.Z`):

```yaml
  deploy-staging:
    needs: [db, web, mobile]
    if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    timeout-minutes: 20
    environment:
      name: staging
      url: ${{ vars.PORTAL_URL }}
    concurrency:
      group: staging
      cancel-in-progress: false
    env:
      SUPABASE_ACCESS_TOKEN: ${{ secrets.SUPABASE_ACCESS_TOKEN }}
      SUPABASE_PROJECT_REF: ${{ secrets.SUPABASE_PROJECT_REF }}
      SUPABASE_DB_PASSWORD: ${{ secrets.SUPABASE_DB_PASSWORD }}
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
      VITE_SUPABASE_URL: ${{ secrets.VITE_SUPABASE_URL }}
      VITE_SUPABASE_ANON_KEY: ${{ secrets.VITE_SUPABASE_ANON_KEY }}
      PORTAL_URL: ${{ vars.PORTAL_URL }}
    steps:
      - name: Check the staging environment is configured
        run: |
          missing=""
          for n in SUPABASE_ACCESS_TOKEN SUPABASE_PROJECT_REF SUPABASE_DB_PASSWORD CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY PORTAL_URL; do
            if [ -z "${!n}" ]; then echo "::error::$n is not set in the GitHub environment 'staging'"; missing=1; fi
          done
          [ -z "$missing" ]
      - uses: actions/checkout@v5
      - uses: supabase/setup-cli@v1
        with:
          version: ${{ env.SUPABASE_CLI_VERSION }}
      - uses: denoland/setup-deno@v2
        with:
          deno-version: ${{ env.DENO_VERSION }}
      - uses: actions/setup-node@v5
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: npm
          cache-dependency-path: web/package-lock.json
      - name: Database migrations
        run: |
          supabase link --project-ref "$SUPABASE_PROJECT_REF" --password "$SUPABASE_DB_PASSWORD"
          supabase db push --password "$SUPABASE_DB_PASSWORD" --yes
      - name: Edge Functions
        run: supabase functions deploy --project-ref "$SUPABASE_PROJECT_REF"
      - name: Build portal
        working-directory: web
        run: |
          npm ci
          npm run build
      - name: Deploy portal
        working-directory: web
        run: npx --yes wrangler@X.Y.Z pages deploy dist --project-name gbr-staging --branch main --commit-hash "$GITHUB_SHA"
      - name: Smoke checks
        run: deno run --allow-net --config supabase/functions/deno.json scripts/staging-smoke.ts "$PORTAL_URL" "$VITE_SUPABASE_URL" "$VITE_SUPABASE_ANON_KEY"
```

- [ ] **Step 3: Keepalive workflow**

`.github/workflows/keepalive.yml`:

```yaml
name: Keep staging awake

# Supabase Free pauses a project after 7 days without activity. One read every 3 days keeps it running;
# a red run means the project is paused (Dashboard → Restore, then re-run CI on main). See docs/staging.md.
on:
  schedule:
    - cron: "0 6 */3 * *"
  workflow_dispatch:

permissions:
  contents: read

jobs:
  ping:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    environment: staging
    steps:
      - name: Read one category from staging
        env:
          URL: ${{ secrets.VITE_SUPABASE_URL }}
          KEY: ${{ secrets.VITE_SUPABASE_ANON_KEY }}
        run: |
          curl --fail-with-body -sS "$URL/rest/v1/record_categories?select=id&limit=1" \
            -H "apikey: $KEY" -H "Authorization: Bearer $KEY"
```

- [ ] **Step 4: Lint and type check**

Run: `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.7 -color && deno check --config supabase/functions/deno.json scripts/staging-bootstrap.ts`
Expected: no findings, no type errors.

- [ ] **Step 5: Commit and push**

```bash
git status --short
git add .github/workflows/ci.yml .github/workflows/keepalive.yml scripts/staging-bootstrap.ts
git commit -m "ci: deploy main to staging (migrations, functions, Cloudflare Pages, smoke) and keep it awake"
git push
```

Expected on the PR: `deploy-staging` does not appear as run (skipped: not `main`); the test jobs stay green.

---

### Task 8: Documentation

**Files:**
- Create: `docs/staging.md`
- Modify: `README.md` (new section before `### Production`)
- Modify: `docs/superpowers/specs/2026-10-15-gbr-staging-ci-design.md` (record the decisions taken while planning)

- [ ] **Step 1: Write `docs/staging.md`**

Sections, in this order, with the exact commands:

1. **What runs where** — table: PR → `db`/`web`/`mobile`; push to `main` → those + `deploy-staging`; every 3 days → `keepalive`; staging URLs (`vars.PORTAL_URL`, `https://<ref>.supabase.co`).
2. **First-time setup, by you** — the six steps of spec §6.1, with these changes: in step 1 also "Settings → API Keys: legacy `anon`/`service_role` keys enabled"; in step 6 the commands:
   ```bash
   gh api -X PUT repos/7sss2/GBR/environments/staging
   gh secret set SUPABASE_ACCESS_TOKEN --env staging
   gh secret set SUPABASE_PROJECT_REF --env staging
   gh secret set SUPABASE_DB_PASSWORD --env staging
   gh secret set CLOUDFLARE_API_TOKEN --env staging
   gh secret set CLOUDFLARE_ACCOUNT_ID --env staging
   gh secret set VITE_SUPABASE_URL --env staging
   gh secret set VITE_SUPABASE_ANON_KEY --env staging
   gh variable set PORTAL_URL --env staging --body https://gbr-staging.pages.dev
   ```
   (each `gh secret set` asks for the value; nothing is echoed). `PORTAL_URL` is the address Cloudflare shows after the project is created — change it if Cloudflare added a suffix.
3. **Bootstrap** — `cp supabase/functions/.env.staging.example supabase/functions/.env.staging`, fill it, `npm run cert:keys` for the signing pair; export the five variables in the current shell only (`read -s` per secret, e.g. `read -s SUPABASE_DB_PASSWORD && export SUPABASE_DB_PASSWORD`), then `npm run staging:bootstrap`; then GitHub → Actions → CI → Run workflow on `main`.
4. **Branch protection** — Settings → Branches → `main` → Require status checks: `db`, `web`, `mobile`; require branches to be up to date.
5. **Point the mobile app at staging** — `EXPO_PUBLIC_SUPABASE_URL`/`EXPO_PUBLIC_SUPABASE_ANON_KEY` in `mobile/.env.local` to the staging values, `npx expo start`.
6. **When things go wrong** — the table from spec §7, plus: project paused → Dashboard → Restore → re-run CI on `main`; `npm run staging:smoke -- <portal> <supabase-url> <anon-key>` to check by hand.

- [ ] **Step 2: README section**

Insert before `### Production` in `README.md`:

```markdown
### CI and staging

GitHub Actions (`.github/workflows/ci.yml`) runs the database, function, web and mobile checks on every pull request and deploys every green `main` to staging (Supabase Free, Frankfurt + Cloudflare Pages). Setup, secrets and recovery: [docs/staging.md](docs/staging.md).
```

- [ ] **Step 3: Record planning decisions in the spec**

In `docs/superpowers/specs/2026-10-15-gbr-staging-ci-design.md`: Node `22 LTS` → `24 LTS` (vitest 5 and jsdom 30 need ≥ 22.12, react-native 0.86 lists 24); `scripts/staging-smoke.sh` and `scripts/staging-bootstrap.sh` → `.ts` (Deno, tested helpers in `scripts/lib/`); portal URL from the GitHub variable `PORTAL_URL`; legacy JWT API keys enabled on the project; seed via `supabase db push --include-seed`; smoke retries 6 × 10 s.

- [ ] **Step 4: Commit**

```bash
git status --short
git add docs/staging.md README.md docs/superpowers/specs/2026-10-15-gbr-staging-ci-design.md
git commit -m "docs: staging setup, CI overview and planning decisions"
git push
```

---

### Task 9: Bring staging up, accept, hand off (together with the user)

No new code; this task turns the merged pipeline into a running staging. Claude never types passwords, tokens or keys; the user does every step marked **(user)**.

- [ ] **Step 1 (user):** Accounts and keys — `docs/staging.md` §2 steps 1–5 (Supabase project in Frankfurt with legacy keys, Cloudflare token, Stripe test key + webhook, Auth settings).
- [ ] **Step 2 (user):** GitHub environment, secrets and `PORTAL_URL` — `docs/staging.md` §2 step 6.
- [ ] **Step 3 (user):** `npm run staging:bootstrap` — `docs/staging.md` §3. Expected ends with `✓ super admin created` and `Done.` Paste the output to Claude if any step fails (secret values are never printed by the script).
- [ ] **Step 4:** Mark the PR ready (`gh pr ready`), confirm checks green, merge after the user says yes (`gh pr merge --merge`). Expected: the `main` run shows `deploy-staging` green with `smoke: all checks passed`.
- [ ] **Step 5 (user):** Branch protection — `docs/staging.md` §4.
- [ ] **Step 6:** Run keepalive once: `gh workflow run keepalive.yml` → `gh run watch`. Expected: green, body `[{"id":"…"}]`.
- [ ] **Step 7 (user, with Claude guiding):** Acceptance — sign in to the portal as the super admin and enrol MFA; from the mobile app pointed at staging submit an application and pay with Stripe test card `4242 4242 4242 4242`; in `/admin/payments` refund it; check the application becomes `withdrawn`/refunded and the Stripe test dashboard shows the refund. Record the result.
- [ ] **Step 8:** Handoff — write `docs/superpowers/notes/2026-10-15-staging-ci-handoff.md` (what was built, staging URLs, runner-only fixes from Task 6, acceptance result, known gaps: no production, no backups, keepalive stops after 60 days without commits); commit `docs: staging and CI handoff` in a small follow-up PR; copy `docs/staging.md` and `supabase/functions/.env.staging.example` to `~/Desktop/VSC Settings/GBR/` (check no values are filled); update the GBR section of `~/Desktop/VSC Settings/PROJECTS.md`.
