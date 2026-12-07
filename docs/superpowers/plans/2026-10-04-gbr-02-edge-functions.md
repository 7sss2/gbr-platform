# GBR Plan 2 — Edge Functions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server-side layer that the mobile app calls for everything clients may not do directly: pre-check and submission, evidence finalisation, payments (Stripe), witness invitations and confirmation, the approval decision with Record ID + signed PDF certificate, public verification, e-mail notifications and account deletion.

**Architecture:** One Supabase Edge Function (Deno) per endpoint under `supabase/functions/<name>/`. Each function has a `handler.ts` exporting `makeHandler(deps)` (pure wiring, dependencies injected) and a 3-line `index.ts` that builds real deps from env and calls `Deno.serve`. Shared code lives in `supabase/functions/_shared/`. Business rules that don't need I/O (pre-check evaluation, Stripe event mapping, certificate payload/signature/PDF, e-mail templates) are pure modules with unit tests. Handlers get integration tests that call `makeHandler(deps)` directly against the **local Supabase stack** with fakes for Stripe and e-mail — no deployed services needed. The database (Plan 1) stays the security boundary: handlers act **as the user** (user JWT → RLS) whenever the action is the user's, and use the service role only for system steps.

**Tech Stack:** Supabase Edge Functions (Deno 2), `@supabase/supabase-js@2`, Stripe (`npm:stripe`), `pdf-lib` + `@pdf-lib/fontkit` + Noto Sans (Cyrillic), `qrcode`, WebCrypto (SHA-256, Ed25519), Resend (HTTP API), `pg_net` + Vault for notification dispatch, pgTAP + `deno test`.

**Spec:** `docs/superpowers/specs/2026-10-04-gbr-mobile-design.md` (§7 Edge Functions, §5 security, §8 store compliance)
**Handoff from Plan 1:** `docs/superpowers/notes/2026-10-04-database-handoff.md` — every "Plan 2 must" item is implemented below.

## Global Constraints

- Every handler is `makeHandler(deps)` in `handler.ts`; `index.ts` only wires env → deps → `Deno.serve`. No business logic in `index.ts`.
- User-initiated actions use a **user client** (anon key + caller's `Authorization` header) so RLS and DB functions enforce permissions. The service role is used only for: reading data the user can't, calling service-only SQL functions, Storage system ops, Auth admin.
- DB errors map to HTTP through `_shared/http.ts` `fromDbError` (exact message → status table). Response bodies: success = JSON object; error = `{ "error": "<CODE>", "message": "..." }`.
- Stripe webhook: call `mark_payment` **first**, `record_stripe_event` only after it succeeds; only terminal events (`checkout.session.async_payment_failed`, `checkout.session.expired`) map to `failed`.
- `decide`: approve/reject runs `transition_application` with the **super_admin's JWT**; `create_record` → `issue_certificate` → PDF → `transition_application(..., 'certified')` run with the service role. Re-running `decide` after a partial failure must complete the remaining steps.
- `account-delete` never calls `auth.admin.deleteUser`: it anonymises the profile, bans the auth user and changes its e-mail.
- System actions record the real actor via `log_action_as(actor, ...)` with the caller IP and request id.
- `precheck` requires the latest published `rule_versions` row and a `paid` payment whose amount and currency equal the current `application_fee`.
- `evidence-finalize` validates MIME type and size against the `evidence` bucket limits; files ≤ 200 MiB are re-hashed server-side (`HASH_VERIFY_MAX_BYTES = 209715200`), larger files are recorded with `verified = false`.
- Witness invite tokens: 32 random bytes, base64url, stored only as SHA-256 hex in `witness_invites`; valid 14 days.
- Public endpoints (`verify`, `witness-confirm`, `certificate-url`, `stripe-webhook`) run with `verify_jwt = false` and are rate-limited per IP via `hit_rate_limit` (except the webhook, which is signature-verified).
- Secrets only from env (`supabase/functions/.env` locally, `supabase secrets set` in prod); `supabase/functions/.env.example` lists every key with empty values.
- Locales for e-mails: `en`, `ru` complete; `kk`, `tr` fall back to `en`.

## File Structure

```
supabase/
  config.toml                                   # per-function verify_jwt, import_map, static_files; MFA TOTP on
  migrations/20261004001200_functions_support.sql  # rate limits, log_action_as, evidence_object_meta,
                                                   # evidence_hash_checks, notifications.emailed_at + dispatch trigger
  tests/database/12_functions_support.test.sql
  functions/
    deno.json                                   # import map + tasks (shared by all functions)
    .env.example
    _shared/
      env.ts            # BaseDeps from env
      clients.ts        # serviceClient(), userClient(), Db type
      http.ts           # json(), HttpError, fromDbError(), handle(), readJson(), clientIp(), requestId()
      auth.ts           # requireUser()
      crypto.ts         # randomToken(), sha256Hex(), sha256HexStream()
      ratelimit.ts      # enforceRateLimit()
      mailer.ts         # Mailer interface, resendMailer(), consoleMailer()
      email-templates.ts# renderEmail(type, locale, data)
      precheck.ts       # evaluatePrecheck() — pure
      stripe.ts         # StripeGateway interface, realStripe(), mapStripeEvent() — pure mapping
      certificate.ts    # canonicalPayload(), signPayload(), verifyPayload(), buildCertificatePdf()
      database.types.ts # copy of shared/database.types.ts (npm run db:types writes both)
      fonts/NotoSans-Regular.ttf
    precheck/{index.ts,handler.ts}
    evidence-finalize/{index.ts,handler.ts}
    payment-create-checkout/{index.ts,handler.ts}
    stripe-webhook/{index.ts,handler.ts}
    witness-invite/{index.ts,handler.ts}
    witness-confirm/{index.ts,handler.ts}
    decide/{index.ts,handler.ts}
    certificate-url/{index.ts,handler.ts}
    verify/{index.ts,handler.ts}
    notify/{index.ts,handler.ts}
    account-delete/{index.ts,handler.ts}
    tests/
      helpers.ts        # localDeps(), createTestUser(), signInAal2(), makeStaff(), call()
      fakes.ts          # fakeStripe(), memoryMailer()
      *.test.ts         # one per module/function
scripts/
  gen-cert-keys.ts      # prints CERT_SIGNING_KEY / CERT_PUBLIC_KEY
  local-secrets.sh      # puts notify_url + service key into local Vault
```

### Test conventions

- Unit tests: `deno test` on pure modules, no network.
- Integration tests: require `supabase start` and `npm run db:reset` beforehand. They import `makeHandler`, build deps with `localDeps()` (reads `supabase status -o env`) plus fakes, create fresh users per test (`createTestUser`), and call the handler with a real `Request`. Rows created by tests are left in the local DB (non-draft rows can't be deleted by design); every test uses fresh UUIDs so tests are independent.
- Run all: `npm run fn:test` → `deno test --allow-all --config supabase/functions/deno.json supabase/functions/`.
- Function tests leave rows in the local DB (e.g. published records), which can break pgTAP count assertions. **Always `supabase db reset` before `supabase test db`** when both suites run in one session.

---
### Task 0: Scaffolding — import map, shared helpers, test harness

**Files:**
- Create: `supabase/functions/deno.json`, `supabase/functions/_shared/{env.ts,clients.ts,http.ts,auth.ts,crypto.ts}`, `supabase/functions/tests/{helpers.ts,fakes.ts,shared.test.ts}`
- Modify: `package.json` (scripts), `supabase/config.toml` (MFA TOTP), `.gitignore`

**Interfaces:**
- Produces (used by every later task):
  - `BaseDeps { supabaseUrl: string; anonKey: string; serviceKey: string }`, `baseDepsFromEnv(): BaseDeps`
  - `Db` (= `SupabaseClient<Database>`), `serviceClient(d: BaseDeps): Db`, `userClient(d: BaseDeps, req: Request): Db`
  - `HttpError(status, code, message?)`, `json(body, status=200)`, `fromDbError(err): HttpError`, `handle(fn)`, `readJson<T>(req)`, `clientIp(req): string | null`, `requestId(req): string`
  - `requireUser(d: BaseDeps, req: Request): Promise<{ id: string; email: string | null; jwt: string }>`
  - `randomToken(): string` (base64url, 32 bytes), `sha256Hex(data: string | Uint8Array): Promise<string>`, `sha256HexStream(stream: ReadableStream<Uint8Array>): Promise<string>`
  - tests: `localDeps(): Promise<BaseDeps>`, `createTestUser(d, opts?) → { id, email, password, jwt }`, `signInAal2(d, email, password) → jwt`, `makeStaff(d, userId, role, country?)`, `call(handler, path, { method?, jwt?, body?, query?, headers? }) → { status, body }`

- [ ] **Step 1: Import map** — `supabase/functions/deno.json`:

```json
{
  "imports": {
    "@supabase/supabase-js": "npm:@supabase/supabase-js@2",
    "@std/assert": "jsr:@std/assert@1",
    "@std/crypto": "jsr:@std/crypto@1",
    "@std/encoding": "jsr:@std/encoding@1",
    "stripe": "npm:stripe@17",
    "pdf-lib": "npm:pdf-lib@1.17.1",
    "@pdf-lib/fontkit": "npm:@pdf-lib/fontkit@1.1.1",
    "qrcode": "npm:qrcode@1.5.4"
  },
  "compilerOptions": { "strict": true }
}
```

If `npm:stripe@17` no longer resolves, use the current major and note it in the commit message; `deno.lock` (committed) pins exact versions.

- [ ] **Step 2: Types copy + scripts** — in root `package.json` replace `db:types` and add function scripts:

```json
"db:types": "supabase gen types typescript --local --schema public > shared/database.types.ts.tmp && mv shared/database.types.ts.tmp shared/database.types.ts && cp shared/database.types.ts supabase/functions/_shared/database.types.ts",
"fn:test": "deno test --allow-all --config supabase/functions/deno.json supabase/functions/",
"fn:check": "deno check --config supabase/functions/deno.json supabase/functions/**/*.ts",
"fn:serve": "supabase functions serve --env-file supabase/functions/.env"
```

Run `npm run db:types`. Expected: `supabase/functions/_shared/database.types.ts` exists.

- [ ] **Step 3: Enable TOTP MFA locally** — in `supabase/config.toml` ensure:

```toml
[auth.mfa.totp]
enroll_enabled = true
verify_enabled = true
```

Run `supabase stop && supabase start` so auth picks it up.

- [ ] **Step 4: `.gitignore`** — `supabase/functions/.env` is already ignored; also append:

```gitignore
supabase/functions/**/.env
```

- [ ] **Step 5: Shared modules**

`supabase/functions/_shared/env.ts`:

```ts
export interface BaseDeps {
  supabaseUrl: string;
  anonKey: string;
  serviceKey: string;
}

export function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing env ${name}`);
  return value;
}

export function baseDepsFromEnv(): BaseDeps {
  return {
    supabaseUrl: requireEnv("SUPABASE_URL"),
    anonKey: requireEnv("SUPABASE_ANON_KEY"),
    serviceKey: requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
  };
}
```

`supabase/functions/_shared/clients.ts`:

```ts
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types.ts";
import type { BaseDeps } from "./env.ts";

export type Db = SupabaseClient<Database>;

const noSession = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

export function serviceClient(d: BaseDeps): Db {
  return createClient<Database>(d.supabaseUrl, d.serviceKey, { auth: noSession });
}

export function userClient(d: BaseDeps, req: Request): Db {
  return createClient<Database>(d.supabaseUrl, d.anonKey, {
    auth: noSession,
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
}
```

`supabase/functions/_shared/http.ts`:

```ts
export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, stripe-signature",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Exact RAISE messages from the Plan 1 SQL functions -> HTTP status
const DB_ERRORS: Record<string, number> = {
  APPLICATION_NOT_FOUND: 404,
  EVIDENCE_NOT_FOUND: 404,
  PAYMENT_NOT_FOUND: 404,
  RECORD_NOT_FOUND: 404,
  FORBIDDEN: 403,
  TRANSITION_NOT_ALLOWED: 409,
  EVIDENCE_LOCKED: 409,
  INVALID_PAYMENT_TRANSITION: 409,
  RECORD_NOT_APPROVED: 409,
  INVITE_INVALID: 410,
  EVIDENCE_PATH_INVALID: 422,
  NOT_AN_EXPERT: 422,
  HOLDER_NAME_REQUIRED: 422,
  INVALID_ID_FORMAT: 500,
};

export function fromDbError(err: { code?: string; message?: string } | null): HttpError {
  const message = err?.message ?? "";
  if (message in DB_ERRORS) return new HttpError(DB_ERRORS[message], message);
  if (err?.code === "42501") return new HttpError(403, "FORBIDDEN");
  if (err?.code === "23505") return new HttpError(409, "CONFLICT");
  return new HttpError(500, "INTERNAL", message);
}

export function handle(fn: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code, message: e.message }, e.status);
      console.error(e);
      return json({ error: "INTERNAL", message: "Unexpected error" }, 500);
    }
  };
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "BAD_JSON");
  }
}

export function requireMethod(req: Request, ...methods: string[]): void {
  if (!methods.includes(req.method)) throw new HttpError(405, "METHOD_NOT_ALLOWED");
}

export function clientIp(req: Request): string | null {
  const forwarded = req.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first ? first : null;
}

export function requestId(req: Request): string {
  return req.headers.get("x-request-id") ?? crypto.randomUUID();
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
```

`supabase/functions/_shared/auth.ts`:

```ts
import { serviceClient } from "./clients.ts";
import type { BaseDeps } from "./env.ts";
import { HttpError } from "./http.ts";

export async function requireUser(
  d: BaseDeps,
  req: Request,
): Promise<{ id: string; email: string | null; jwt: string }> {
  const header = req.headers.get("Authorization") ?? "";
  const [scheme, jwt] = header.split(" ");
  if (scheme !== "Bearer" || !jwt) throw new HttpError(401, "UNAUTHENTICATED");
  const { data, error } = await serviceClient(d).auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, "UNAUTHENTICATED");
  return { id: data.user.id, email: data.user.email ?? null, jwt };
}
```

`supabase/functions/_shared/crypto.ts`:

```ts
import { crypto as stdCrypto } from "@std/crypto";
import { encodeBase64Url, encodeHex } from "@std/encoding";

export function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return encodeBase64Url(bytes);
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return encodeHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

// Streams the input: memory stays flat regardless of file size.
export async function sha256HexStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  return encodeHex(new Uint8Array(await stdCrypto.subtle.digest("SHA-256", stream)));
}
```

- [ ] **Step 6: Test harness**

`supabase/functions/tests/helpers.ts`:

```ts
import { createClient } from "@supabase/supabase-js";
import { decodeBase32 } from "@std/encoding";
import type { BaseDeps } from "../_shared/env.ts";
import { serviceClient } from "../_shared/clients.ts";

let cached: BaseDeps | null = null;

export async function localDeps(): Promise<BaseDeps> {
  if (cached) return cached;
  const out = await new Deno.Command("supabase", { args: ["status", "-o", "env"], stdout: "piped", stderr: "null" })
    .output();
  const env: Record<string, string> = {};
  for (const line of new TextDecoder().decode(out.stdout).split("\n")) {
    const i = line.indexOf("=");
    if (i > 0) env[line.slice(0, i)] = line.slice(i + 1).replace(/^"|"$/g, "");
  }
  if (!env.API_URL || !env.ANON_KEY || !env.SERVICE_ROLE_KEY) {
    throw new Error("Local Supabase is not running: run `supabase start`");
  }
  cached = { supabaseUrl: env.API_URL, anonKey: env.ANON_KEY, serviceKey: env.SERVICE_ROLE_KEY };
  return cached;
}

const plain = { auth: { persistSession: false, autoRefreshToken: false } };

export async function createTestUser(
  d: BaseDeps,
  opts: { fullName?: string; locale?: string } = {},
): Promise<{ id: string; email: string; password: string; jwt: string }> {
  const email = `t-${crypto.randomUUID()}@test.local`;
  const password = `Pw-${crypto.randomUUID()}`;
  const admin = serviceClient(d);
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: opts.fullName ?? "Test Applicant", locale: opts.locale ?? "en" },
  });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  const anon = createClient(d.supabaseUrl, d.anonKey, plain);
  const signIn = await anon.auth.signInWithPassword({ email, password });
  if (signIn.error || !signIn.data.session) throw signIn.error ?? new Error("signIn failed");
  return { id: data.user.id, email, password, jwt: signIn.data.session.access_token };
}

// RFC 6238 TOTP (SHA-1, 6 digits, 30 s)
export async function totp(secretBase32: string, at = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    decodeBase32(secretBase32.replace(/=+$/, "").toUpperCase().padEnd(Math.ceil(secretBase32.length / 8) * 8, "=")),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(at / 30000)));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter.buffer));
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}

// Signs in, enrolls a TOTP factor and returns an aal2 access token.
export async function signInAal2(d: BaseDeps, email: string, password: string): Promise<string> {
  const client = createClient(d.supabaseUrl, d.anonKey, plain);
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  const enroll = await client.auth.mfa.enroll({ factorType: "totp", friendlyName: crypto.randomUUID() });
  if (enroll.error) throw enroll.error;
  const verify = await client.auth.mfa.challengeAndVerify({
    factorId: enroll.data.id,
    code: await totp(enroll.data.totp.secret),
  });
  if (verify.error) throw verify.error;
  return verify.data.access_token;
}

export async function makeStaff(
  d: BaseDeps,
  userId: string,
  role: "expert" | "committee" | "country_officer" | "finance" | "super_admin",
  country: string | null = null,
): Promise<void> {
  const { error } = await serviceClient(d).from("staff_roles").insert({ user_id: userId, role, country_code: country });
  if (error) throw error;
}

export async function call(
  handler: (req: Request) => Promise<Response>,
  path: string,
  opts: { method?: string; jwt?: string; body?: unknown; query?: Record<string, string>; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = new URL(`http://local.test/${path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers ?? {}) };
  if (opts.jwt) headers.Authorization = `Bearer ${opts.jwt}`;
  const res = await handler(
    new Request(url, {
      method: opts.method ?? "POST",
      headers,
      body: opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body),
    }),
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {} };
}
```

`supabase/functions/tests/fakes.ts` (filled in by later tasks; start empty-but-valid):

```ts
export {};
```

- [ ] **Step 7: Write the failing test** — `supabase/functions/tests/shared.test.ts`:

```ts
import { assert, assertEquals, assertMatch } from "@std/assert";
import { fromDbError, isUuid } from "../_shared/http.ts";
import { randomToken, sha256Hex, sha256HexStream } from "../_shared/crypto.ts";
import { requireUser } from "../_shared/auth.ts";
import { createTestUser, localDeps, signInAal2, totp } from "./helpers.ts";

Deno.test("fromDbError maps SQL raise messages", () => {
  assertEquals(fromDbError({ message: "TRANSITION_NOT_ALLOWED" }).status, 409);
  assertEquals(fromDbError({ message: "INVITE_INVALID" }).status, 410);
  assertEquals(fromDbError({ code: "42501", message: "permission denied" }).code, "FORBIDDEN");
  assertEquals(fromDbError({ code: "23505", message: "dup" }).status, 409);
  assertEquals(fromDbError({ message: "boom" }).status, 500);
});

Deno.test("isUuid", () => {
  assert(isUuid(crypto.randomUUID()));
  assert(!isUuid("x"));
});

Deno.test("randomToken is 43-char base64url", () => {
  assertMatch(randomToken(), /^[A-Za-z0-9_-]{43}$/);
});

Deno.test("sha256 hex and stream agree", async () => {
  const known = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  assertEquals(await sha256Hex(""), known);
  const data = new TextEncoder().encode("gbr");
  const stream = new Blob([data]).stream();
  assertEquals(await sha256HexStream(stream), await sha256Hex(data));
});

Deno.test("totp matches RFC 6238 SHA-1 vector", async () => {
  // RFC 6238 secret "12345678901234567890" in base32, T = 59 s -> 94287082 (8 digits) -> last 6 = 287082
  assertEquals(await totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000), "287082");
});

Deno.test("requireUser accepts a real session and rejects garbage", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  const ok = await requireUser(d, new Request("http://x", { headers: { Authorization: `Bearer ${u.jwt}` } }));
  assertEquals(ok.id, u.id);
  let status = 0;
  try {
    await requireUser(d, new Request("http://x", { headers: { Authorization: "Bearer nope" } }));
  } catch (e) {
    status = (e as { status: number }).status;
  }
  assertEquals(status, 401);
});

Deno.test("signInAal2 yields an aal2 token", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  const jwt = await signInAal2(d, u.email, u.password);
  const payload = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  assertEquals(payload.aal, "aal2");
});
```

- [ ] **Step 8: Run tests to verify they fail**

TDD order for this task: write `tests/shared.test.ts` (Step 7) and `tests/helpers.ts` **before** the `_shared/` modules of Step 5, then run:

Run: `npm run fn:test`
Expected: FAIL — `Module not found ".../_shared/http.ts"`. Then create the Step 5 modules.

- [ ] **Step 9: Run tests to verify they pass**

Run: `npm run fn:test`
Expected: all 7 tests PASS.

- [ ] **Step 10: Commit**

```bash
git add package.json supabase/config.toml .gitignore supabase/functions shared && git commit -m "chore(fn): edge function scaffolding, shared helpers and test harness"
```

---
### Task 1: Database support for functions — rate limits, actor audit, object metadata, hash checks, notification dispatch

**Files:**
- Create: `supabase/migrations/20261004001200_functions_support.sql`, `supabase/tests/database/12_functions_support.test.sql`, `supabase/functions/_shared/ratelimit.ts`, `scripts/local-secrets.sh`
- Modify: `package.json` (script `db:secrets`)

**Interfaces:**
- Consumes: `audit_log`, `forbid_mutation()`, `audit_row()` (Plan 1 Task 3); `evidence_versions`, `evidence_files`, `can_read_application()` (Plan 1 Tasks 4, 6); `notifications` (Plan 1 Task 10).
- Produces:
  - `public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer) returns boolean` — service_role only; `true` while the key's hits in the current fixed window ≤ limit.
  - `public.log_action_as(p_action text, p_entity text, p_entity_id text, p_actor uuid default null, p_reason text default null, p_data jsonb default null, p_ip inet default null, p_request_id text default null) returns void` — service_role only. Always call with named arguments (`p_actor` is optional so system events can omit it).
  - `public.evidence_object_meta(p_path text) returns jsonb` — service_role only; `storage.objects.metadata` (`size`, `mimetype`, …) of an `evidence` object or `null`.
  - table `evidence_hash_checks(version_id uuid pk → evidence_versions, verified boolean, server_sha256 text, checked_at)` — insert by service_role only, never updated; readable by anyone who can read the case.
  - `notifications.emailed_at timestamptz`; AFTER INSERT trigger `notifications_dispatch` posts `{"notification_id": id}` to the URL in Vault secret `notify_url` with `Authorization: Bearer <vault service_role_key>` via `pg_net`; silently does nothing if either secret is missing.
  - TS: `enforceRateLimit(db: Db, key: string, limit: number, windowSeconds: number): Promise<void>` → throws `HttpError(429, "RATE_LIMITED")`.

- [ ] **Step 1: Write the failing test** — `supabase/tests/database/12_functions_support.test.sql`:

```sql
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

create or replace function pg_temp.login(uid uuid, aal text default 'aal1') returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;
create or replace function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{"full_name":"Applicant A"}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local', '{"full_name":"Applicant B"}');
insert into public.applications (id, applicant_id, category_id, title, country_code)
values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', 'Most push-ups', 'KZ');
insert into public.evidence_files (id, application_id, evidence_type, created_by)
values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'video',
        '00000000-0000-0000-0000-00000000000a');
insert into storage.objects (bucket_id, name, owner, metadata) values
  ('evidence', '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-a.mp4',
   '00000000-0000-0000-0000-00000000000a', '{"size": 1048576, "mimetype": "video/mp4"}');

select pg_temp.as_service();
set local role service_role;
select is(public.hit_rate_limit('t:key', 2, 60), true, 'first hit allowed');
select is(public.hit_rate_limit('t:key', 2, 60), true, 'second hit allowed');
select is(public.hit_rate_limit('t:key', 2, 60), false, 'third hit blocked');
select lives_ok($$ select public.log_action_as(p_action => 'submit', p_entity => 'applications',
  p_entity_id => '30000000-0000-0000-0000-000000000001', p_actor => '00000000-0000-0000-0000-00000000000a',
  p_data => '{"k":1}', p_ip => '203.0.113.9', p_request_id => 'req-1') $$, 'log_action_as works');
select is((public.evidence_object_meta(
  '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-a.mp4') ->> 'mimetype'),
  'video/mp4', 'object metadata readable by service');
select is((public.register_evidence_version('40000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001/40000000-0000-0000-0000-000000000001/r1-a.mp4',
  'a.mp4', 'video/mp4', 1048576, repeat('a', 64), '00000000-0000-0000-0000-00000000000a')).version, 1, 'version registered');
select lives_ok($$ insert into public.evidence_hash_checks (version_id, verified, server_sha256)
  select id, true, repeat('a', 64) from public.evidence_versions limit 1 $$, 'service records hash check');
reset role;

select is((select actor_id::text from public.audit_log where action = 'submit' and request_id = 'req-1'),
  '00000000-0000-0000-0000-00000000000a', 'actor recorded');
select throws_ok($$ update public.evidence_hash_checks set verified = false $$, 'P0001', 'IMMUTABLE_ROW',
  'hash checks are immutable');

select pg_temp.login('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select is((select count(*)::int from public.evidence_hash_checks), 1, 'applicant reads own hash check');
select throws_ok($$ select public.hit_rate_limit('x', 1, 60) $$, '42501', null, 'clients cannot use rate limiter');
reset role;

select lives_ok($$ insert into public.notifications (user_id, type) values ('00000000-0000-0000-0000-00000000000a', 'test') $$,
  'notification insert works without vault secrets');

select * from finish();
rollback;
```

- [ ] **Step 2: Run test to verify it fails**

Run: `supabase test db`
Expected: FAIL in `12_functions_support.test.sql` — `function public.hit_rate_limit(...) does not exist`.

- [ ] **Step 3: Write the migration** — `supabase/migrations/20261004001200_functions_support.sql`:

```sql
-- Rate limiting (fixed windows) for public Edge Functions
create table public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits integer not null,
  primary key (key, window_start)
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits integer;
begin
  insert into public.rate_limits (key, window_start, hits) values (p_key, v_window, 1)
  on conflict (key, window_start) do update set hits = public.rate_limits.hits + 1
  returning hits into v_hits;
  delete from public.rate_limits where window_start < now() - interval '1 day';
  return v_hits <= p_limit;
end $$;

-- Audit entries written by Edge Functions on behalf of a real actor
create or replace function public.log_action_as(
  p_action text, p_entity text, p_entity_id text,
  p_actor uuid default null, p_reason text default null, p_data jsonb default null,
  p_ip inet default null, p_request_id text default null
) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_id, action, entity, entity_id, new_value, reason, ip, request_id)
  values (p_actor, p_action, p_entity, p_entity_id, p_data, p_reason, p_ip, p_request_id);
$$;

-- Storage metadata lookup for evidence-finalize
create or replace function public.evidence_object_meta(p_path text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select o.metadata from storage.objects o where o.bucket_id = 'evidence' and o.name = p_path;
$$;

revoke execute on function public.hit_rate_limit(text, integer, integer),
  public.log_action_as(text, text, text, uuid, text, jsonb, inet, text),
  public.evidence_object_meta(text) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer),
  public.log_action_as(text, text, text, uuid, text, jsonb, inet, text),
  public.evidence_object_meta(text) to service_role;

-- Server-side hash verification results (versions themselves are immutable)
create table public.evidence_hash_checks (
  version_id uuid primary key references public.evidence_versions (id) on delete cascade,
  verified boolean not null,
  server_sha256 text check (server_sha256 ~ '^[0-9a-f]{64}$'),
  checked_at timestamptz not null default now()
);
create trigger evidence_hash_checks_immutable before update on public.evidence_hash_checks
  for each row execute function public.forbid_mutation();
create trigger evidence_hash_checks_no_truncate before truncate on public.evidence_hash_checks
  for each statement execute function public.forbid_mutation();
create trigger evidence_hash_checks_audit after insert on public.evidence_hash_checks
  for each row execute function public.audit_row();

alter table public.evidence_hash_checks enable row level security;
create policy "read hash checks of readable cases" on public.evidence_hash_checks
  for select to authenticated
  using (exists (
    select 1 from public.evidence_versions v join public.evidence_files f on f.id = v.evidence_file_id
    where v.id = version_id and public.can_read_application(f.application_id)));
revoke all on public.evidence_hash_checks from anon;
revoke insert, update, delete, truncate on public.evidence_hash_checks from authenticated, service_role;
grant insert on public.evidence_hash_checks to service_role;

-- E-mail dispatch for notifications
alter table public.notifications add column emailed_at timestamptz;

create extension if not exists pg_net with schema extensions;

create or replace function public.notifications_dispatch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'notify_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
  if v_url is null or v_key is null then
    return null;
  end if;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('notification_id', new.id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key)
  );
  return null;
end $$;

create trigger notifications_dispatch after insert on public.notifications
  for each row execute function public.notifications_dispatch();
```

- [ ] **Step 4: Apply and run the DB tests**

Run: `supabase db reset && supabase test db`
Expected: files 01–12 ok, `All tests successful.`

- [ ] **Step 5: Rate-limit helper** — `supabase/functions/_shared/ratelimit.ts`:

```ts
import type { Db } from "./clients.ts";
import { HttpError } from "./http.ts";

export async function enforceRateLimit(db: Db, key: string, limit: number, windowSeconds: number): Promise<void> {
  const { data, error } = await db.rpc("hit_rate_limit", {
    p_key: key,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new HttpError(500, "INTERNAL", error.message);
  if (data !== true) throw new HttpError(429, "RATE_LIMITED");
}
```

Add a test to `supabase/functions/tests/shared.test.ts`:

```ts
import { enforceRateLimit } from "../_shared/ratelimit.ts";
import { serviceClient } from "../_shared/clients.ts";

Deno.test("enforceRateLimit throws 429 after the limit", async () => {
  const db = serviceClient(await localDeps());
  const key = `test:${crypto.randomUUID()}`;
  await enforceRateLimit(db, key, 1, 60);
  let status = 0;
  try {
    await enforceRateLimit(db, key, 1, 60);
  } catch (e) {
    status = (e as { status: number }).status;
  }
  assertEquals(status, 429);
});
```

- [ ] **Step 6: Local Vault secrets script** — `scripts/local-secrets.sh`:

```bash
#!/usr/bin/env bash
# Stores the notify URL and the local service-role key in the local Vault so the
# notifications trigger can call the `notify` Edge Function. Local development only.
set -euo pipefail
eval "$(supabase status -o env | sed 's/^/export /')"
psql "$DB_URL" -v ON_ERROR_STOP=1 \
  -v notify_url="http://host.docker.internal:54321/functions/v1/notify" \
  -v service_key="$SERVICE_ROLE_KEY" <<'SQL'
delete from vault.secrets where name in ('notify_url', 'service_role_key');
select vault.create_secret(:'notify_url', 'notify_url');
select vault.create_secret(:'service_key', 'service_role_key');
SQL
echo "Local Vault secrets set."
```

`chmod +x scripts/local-secrets.sh`; add to `package.json` scripts: `"db:secrets": "scripts/local-secrets.sh"`. (If `psql` is not installed, use `brew install libpq` and `brew link --force libpq`, or run the same SQL in Studio's SQL editor; note which in the report.)

Production: set the same two Vault secrets in the hosted project (Studio → Vault) with the deployed `notify` URL — documented in Task 11's README update.

- [ ] **Step 7: Run all tests**

Run: `npm run db:types && supabase test db && npm run fn:test`
Expected: DB suite PASS (incl. 12), function tests PASS (8).

- [ ] **Step 8: Commit**

```bash
git add supabase scripts package.json shared && git commit -m "feat(db): rate limits, actor audit, evidence object metadata, hash checks, notification dispatch"
```

---
### Task 2: E-mail layer and witness functions (`witness-invite`, `witness-confirm`)

**Files:**
- Create: `supabase/functions/_shared/{mailer.ts,email-templates.ts}`, `supabase/functions/witness-invite/{handler.ts,index.ts}`, `supabase/functions/witness-confirm/{handler.ts,index.ts}`, `supabase/functions/tests/{email.test.ts,witness.test.ts}`
- Modify: `supabase/functions/tests/{helpers.ts,fakes.ts}`, `supabase/config.toml`

**Interfaces:**
- Consumes: Task 0 shared modules; `enforceRateLimit` (Task 1); SQL `witness_invites`, `witness_invite_details(p_token_hash)`, `confirm_witness(p_token_hash, p_confirmed, p_statement, p_id_last4, p_ip, p_user_agent)`, `log_action_as(...)`.
- Produces:
  - `EmailMessage { to; subject; html; text }`, `Mailer { send(m): Promise<void> }`, `resendMailer(apiKey, from, fetchFn?)`, `consoleMailer()`, `mailerFromEnv()`
  - `renderEmail(type: "witness_invite" | "status_changed" | "payment_received", locale: string, data: Record<string, string>): { subject; html; text }` — `kk`/`tr`/unknown fall back to `en`; all data HTML-escaped.
  - `OPEN_APPLICATION_STATUSES` constant in `_shared/statuses.ts`.
  - HTTP: `POST /witness-invite {witness_id}` (applicant JWT) → `{witness_id, invited_at, expires_at}`; errors `WITNESS_NOT_FOUND` 404, `FORBIDDEN` 403, `WITNESS_NOT_PENDING` 409, `APPLICATION_CLOSED` 409, `RATE_LIMITED` 429 (3 per witness per 24 h).
  - HTTP: `GET /witness-confirm?token=…` → invite details JSON; `POST /witness-confirm {token, confirmed, statement, id_last4?}` → `{status: "verified" | "declined"}`; invalid/used/expired → 410 `INVITE_INVALID`; 20 requests per IP per hour.
  - tests: `clientFor(d, jwt): Db`, `createDraftApplication(d, jwt, overrides?) → id`, `memoryMailer() → Mailer & { sent: EmailMessage[] }`

- [ ] **Step 1: Test helpers** — append to `supabase/functions/tests/helpers.ts`:

```ts
import type { Db } from "../_shared/clients.ts";
import type { Database } from "../_shared/database.types.ts";

export const SEED_CATEGORY = "20000000-0000-0000-0000-000000000001"; // "sport": video 1, photo 2, protocol 1, 2 witnesses

export function clientFor(d: BaseDeps, jwt: string): Db {
  return createClient<Database>(d.supabaseUrl, d.anonKey, {
    ...plain,
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
}

export async function createDraftApplication(
  d: BaseDeps,
  jwt: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const { data, error } = await clientFor(d, jwt).from("applications").insert({
    category_id: SEED_CATEGORY,
    title: "Most push-ups in one hour",
    description: "Continuous push-ups counted by two judges.",
    measurement_value: 2806,
    measurement_unit: "push-ups",
    record_date: "2026-09-01",
    city: "Astana",
    country_code: "KZ",
    venue: "Barys Arena",
    ...overrides,
  }).select("id").single();
  if (error) throw error;
  return data.id;
}
```

Replace `supabase/functions/tests/fakes.ts` with:

```ts
import type { EmailMessage, Mailer } from "../_shared/mailer.ts";

export function memoryMailer(): Mailer & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    send(m: EmailMessage) {
      sent.push(m);
      return Promise.resolve();
    },
  };
}
```

- [ ] **Step 2: Write the failing tests**

`supabase/functions/tests/email.test.ts`:

```ts
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderEmail } from "../_shared/email-templates.ts";

Deno.test("witness invite in Russian contains link and escapes names", () => {
  const m = renderEmail("witness_invite", "ru", {
    witness_name: "<b>Ali</b>",
    applicant_name: "Aigerim",
    record_title: "Most push-ups",
    link: "https://gbr.example/witness/abc",
    expires: "2026-10-18",
  });
  assertStringIncludes(m.subject, "GBR");
  assertStringIncludes(m.html, "https://gbr.example/witness/abc");
  assertStringIncludes(m.html, "&lt;b&gt;Ali&lt;/b&gt;");
  assert(!m.html.includes("<b>Ali</b>"));
  assertStringIncludes(m.text, "https://gbr.example/witness/abc");
  assertStringIncludes(m.subject, "Подтвердите");
});

Deno.test("unknown locale falls back to English", () => {
  const m = renderEmail("status_changed", "kk", { record_title: "X", status: "under_review", application_number: "APP-2026-000001" });
  assertStringIncludes(m.subject, "status");
  assertStringIncludes(m.text, "Under review");
});

Deno.test("payment received in English", () => {
  const m = renderEmail("payment_received", "en", { record_title: "X", amount: "150.00 USD", application_number: "" });
  assertEquals(m.subject, "GBR: payment received");
  assertStringIncludes(m.text, "150.00 USD");
});
```

`supabase/functions/tests/witness.test.ts`:

```ts
import { assert, assertEquals, assertMatch } from "@std/assert";
import { makeHandler as makeInvite } from "../witness-invite/handler.ts";
import { makeHandler as makeConfirm } from "../witness-confirm/handler.ts";
import { call, clientFor, createDraftApplication, createTestUser, localDeps } from "./helpers.ts";
import { memoryMailer } from "./fakes.ts";

async function setupWitness() {
  const d = await localDeps();
  const applicant = await createTestUser(d, { fullName: "Aigerim Applicant", locale: "ru" });
  const appId = await createDraftApplication(d, applicant.jwt);
  const { data, error } = await clientFor(d, applicant.jwt).from("witnesses")
    .insert({ application_id: appId, full_name: "Witness One", email: `w-${crypto.randomUUID()}@test.local` })
    .select("id").single();
  if (error) throw error;
  return { d, applicant, appId, witnessId: data.id };
}

Deno.test("invite → details → confirm → reuse rejected", async () => {
  const { d, applicant, witnessId } = await setupWitness();
  const mailer = memoryMailer();
  const invite = makeInvite({ ...d, mailer, linkBase: "https://gbr.example" });
  const confirm = makeConfirm(d);

  const r = await call(invite, "witness-invite", { jwt: applicant.jwt, body: { witness_id: witnessId } });
  assertEquals(r.status, 200);
  assertEquals(mailer.sent.length, 1);
  const token = mailer.sent[0].text.match(/witness\/([A-Za-z0-9_-]{43})/)?.[1];
  assert(token, "token in e-mail");

  const details = await call(confirm, "witness-confirm", { method: "GET", query: { token: token! } });
  assertEquals(details.status, 200);
  assertEquals(details.body.record_title, "Most push-ups in one hour");
  assertEquals(details.body.witness_name, "Witness One");

  const ok = await call(confirm, "witness-confirm", {
    body: { token, confirmed: true, statement: "I counted every push-up.", id_last4: "1234" },
    headers: { "x-forwarded-for": "203.0.113.7", "user-agent": "test" },
  });
  assertEquals(ok.status, 200);
  assertEquals(ok.body.status, "verified");

  const again = await call(confirm, "witness-confirm", { body: { token, confirmed: true, statement: "again" } });
  assertEquals(again.status, 410);
  assertEquals(again.body.error, "INVITE_INVALID");
});

Deno.test("decline path", async () => {
  const { d, applicant, witnessId } = await setupWitness();
  const mailer = memoryMailer();
  await call(makeInvite({ ...d, mailer, linkBase: "https://gbr.example" }), "witness-invite", {
    jwt: applicant.jwt,
    body: { witness_id: witnessId },
  });
  const token = mailer.sent[0].text.match(/witness\/([A-Za-z0-9_-]{43})/)![1];
  const r = await call(makeConfirm(d), "witness-confirm", { body: { token, confirmed: false, statement: "" } });
  assertEquals(r.body.status, "declined");
});

Deno.test("another user cannot invite", async () => {
  const { d, witnessId } = await setupWitness();
  const other = await createTestUser(d);
  const r = await call(makeInvite({ ...d, mailer: memoryMailer(), linkBase: "x" }), "witness-invite", {
    jwt: other.jwt,
    body: { witness_id: witnessId },
  });
  assertEquals(r.status, 404);
});

Deno.test("invite is rate limited to 3 per witness per day", async () => {
  const { d, applicant, witnessId } = await setupWitness();
  const invite = makeInvite({ ...d, mailer: memoryMailer(), linkBase: "x" });
  for (let i = 0; i < 3; i++) {
    assertEquals((await call(invite, "witness-invite", { jwt: applicant.jwt, body: { witness_id: witnessId } })).status, 200);
  }
  const r = await call(invite, "witness-invite", { jwt: applicant.jwt, body: { witness_id: witnessId } });
  assertEquals(r.status, 429);
});

Deno.test("malformed token is rejected without a DB call", async () => {
  const d = await localDeps();
  const r = await call(makeConfirm(d), "witness-confirm", { method: "GET", query: { token: "short" } });
  assertEquals(r.status, 410);
});

Deno.test("unauthenticated invite is 401", async () => {
  const d = await localDeps();
  const r = await call(makeInvite({ ...d, mailer: memoryMailer(), linkBase: "x" }), "witness-invite", {
    body: { witness_id: crypto.randomUUID() },
  });
  assertEquals(r.status, 401);
  assertMatch(String(r.body.error), /UNAUTHENTICATED/);
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm run fn:test`
Expected: FAIL — `Module not found ".../_shared/email-templates.ts"` / `.../witness-invite/handler.ts`.

- [ ] **Step 4: Implement shared e-mail modules**

`supabase/functions/_shared/statuses.ts`:

```ts
export const OPEN_APPLICATION_STATUSES = [
  "draft",
  "submitted",
  "pre_check",
  "under_review",
  "additional_evidence",
  "committee_review",
] as const;
```

`supabase/functions/_shared/mailer.ts`:

```ts
export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface Mailer {
  send(m: EmailMessage): Promise<void>;
}

export function resendMailer(apiKey: string, from: string, fetchFn: typeof fetch = fetch): Mailer {
  return {
    async send(m) {
      const res = await fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [m.to], subject: m.subject, html: m.html, text: m.text }),
      });
      if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
    },
  };
}

export function consoleMailer(): Mailer {
  return {
    send(m) {
      console.log(`[mail:dev] to=${m.to} subject=${m.subject}\n${m.text}`);
      return Promise.resolve();
    },
  };
}

export function mailerFromEnv(): Mailer {
  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM") ?? "GBR <no-reply@example.org>";
  return key ? resendMailer(key, from) : consoleMailer();
}
```

`supabase/functions/_shared/email-templates.ts`:

```ts
type EmailType = "witness_invite" | "status_changed" | "payment_received";
type Lang = "en" | "ru";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const STATUS: Record<Lang, Record<string, string>> = {
  en: {
    draft: "Draft",
    submitted: "Submitted",
    pre_check: "Automatic check",
    under_review: "Under review",
    additional_evidence: "Additional evidence requested",
    committee_review: "Committee review",
    approved: "Approved",
    rejected: "Rejected",
    appeal: "Appeal",
    certified: "Certified — certificate issued",
  },
  ru: {
    draft: "Черновик",
    submitted: "Подана",
    pre_check: "Автоматическая проверка",
    under_review: "На рассмотрении",
    additional_evidence: "Запрошены дополнительные доказательства",
    committee_review: "Рассмотрение комиссией",
    approved: "Одобрена",
    rejected: "Отклонена",
    appeal: "Апелляция",
    certified: "Рекорд зарегистрирован, сертификат выпущен",
  },
};

const TEMPLATES: Record<Lang, Record<EmailType, { subject: string; lines: string[] }>> = {
  en: {
    witness_invite: {
      subject: "GBR: please confirm you witnessed a record attempt",
      lines: [
        "Hello {witness_name},",
        "{applicant_name} named you as a witness of the record attempt “{record_title}”.",
        "Please confirm what you saw: {link}",
        "The link is personal and valid until {expires}.",
      ],
    },
    status_changed: {
      subject: "GBR: application status changed",
      lines: ["Your application {application_number} “{record_title}” has a new status: {status_label}."],
    },
    payment_received: {
      subject: "GBR: payment received",
      lines: ["We received {amount} for your application “{record_title}”. Thank you."],
    },
  },
  ru: {
    witness_invite: {
      subject: "GBR: подтвердите, что вы были свидетелем попытки рекорда",
      lines: [
        "Здравствуйте, {witness_name}!",
        "{applicant_name} указал(а) вас свидетелем попытки рекорда «{record_title}».",
        "Подтвердите, пожалуйста, что вы видели: {link}",
        "Ссылка персональная и действует до {expires}.",
      ],
    },
    status_changed: {
      subject: "GBR: статус заявки изменён",
      lines: ["У вашей заявки {application_number} «{record_title}» новый статус: {status_label}."],
    },
    payment_received: {
      subject: "GBR: оплата получена",
      lines: ["Мы получили оплату {amount} по заявке «{record_title}». Спасибо."],
    },
  },
};

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fill(line: string, data: Record<string, string>, escape: boolean): string {
  return line.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = data[k] ?? "";
    return escape ? escapeHtml(v) : v;
  });
}

export function renderEmail(type: EmailType, locale: string, data: Record<string, string>): RenderedEmail {
  const lang: Lang = locale === "ru" ? "ru" : "en";
  const values = { ...data, status_label: STATUS[lang][data.status ?? ""] ?? data.status ?? "" };
  const t = TEMPLATES[lang][type];
  const text = t.lines.map((l) => fill(l, values, false)).join("\n\n");
  const body = t.lines.map((l) => `<p>${fill(l, values, true).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`)
    .join("");
  const html =
    `<div style="font-family:Arial,sans-serif;color:#0B1F3A;max-width:560px">` +
    `<p style="font-size:12px;letter-spacing:2px;color:#C8102E">GBR — EVERY RECORD IS A HISTORY</p>${body}</div>`;
  return { subject: t.subject, html, text };
}
```

- [ ] **Step 5: Implement `witness-invite`**

`supabase/functions/witness-invite/handler.ts`:

```ts
import { serviceClient, userClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, isUuid, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { requireUser } from "../_shared/auth.ts";
import { randomToken, sha256Hex } from "../_shared/crypto.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";
import { renderEmail } from "../_shared/email-templates.ts";
import type { Mailer } from "../_shared/mailer.ts";
import { OPEN_APPLICATION_STATUSES } from "../_shared/statuses.ts";

export interface InviteDeps extends BaseDeps {
  mailer: Mailer;
  linkBase: string;
  now?: () => Date;
}

const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export function makeHandler(deps: InviteDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const user = await requireUser(deps, req);
    const { witness_id } = await readJson<{ witness_id?: string }>(req);
    if (!isUuid(witness_id)) throw new HttpError(400, "BAD_REQUEST", "witness_id must be a uuid");

    const db = userClient(deps, req);
    const { data: witness, error } = await db.from("witnesses")
      .select("id, application_id, full_name, email, status").eq("id", witness_id).maybeSingle();
    if (error) throw fromDbError(error);
    if (!witness) throw new HttpError(404, "WITNESS_NOT_FOUND");

    const { data: app, error: appError } = await db.from("applications")
      .select("id, applicant_id, status, title").eq("id", witness.application_id).single();
    if (appError) throw fromDbError(appError);
    if (app.applicant_id !== user.id) throw new HttpError(403, "FORBIDDEN");
    if (witness.status !== "pending") throw new HttpError(409, "WITNESS_NOT_PENDING");
    if (!(OPEN_APPLICATION_STATUSES as readonly string[]).includes(app.status)) {
      throw new HttpError(409, "APPLICATION_CLOSED");
    }

    const svc = serviceClient(deps);
    await enforceRateLimit(svc, `witness-invite:${witness.id}`, 3, 86400);

    const token = randomToken();
    const now = deps.now?.() ?? new Date();
    const expires = new Date(now.getTime() + INVITE_TTL_MS);
    const { error: upsertError } = await svc.from("witness_invites").upsert({
      witness_id: witness.id,
      token_hash: await sha256Hex(token),
      expires_at: expires.toISOString(),
      invited_at: now.toISOString(),
    }, { onConflict: "witness_id" });
    if (upsertError) throw fromDbError(upsertError);

    const { data: profile } = await svc.from("profiles").select("full_name, locale").eq("id", user.id).single();
    const mail = renderEmail("witness_invite", profile?.locale ?? "en", {
      witness_name: witness.full_name,
      applicant_name: profile?.full_name ?? "",
      record_title: app.title ?? "",
      link: `${deps.linkBase}/witness/${token}`,
      expires: expires.toISOString().slice(0, 10),
    });
    await deps.mailer.send({ to: witness.email, ...mail });

    await svc.rpc("log_action_as", {
      p_actor: user.id,
      p_action: "witness_invite",
      p_entity: "witnesses",
      p_entity_id: witness.id,
      p_ip: clientIp(req),
      p_request_id: requestId(req),
    });
    return json({ witness_id: witness.id, invited_at: now.toISOString(), expires_at: expires.toISOString() });
  });
}
```

`supabase/functions/witness-invite/index.ts`:

```ts
import { baseDepsFromEnv, requireEnv } from "../_shared/env.ts";
import { mailerFromEnv } from "../_shared/mailer.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({ ...baseDepsFromEnv(), mailer: mailerFromEnv(), linkBase: requireEnv("APP_LINK_BASE") }));
```

- [ ] **Step 6: Implement `witness-confirm`**

`supabase/functions/witness-confirm/handler.ts`:

```ts
import { serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, json, readJson, requireMethod } from "../_shared/http.ts";
import { sha256Hex } from "../_shared/crypto.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

interface ConfirmBody {
  token?: string;
  confirmed?: boolean;
  statement?: string;
  id_last4?: string | null;
}

export function makeHandler(deps: BaseDeps) {
  return handle(async (req) => {
    requireMethod(req, "GET", "POST");
    const svc = serviceClient(deps);
    const ip = clientIp(req);
    await enforceRateLimit(svc, `witness-confirm:${ip ?? "unknown"}`, 20, 3600);

    if (req.method === "GET") {
      const token = new URL(req.url).searchParams.get("token") ?? "";
      if (!TOKEN_RE.test(token)) throw new HttpError(410, "INVITE_INVALID");
      const { data, error } = await svc.rpc("witness_invite_details", { p_token_hash: await sha256Hex(token) });
      if (error) throw fromDbError(error);
      return json(data as Record<string, unknown>);
    }

    const body = await readJson<ConfirmBody>(req);
    if (!body.token || !TOKEN_RE.test(body.token)) throw new HttpError(410, "INVITE_INVALID");
    if (typeof body.confirmed !== "boolean") throw new HttpError(400, "BAD_REQUEST", "confirmed must be boolean");
    const statement = (body.statement ?? "").trim();
    if (body.confirmed && statement.length === 0) throw new HttpError(400, "STATEMENT_REQUIRED");
    if (statement.length > 5000) throw new HttpError(400, "STATEMENT_TOO_LONG");
    if (body.id_last4 != null && !/^[0-9A-Za-z]{1,4}$/.test(body.id_last4)) {
      throw new HttpError(400, "BAD_REQUEST", "id_last4 must be 1-4 letters or digits");
    }

    const { data, error } = await svc.rpc("confirm_witness", {
      p_token_hash: await sha256Hex(body.token),
      p_confirmed: body.confirmed,
      p_statement: statement,
      p_id_last4: body.id_last4 ?? null,
      p_ip: ip,
      p_user_agent: req.headers.get("user-agent"),
    });
    if (error) throw fromDbError(error);
    return json({ status: (data as { status: string }).status });
  });
}
```

`supabase/functions/witness-confirm/index.ts`:

```ts
import { baseDepsFromEnv } from "../_shared/env.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler(baseDepsFromEnv()));
```

- [ ] **Step 7: Function config** — append to `supabase/config.toml`:

```toml
[functions.witness-invite]
verify_jwt = true
import_map = "./functions/deno.json"

[functions.witness-confirm]
verify_jwt = false
import_map = "./functions/deno.json"
```

- [ ] **Step 8: Run tests to verify they pass**

Run: `npm run fn:test && npm run fn:check`
Expected: all tests PASS (Task 0–1 tests + 3 e-mail + 6 witness); type check clean.

- [ ] **Step 9: Commit**

```bash
git add supabase && git commit -m "feat(fn): e-mail templates, witness invite and confirmation functions"
```

---
### Task 3: `evidence-finalize` — validate the uploaded object, re-hash, register the version

**Files:**
- Create: `supabase/functions/evidence-finalize/{handler.ts,index.ts}`, `supabase/functions/tests/evidence.test.ts`
- Modify: `supabase/config.toml`

**Interfaces:**
- Consumes: Task 0 shared modules; SQL `evidence_object_meta(p_path)`, `register_evidence_version(p_file, p_storage_path, p_file_name, p_mime, p_size, p_sha256, p_uploaded_by)`, `evidence_hash_checks`, `log_action_as`.
- Produces: `POST /evidence-finalize {evidence_file_id, storage_path, sha256}` (applicant JWT) → `{version_id, version, verified}`. Errors: `BAD_REQUEST` 400, `EVIDENCE_NOT_FOUND` 404, `FORBIDDEN` 403, `EVIDENCE_LOCKED` 409, `EVIDENCE_PATH_INVALID` 422, `UNSUPPORTED_MEDIA_TYPE` 415, `FILE_TOO_LARGE` 413, `HASH_MISMATCH` 422.
- Constants exported from the handler: `ALLOWED_MIME_TYPES` (identical to the `evidence` bucket list), `MAX_BYTES = 5368709120`, `HASH_VERIFY_MAX_BYTES = 209715200`.
- Client contract for Plan 3: upload with TUS to `evidence/{application_id}/{evidence_file_id}/{uuid}-{file_name}`, compute SHA-256 on device, then call this function. `file_name` stored = path segment after the first `-` of the last segment.

- [ ] **Step 1: Write the failing test** — `supabase/functions/tests/evidence.test.ts`:

```ts
import { assertEquals } from "@std/assert";
import { makeHandler } from "../evidence-finalize/handler.ts";
import { sha256Hex } from "../_shared/crypto.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, clientFor, createDraftApplication, createTestUser, localDeps } from "./helpers.ts";

async function setup() {
  const d = await localDeps();
  const applicant = await createTestUser(d);
  const appId = await createDraftApplication(d, applicant.jwt);
  const db = clientFor(d, applicant.jwt);
  const { data: file, error } = await db.from("evidence_files")
    .insert({ application_id: appId, evidence_type: "video", title: "Full attempt" }).select("id").single();
  if (error) throw error;
  const bytes = new TextEncoder().encode(`video-bytes-${crypto.randomUUID()}`);
  const path = `${appId}/${file.id}/${crypto.randomUUID()}-attempt.mp4`;
  const up = await db.storage.from("evidence").upload(path, bytes, { contentType: "video/mp4" });
  if (up.error) throw up.error;
  return { d, applicant, appId, fileId: file.id, path, sha: await sha256Hex(bytes) };
}

Deno.test("finalize verifies hash and registers version 1", async () => {
  const s = await setup();
  const r = await call(makeHandler(s.d), "evidence-finalize", {
    jwt: s.applicant.jwt,
    body: { evidence_file_id: s.fileId, storage_path: s.path, sha256: s.sha },
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.version, 1);
  assertEquals(r.body.verified, true);
  const { data } = await serviceClient(s.d).from("evidence_versions").select("file_name, mime_type").eq("id", r.body.version_id as string).single();
  assertEquals(data?.file_name, "attempt.mp4");
  assertEquals(data?.mime_type, "video/mp4");
});

Deno.test("hash mismatch is rejected", async () => {
  const s = await setup();
  const r = await call(makeHandler(s.d), "evidence-finalize", {
    jwt: s.applicant.jwt,
    body: { evidence_file_id: s.fileId, storage_path: s.path, sha256: "0".repeat(64) },
  });
  assertEquals(r.status, 422);
  assertEquals(r.body.error, "HASH_MISMATCH");
});

Deno.test("files above the verify limit are registered unverified", async () => {
  const s = await setup();
  const r = await call(makeHandler({ ...s.d, hashVerifyMaxBytes: 1 }), "evidence-finalize", {
    jwt: s.applicant.jwt,
    body: { evidence_file_id: s.fileId, storage_path: s.path, sha256: "0".repeat(64) },
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.verified, false);
});

Deno.test("unknown object path is rejected", async () => {
  const s = await setup();
  const r = await call(makeHandler(s.d), "evidence-finalize", {
    jwt: s.applicant.jwt,
    body: { evidence_file_id: s.fileId, storage_path: `${s.appId}/${s.fileId}/missing.mp4`, sha256: s.sha },
  });
  assertEquals(r.status, 422);
  assertEquals(r.body.error, "EVIDENCE_PATH_INVALID");
});

Deno.test("other user cannot finalize", async () => {
  const s = await setup();
  const other = await createTestUser(s.d);
  const r = await call(makeHandler(s.d), "evidence-finalize", {
    jwt: other.jwt,
    body: { evidence_file_id: s.fileId, storage_path: s.path, sha256: s.sha },
  });
  assertEquals(r.status, 404);
});

Deno.test("locked case cannot receive new versions", async () => {
  const s = await setup();
  await serviceClient(s.d).from("applications").update({ status: "under_review" }).eq("id", s.appId);
  const r = await call(makeHandler(s.d), "evidence-finalize", {
    jwt: s.applicant.jwt,
    body: { evidence_file_id: s.fileId, storage_path: s.path, sha256: s.sha },
  });
  assertEquals(r.status, 409);
  assertEquals(r.body.error, "EVIDENCE_LOCKED");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run fn:test`
Expected: FAIL — `Module not found ".../evidence-finalize/handler.ts"`.

- [ ] **Step 3: Implement** — `supabase/functions/evidence-finalize/handler.ts`:

```ts
import { serviceClient, userClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, isUuid, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { requireUser } from "../_shared/auth.ts";
import { sha256HexStream } from "../_shared/crypto.ts";

export const ALLOWED_MIME_TYPES = [
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];
export const MAX_BYTES = 5368709120;
export const HASH_VERIFY_MAX_BYTES = 209715200;

export interface FinalizeDeps extends BaseDeps {
  hashVerifyMaxBytes?: number;
}

interface Body {
  evidence_file_id?: string;
  storage_path?: string;
  sha256?: string;
}

function fileNameFromPath(path: string): string {
  const last = path.split("/").pop() ?? "";
  const dash = last.indexOf("-");
  return dash >= 0 ? last.slice(dash + 1) : last;
}

async function streamObjectHash(deps: BaseDeps, path: string): Promise<string> {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(`${deps.supabaseUrl}/storage/v1/object/evidence/${encoded}`, {
    headers: { Authorization: `Bearer ${deps.serviceKey}`, apikey: deps.serviceKey },
  });
  if (!res.ok || !res.body) throw new HttpError(422, "EVIDENCE_PATH_INVALID");
  return await sha256HexStream(res.body);
}

export function makeHandler(deps: FinalizeDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const user = await requireUser(deps, req);
    const body = await readJson<Body>(req);
    if (!isUuid(body.evidence_file_id) || typeof body.storage_path !== "string" || !/^[0-9a-f]{64}$/.test(body.sha256 ?? "")) {
      throw new HttpError(400, "BAD_REQUEST");
    }

    const db = userClient(deps, req);
    const { data: file, error } = await db.from("evidence_files")
      .select("id, application_id").eq("id", body.evidence_file_id).maybeSingle();
    if (error) throw fromDbError(error);
    if (!file) throw new HttpError(404, "EVIDENCE_NOT_FOUND");
    const { data: app, error: appError } = await db.from("applications")
      .select("applicant_id, status").eq("id", file.application_id).single();
    if (appError) throw fromDbError(appError);
    if (app.applicant_id !== user.id) throw new HttpError(403, "FORBIDDEN");
    if (app.status !== "draft" && app.status !== "additional_evidence") throw new HttpError(409, "EVIDENCE_LOCKED");

    const svc = serviceClient(deps);
    const { data: meta, error: metaError } = await svc.rpc("evidence_object_meta", { p_path: body.storage_path });
    if (metaError) throw fromDbError(metaError);
    if (!meta) throw new HttpError(422, "EVIDENCE_PATH_INVALID");
    const { size, mimetype } = meta as { size?: number; mimetype?: string };
    if (!mimetype || !ALLOWED_MIME_TYPES.includes(mimetype)) throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE");
    if (typeof size !== "number" || size <= 0) throw new HttpError(422, "EVIDENCE_PATH_INVALID");
    if (size > MAX_BYTES) throw new HttpError(413, "FILE_TOO_LARGE");

    let verified = false;
    let serverHash: string | null = null;
    if (size <= (deps.hashVerifyMaxBytes ?? HASH_VERIFY_MAX_BYTES)) {
      serverHash = await streamObjectHash(deps, body.storage_path);
      if (serverHash !== body.sha256) throw new HttpError(422, "HASH_MISMATCH");
      verified = true;
    }

    const { data: version, error: regError } = await svc.rpc("register_evidence_version", {
      p_file: file.id,
      p_storage_path: body.storage_path,
      p_file_name: fileNameFromPath(body.storage_path),
      p_mime: mimetype,
      p_size: size,
      p_sha256: body.sha256!,
      p_uploaded_by: user.id,
    });
    if (regError) throw fromDbError(regError);
    const v = version as { id: string; version: number };

    const { error: checkError } = await svc.from("evidence_hash_checks")
      .insert({ version_id: v.id, verified, server_sha256: serverHash });
    if (checkError) throw fromDbError(checkError);

    await svc.rpc("log_action_as", {
      p_actor: user.id,
      p_action: "evidence_finalize",
      p_entity: "evidence_versions",
      p_entity_id: v.id,
      p_data: { verified, size },
      p_ip: clientIp(req),
      p_request_id: requestId(req),
    });
    return json({ version_id: v.id, version: v.version, verified });
  });
}
```

`supabase/functions/evidence-finalize/index.ts`:

```ts
import { baseDepsFromEnv } from "../_shared/env.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler(baseDepsFromEnv()));
```

Append to `supabase/config.toml`:

```toml
[functions.evidence-finalize]
verify_jwt = true
import_map = "./functions/deno.json"
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm run fn:test && npm run fn:check`
Expected: all PASS (6 new).

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(fn): evidence-finalize with server-side hash verification"
```

---
### Task 4: `precheck` — completeness check and submission

**Files:**
- Create: `supabase/functions/_shared/precheck.ts`, `supabase/functions/precheck/{handler.ts,index.ts}`, `supabase/functions/tests/{precheck-unit.test.ts,precheck.test.ts}`
- Modify: `supabase/functions/tests/helpers.ts` (add `completeApplication`), `supabase/config.toml`

**Interfaces:**
- Consumes: Task 0 shared modules; SQL `application_fee(p_app)`, `transition_application(p_app, p_to, p_reason)`, `register_evidence_version(...)`, `log_action_as(...)`; tables `applications`, `record_categories`, `category_requirements`, `evidence_files`, `witnesses`, `rule_versions`, `payments`.
- Produces:
  - `evaluatePrecheck(s: PrecheckSnapshot): PrecheckResult` — pure. `PrecheckResult = { ready: boolean; readiness: number /*0–100*/; items: CheckItem[] }`, `CheckItem = { id: string; step: number; ok: boolean; blocking: boolean; detail?: string }`. Item ids: `field:<column>` (steps 2–6), `category_active` (2), `evidence:<type>` (8, detail `have/min`), `witnesses` (9, detail `count/min`), `rules` (11), `declaration` (11), `payment` (12, detail = payment status or `none`), `duplicates` (3, non-blocking).
  - `POST /precheck {application_id, mode: "dry_run" | "submit"}` (applicant JWT).
    - `dry_run` (draft only) → `200 PrecheckResult`.
    - `submit` → if not ready: `422 {error: "INCOMPLETE", result}` and nothing changes; if ready: stores `precheck_result`, runs `submitted → pre_check → under_review` with the service role, writes `log_action_as(actor=applicant, 'submit')`, returns `200 {status: "under_review", application_number, result}`. A case left in `submitted`/`pre_check` by an earlier failed call is resumed.
    - Errors: `APPLICATION_NOT_FOUND` 404, `FORBIDDEN` 403, `NOT_DRAFT` 409, `HOLDER_NAME_REQUIRED` 422.
  - test helper `completeApplication(d, applicant) → appId` builds a case that passes every check for seed category `sport`.

- [ ] **Step 1: Write the failing unit test** — `supabase/functions/tests/precheck-unit.test.ts`:

```ts
import { assert, assertEquals } from "@std/assert";
import { evaluatePrecheck, type PrecheckSnapshot } from "../_shared/precheck.ts";

function complete(): PrecheckSnapshot {
  return {
    application: {
      category_id: "c",
      title: "T",
      description: "D",
      measurement_value: 10,
      measurement_unit: "u",
      record_date: "2026-09-01",
      city: "Astana",
      country_code: "KZ",
      rules_version_id: "r1",
      rules_accepted_at: "2026-09-02T00:00:00Z",
      declaration_accepted_at: "2026-09-02T00:00:00Z",
    },
    category: { active: true, min_witnesses: 2 },
    requirements: [
      { evidence_type: "video", min_count: 1, required: true },
      { evidence_type: "photo", min_count: 2, required: true },
      { evidence_type: "document", min_count: 1, required: false },
    ],
    evidence: [
      { evidence_type: "video", status: "uploaded", current_version_id: "v1" },
      { evidence_type: "photo", status: "accepted", current_version_id: "v2" },
      { evidence_type: "photo", status: "uploaded", current_version_id: "v3" },
    ],
    witnessCount: 2,
    latestRulesVersionId: "r1",
    fee: { amount: 15000, currency: "USD" },
    payment: { status: "paid", amount: 15000, currency: "USD" },
    duplicateNumbers: [],
  };
}

const item = (r: ReturnType<typeof evaluatePrecheck>, id: string) => r.items.find((i) => i.id === id)!;

Deno.test("complete snapshot is ready", () => {
  const r = evaluatePrecheck(complete());
  assert(r.ready);
  assertEquals(r.readiness, 100);
});

Deno.test("missing fields and evidence are listed with steps", () => {
  const s = complete();
  s.application.title = "  ";
  s.evidence = s.evidence.filter((e) => e.evidence_type !== "photo");
  const r = evaluatePrecheck(s);
  assert(!r.ready);
  assertEquals(item(r, "field:title").ok, false);
  assertEquals(item(r, "field:title").step, 3);
  assertEquals(item(r, "evidence:photo").detail, "0/2");
  assertEquals(item(r, "evidence:photo").step, 8);
  assertEquals(r.items.some((i) => i.id === "evidence:document"), false);
});

Deno.test("rejected or version-less evidence does not count", () => {
  const s = complete();
  s.evidence[0] = { evidence_type: "video", status: "rejected", current_version_id: "v1" };
  s.evidence.push({ evidence_type: "video", status: "uploaded", current_version_id: null });
  assertEquals(item(evaluatePrecheck(s), "evidence:video").ok, false);
});

Deno.test("payment must be paid with the current fee", () => {
  const s = complete();
  s.payment = { status: "paid", amount: 10000, currency: "USD" };
  assertEquals(item(evaluatePrecheck(s), "payment").ok, false);
  s.payment = { status: "pending", amount: 15000, currency: "USD" };
  assertEquals(item(evaluatePrecheck(s), "payment").detail, "pending");
  s.payment = null;
  assertEquals(item(evaluatePrecheck(s), "payment").detail, "none");
});

Deno.test("rules must be the latest published version", () => {
  const s = complete();
  s.latestRulesVersionId = "r2";
  assertEquals(item(evaluatePrecheck(s), "rules").ok, false);
});

Deno.test("duplicates warn but do not block", () => {
  const s = complete();
  s.duplicateNumbers = ["APP-2026-000001"];
  const r = evaluatePrecheck(s);
  assert(r.ready);
  assertEquals(item(r, "duplicates").ok, false);
  assertEquals(item(r, "duplicates").blocking, false);
});

Deno.test("too few witnesses blocks", () => {
  const s = complete();
  s.witnessCount = 1;
  const r = evaluatePrecheck(s);
  assert(!r.ready);
  assertEquals(item(r, "witnesses").detail, "1/2");
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm run fn:test`
Expected: FAIL — `Module not found ".../_shared/precheck.ts"`.

- [ ] **Step 3: Implement the evaluator** — `supabase/functions/_shared/precheck.ts`:

```ts
export interface PrecheckSnapshot {
  application: {
    category_id: string | null;
    title: string | null;
    description: string | null;
    measurement_value: number | null;
    measurement_unit: string | null;
    record_date: string | null;
    city: string | null;
    country_code: string | null;
    rules_version_id: string | null;
    rules_accepted_at: string | null;
    declaration_accepted_at: string | null;
  };
  category: { active: boolean; min_witnesses: number } | null;
  requirements: { evidence_type: string; min_count: number; required: boolean }[];
  evidence: { evidence_type: string; status: string; current_version_id: string | null }[];
  witnessCount: number;
  latestRulesVersionId: string | null;
  fee: { amount: number; currency: string } | null;
  payment: { status: string; amount: number; currency: string } | null;
  duplicateNumbers: string[];
}

export interface CheckItem {
  id: string;
  step: number;
  ok: boolean;
  blocking: boolean;
  detail?: string;
}

export interface PrecheckResult {
  ready: boolean;
  readiness: number;
  items: CheckItem[];
}

const REQUIRED_FIELDS: [keyof PrecheckSnapshot["application"], number][] = [
  ["category_id", 2],
  ["title", 3],
  ["description", 4],
  ["measurement_value", 5],
  ["measurement_unit", 5],
  ["record_date", 6],
  ["city", 6],
  ["country_code", 6],
];

function present(v: unknown): boolean {
  return v !== null && v !== undefined && !(typeof v === "string" && v.trim() === "");
}

export function evaluatePrecheck(s: PrecheckSnapshot): PrecheckResult {
  const items: CheckItem[] = [];

  for (const [field, step] of REQUIRED_FIELDS) {
    items.push({ id: `field:${field}`, step, ok: present(s.application[field]), blocking: true });
  }
  items.push({ id: "category_active", step: 2, ok: s.category?.active === true, blocking: true });

  for (const req of s.requirements.filter((r) => r.required)) {
    const have = s.evidence.filter((e) =>
      e.evidence_type === req.evidence_type && e.current_version_id !== null &&
      e.status !== "rejected" && e.status !== "superseded"
    ).length;
    items.push({
      id: `evidence:${req.evidence_type}`,
      step: 8,
      ok: have >= req.min_count,
      blocking: true,
      detail: `${have}/${req.min_count}`,
    });
  }

  const minWitnesses = s.category?.min_witnesses ?? 0;
  items.push({
    id: "witnesses",
    step: 9,
    ok: s.witnessCount >= minWitnesses,
    blocking: true,
    detail: `${s.witnessCount}/${minWitnesses}`,
  });

  items.push({
    id: "rules",
    step: 11,
    ok: s.latestRulesVersionId !== null && s.application.rules_version_id === s.latestRulesVersionId &&
      present(s.application.rules_accepted_at),
    blocking: true,
  });
  items.push({ id: "declaration", step: 11, ok: present(s.application.declaration_accepted_at), blocking: true });

  const paid = s.payment !== null && s.fee !== null && s.payment.status === "paid" &&
    s.payment.amount === s.fee.amount && s.payment.currency === s.fee.currency;
  items.push({ id: "payment", step: 12, ok: paid, blocking: true, detail: s.payment?.status ?? "none" });

  items.push({
    id: "duplicates",
    step: 3,
    ok: s.duplicateNumbers.length === 0,
    blocking: false,
    detail: s.duplicateNumbers.length ? s.duplicateNumbers.join(", ") : undefined,
  });

  const blocking = items.filter((i) => i.blocking);
  const passed = blocking.filter((i) => i.ok).length;
  return { ready: passed === blocking.length, readiness: Math.round((100 * passed) / blocking.length), items };
}
```

Run `npm run fn:test` — the 7 unit tests pass.

- [ ] **Step 4: Test helper** — append to `supabase/functions/tests/helpers.ts`:

```ts
// Builds a case for seed category "sport" that passes every pre-check item.
export async function completeApplication(
  d: BaseDeps,
  applicant: { id: string; jwt: string },
): Promise<string> {
  const appId = await createDraftApplication(d, applicant.jwt);
  const db = clientFor(d, applicant.jwt);
  const svc = serviceClient(d);

  for (const [type, count] of [["video", 1], ["photo", 2], ["protocol", 1]] as const) {
    for (let i = 0; i < count; i++) {
      const { data: file, error } = await db.from("evidence_files")
        .insert({ application_id: appId, evidence_type: type }).select("id").single();
      if (error) throw error;
      const path = `${appId}/${file.id}/${crypto.randomUUID()}-${type}.bin`;
      const mime = type === "video" ? "video/mp4" : type === "photo" ? "image/jpeg" : "application/pdf";
      const up = await db.storage.from("evidence").upload(path, new TextEncoder().encode(path), { contentType: mime });
      if (up.error) throw up.error;
      const reg = await svc.rpc("register_evidence_version", {
        p_file: file.id,
        p_storage_path: path,
        p_file_name: `${type}.bin`,
        p_mime: mime,
        p_size: path.length,
        p_sha256: "a".repeat(64),
        p_uploaded_by: applicant.id,
      });
      if (reg.error) throw reg.error;
    }
  }

  for (const n of [1, 2]) {
    const { error } = await db.from("witnesses")
      .insert({ application_id: appId, full_name: `Witness ${n}`, email: `w${n}-${crypto.randomUUID()}@test.local` });
    if (error) throw error;
  }

  const { data: rules } = await svc.from("rule_versions").select("id")
    .not("published_at", "is", null).order("published_at", { ascending: false }).limit(1).single();
  const now = new Date().toISOString();
  const upd = await db.from("applications")
    .update({ rules_version_id: rules!.id, rules_accepted_at: now, declaration_accepted_at: now }).eq("id", appId);
  if (upd.error) throw upd.error;

  const pay = await svc.from("payments").insert({
    application_id: appId,
    amount: 15000,
    currency: "USD",
    status: "paid",
    stripe_session_id: `cs_test_${crypto.randomUUID()}`,
  });
  if (pay.error) throw pay.error;
  return appId;
}
```

- [ ] **Step 5: Write the failing integration test** — `supabase/functions/tests/precheck.test.ts`:

```ts
import { assert, assertEquals, assertMatch } from "@std/assert";
import { makeHandler } from "../precheck/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, completeApplication, createDraftApplication, createTestUser, localDeps } from "./helpers.ts";

Deno.test("dry run on a fresh draft is not ready", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  const appId = await createDraftApplication(d, u.jwt);
  const r = await call(makeHandler(d), "precheck", { jwt: u.jwt, body: { application_id: appId, mode: "dry_run" } });
  assertEquals(r.status, 200);
  assertEquals(r.body.ready, false);
  assert((r.body.readiness as number) < 100);
});

Deno.test("submit of an incomplete case is refused and changes nothing", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  const appId = await createDraftApplication(d, u.jwt);
  const r = await call(makeHandler(d), "precheck", { jwt: u.jwt, body: { application_id: appId, mode: "submit" } });
  assertEquals(r.status, 422);
  assertEquals(r.body.error, "INCOMPLETE");
  const { data } = await serviceClient(d).from("applications").select("status").eq("id", appId).single();
  assertEquals(data?.status, "draft");
});

Deno.test("complete case is submitted to review with a number and an audit actor", async () => {
  const d = await localDeps();
  const u = await createTestUser(d, { fullName: "Aigerim Applicant" });
  const appId = await completeApplication(d, u);
  const handler = makeHandler(d);
  const dry = await call(handler, "precheck", { jwt: u.jwt, body: { application_id: appId, mode: "dry_run" } });
  assertEquals(dry.body.ready, true);

  const r = await call(handler, "precheck", { jwt: u.jwt, body: { application_id: appId, mode: "submit" } });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "under_review");
  assertMatch(String(r.body.application_number), /^APP-\d{4}-\d{6,}$/);

  const svc = serviceClient(d);
  const { data: app } = await svc.from("applications").select("status, holder_name, precheck_result").eq("id", appId).single();
  assertEquals(app?.status, "under_review");
  assertEquals(app?.holder_name, "Aigerim Applicant");
  assertEquals((app?.precheck_result as { ready: boolean }).ready, true);
  const { data: audit } = await svc.from("audit_log").select("actor_id").eq("action", "submit").eq("entity_id", appId).single();
  assertEquals(audit?.actor_id, u.id);

  const again = await call(handler, "precheck", { jwt: u.jwt, body: { application_id: appId, mode: "submit" } });
  assertEquals(again.status, 409);
  assertEquals(again.body.error, "NOT_DRAFT");
});

Deno.test("another applicant gets 404", async () => {
  const d = await localDeps();
  const owner = await createTestUser(d);
  const other = await createTestUser(d);
  const appId = await createDraftApplication(d, owner.jwt);
  const r = await call(makeHandler(d), "precheck", { jwt: other.jwt, body: { application_id: appId, mode: "dry_run" } });
  assertEquals(r.status, 404);
});

Deno.test("bad mode is 400", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  const appId = await createDraftApplication(d, u.jwt);
  const r = await call(makeHandler(d), "precheck", { jwt: u.jwt, body: { application_id: appId, mode: "nope" } });
  assertEquals(r.status, 400);
});
```

- [ ] **Step 6: Run to verify failure**

Run: `npm run fn:test`
Expected: FAIL — `Module not found ".../precheck/handler.ts"`.

- [ ] **Step 7: Implement the handler** — `supabase/functions/precheck/handler.ts`:

```ts
import { type Db, serviceClient, userClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, isUuid, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { requireUser } from "../_shared/auth.ts";
import { evaluatePrecheck, type PrecheckSnapshot } from "../_shared/precheck.ts";

type Mode = "dry_run" | "submit";

async function loadSnapshot(svc: Db, appId: string): Promise<PrecheckSnapshot> {
  const { data: app, error } = await svc.from("applications").select("*").eq("id", appId).single();
  if (error) throw fromDbError(error);

  const [category, requirements, evidence, witnesses, rules, fee, payment] = await Promise.all([
    app.category_id
      ? svc.from("record_categories").select("active, min_witnesses").eq("id", app.category_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    app.category_id
      ? svc.from("category_requirements").select("evidence_type, min_count, required").eq("category_id", app.category_id)
      : Promise.resolve({ data: [], error: null }),
    svc.from("evidence_files").select("evidence_type, status, current_version_id").eq("application_id", appId),
    svc.from("witnesses").select("id", { count: "exact", head: true }).eq("application_id", appId),
    svc.from("rule_versions").select("id").not("published_at", "is", null).lte("published_at", new Date().toISOString())
      .order("published_at", { ascending: false }).limit(1).maybeSingle(),
    app.category_id ? svc.rpc("application_fee", { p_app: appId }) : Promise.resolve({ data: [], error: null }),
    svc.from("payments").select("status, amount, currency").eq("application_id", appId)
      .in("status", ["pending", "paid"]).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  for (const r of [category, requirements, evidence, witnesses, rules, fee, payment]) {
    if (r.error) throw fromDbError(r.error);
  }

  let duplicateNumbers: string[] = [];
  if (app.category_id && app.record_date && app.title) {
    const { data: same, error: dupError } = await svc.from("applications")
      .select("application_number, title")
      .eq("applicant_id", app.applicant_id).eq("category_id", app.category_id).eq("record_date", app.record_date)
      .neq("id", appId).neq("status", "draft");
    if (dupError) throw fromDbError(dupError);
    const title = app.title.trim().toLowerCase();
    duplicateNumbers = (same ?? []).filter((a) => (a.title ?? "").trim().toLowerCase() === title)
      .map((a) => a.application_number ?? "");
  }

  const feeRow = (fee.data as { amount: number; currency: string }[] | null)?.[0] ?? null;
  return {
    application: app,
    category: category.data,
    requirements: requirements.data ?? [],
    evidence: evidence.data ?? [],
    witnessCount: witnesses.count ?? 0,
    latestRulesVersionId: rules.data?.id ?? null,
    fee: feeRow,
    payment: payment.data,
    duplicateNumbers,
  };
}

async function transition(svc: Db, appId: string, to: "submitted" | "pre_check" | "under_review") {
  const { error } = await svc.rpc("transition_application", { p_app: appId, p_to: to, p_reason: "precheck submit" });
  if (error) throw fromDbError(error);
}

export function makeHandler(deps: BaseDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const user = await requireUser(deps, req);
    const { application_id, mode } = await readJson<{ application_id?: string; mode?: Mode }>(req);
    if (!isUuid(application_id) || (mode !== "dry_run" && mode !== "submit")) throw new HttpError(400, "BAD_REQUEST");

    const { data: own, error } = await userClient(deps, req).from("applications")
      .select("id, applicant_id, status").eq("id", application_id).maybeSingle();
    if (error) throw fromDbError(error);
    if (!own) throw new HttpError(404, "APPLICATION_NOT_FOUND");
    if (own.applicant_id !== user.id) throw new HttpError(403, "FORBIDDEN");

    const resumable = mode === "submit" && (own.status === "submitted" || own.status === "pre_check");
    if (own.status !== "draft" && !resumable) throw new HttpError(409, "NOT_DRAFT");

    const svc = serviceClient(deps);
    const result = evaluatePrecheck(await loadSnapshot(svc, application_id));
    if (mode === "dry_run") return json(result);
    if (!result.ready && !resumable) return json({ error: "INCOMPLETE", message: "Application is incomplete", result }, 422);

    const { error: saveError } = await svc.from("applications").update({ precheck_result: result }).eq("id", application_id);
    if (saveError) throw fromDbError(saveError);

    if (own.status === "draft") await transition(svc, application_id, "submitted");
    if (own.status === "draft" || own.status === "submitted") await transition(svc, application_id, "pre_check");
    await transition(svc, application_id, "under_review");

    await svc.rpc("log_action_as", {
      p_actor: user.id,
      p_action: "submit",
      p_entity: "applications",
      p_entity_id: application_id,
      p_data: { readiness: result.readiness },
      p_ip: clientIp(req),
      p_request_id: requestId(req),
    });
    const { data: final } = await svc.from("applications").select("application_number").eq("id", application_id).single();
    return json({ status: "under_review", application_number: final?.application_number, result });
  });
}
```

`supabase/functions/precheck/index.ts`:

```ts
import { baseDepsFromEnv } from "../_shared/env.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler(baseDepsFromEnv()));
```

Append to `supabase/config.toml`:

```toml
[functions.precheck]
verify_jwt = true
import_map = "./functions/deno.json"
```

- [ ] **Step 8: Run tests to verify they pass**

Run: `npm run fn:test && npm run fn:check`
Expected: all PASS (7 unit + 5 integration new).

- [ ] **Step 9: Commit**

```bash
git add supabase && git commit -m "feat(fn): precheck evaluation and submission flow"
```

---
### Task 5: Payments — `payment-create-checkout` and `stripe-webhook`

**Files:**
- Create: `supabase/functions/_shared/stripe.ts`, `supabase/functions/payment-create-checkout/{handler.ts,index.ts}`, `supabase/functions/stripe-webhook/{handler.ts,index.ts}`, `supabase/functions/tests/{stripe-unit.test.ts,payments.test.ts}`
- Modify: `supabase/functions/tests/fakes.ts`, `supabase/config.toml`

**Interfaces:**
- Consumes: Task 0 shared modules; SQL `application_fee(p_app)`, `mark_payment(p_session_id, p_status, p_payment_intent, p_receipt_url, p_failure_reason)`, `record_stripe_event(p_event_id, p_type)`, `log_action_as`; tables `payments`, `notifications`.
- Produces:
  - `StripeGateway { createCheckoutSession(p: CheckoutParams) → {id, url}; expireSession(id); parseWebhook(payload, signature) → StripeEventLite }`, `realStripe(secretKey, webhookSecret)`, `mapStripeEvent(ev): PaymentAction` (pure).
  - `POST /payment-create-checkout {application_id}` (applicant JWT) → `{url, session_id}`. An older `pending` payment is expired at Stripe and marked `failed` first. Errors: `APPLICATION_NOT_FOUND` 404, `FORBIDDEN` 403, `NOT_DRAFT` 409, `CATEGORY_REQUIRED` 422, `ALREADY_PAID` 409, `PAYMENT_IN_PROGRESS` 409.
  - `POST /stripe-webhook` (Stripe, no JWT, `stripe-signature` header) → `{received: true}`; `BAD_SIGNATURE` 400. On first transition to `paid` inserts a `payment_received` notification for the applicant.
  - tests: `fakeStripe()` with `.sessions`, `.expired`; `parseWebhook` accepts signature `"valid"` and returns `JSON.parse(payload)`.

- [ ] **Step 1: Fake gateway** — append to `supabase/functions/tests/fakes.ts`:

```ts
import type { CheckoutParams, StripeEventLite, StripeGateway } from "../_shared/stripe.ts";

export function fakeStripe(): StripeGateway & { sessions: CheckoutParams[]; expired: string[] } {
  const sessions: CheckoutParams[] = [];
  const expired: string[] = [];
  return {
    sessions,
    expired,
    createCheckoutSession(p) {
      sessions.push(p);
      const id = `cs_test_${crypto.randomUUID()}`;
      return Promise.resolve({ id, url: `https://checkout.stripe.test/${id}` });
    },
    expireSession(id) {
      expired.push(id);
      return Promise.resolve();
    },
    parseWebhook(payload, signature) {
      if (signature !== "valid") return Promise.reject(new Error("bad signature"));
      return Promise.resolve(JSON.parse(payload) as StripeEventLite);
    },
  };
}
```

- [ ] **Step 2: Write the failing unit test** — `supabase/functions/tests/stripe-unit.test.ts`:

```ts
import { assertEquals } from "@std/assert";
import { mapStripeEvent } from "../_shared/stripe.ts";

const session = (payment_status: string) => ({ id: "cs_1", payment_status, payment_intent: "pi_1" });

Deno.test("completed + paid marks paid by session", () => {
  assertEquals(mapStripeEvent({ id: "e", type: "checkout.session.completed", session: session("paid") }), {
    kind: "mark",
    lookup: "session",
    key: "cs_1",
    status: "paid",
    paymentIntent: "pi_1",
    receiptUrl: null,
  });
});

Deno.test("completed but unpaid (async method) is ignored", () => {
  assertEquals(mapStripeEvent({ id: "e", type: "checkout.session.completed", session: session("unpaid") }).kind, "ignore");
});

Deno.test("async success pays, async failure and expiry fail", () => {
  const status = (type: string) => {
    const a = mapStripeEvent({ id: "e", type, session: session("unpaid") });
    return a.kind === "mark" ? a.status : "ignore";
  };
  assertEquals(status("checkout.session.async_payment_succeeded"), "paid");
  assertEquals(status("checkout.session.async_payment_failed"), "failed");
  assertEquals(status("checkout.session.expired"), "failed");
});

Deno.test("charge.refunded refunds by payment intent", () => {
  const a = mapStripeEvent({
    id: "e",
    type: "charge.refunded",
    charge: { payment_intent: "pi_9", receipt_url: "https://r", refunded: true },
  });
  assertEquals(a.kind === "mark" && a.lookup, "intent");
  assertEquals(a.kind === "mark" && a.key, "pi_9");
  assertEquals(a.kind === "mark" && a.status, "refunded");
});

Deno.test("partial refund and non-terminal failures are ignored", () => {
  assertEquals(mapStripeEvent({ id: "e", type: "charge.refunded", charge: { payment_intent: "pi", receipt_url: null, refunded: false } }).kind, "ignore");
  assertEquals(mapStripeEvent({ id: "e", type: "payment_intent.payment_failed" }).kind, "ignore");
});
```

- [ ] **Step 3: Run to verify failure**

Run: `npm run fn:test`
Expected: FAIL — `Module not found ".../_shared/stripe.ts"`.

- [ ] **Step 4: Implement** — `supabase/functions/_shared/stripe.ts`:

```ts
import Stripe from "stripe";

export interface CheckoutParams {
  applicationId: string;
  amount: number;
  currency: string;
  customerEmail: string | null;
  description: string;
  successUrl: string;
  cancelUrl: string;
}

export interface StripeEventLite {
  id: string;
  type: string;
  session?: { id: string; payment_status: string; payment_intent: string | null };
  charge?: { payment_intent: string | null; receipt_url: string | null; refunded: boolean };
}

export interface StripeGateway {
  createCheckoutSession(p: CheckoutParams): Promise<{ id: string; url: string }>;
  expireSession(id: string): Promise<void>;
  parseWebhook(payload: string, signature: string): Promise<StripeEventLite>;
}

export type PaymentAction =
  | {
    kind: "mark";
    lookup: "session" | "intent";
    key: string;
    status: "paid" | "failed" | "refunded";
    paymentIntent: string | null;
    receiptUrl: string | null;
  }
  | { kind: "ignore" };

function idOf(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "id" in v && typeof (v as { id: unknown }).id === "string") {
    return (v as { id: string }).id;
  }
  return null;
}

function toLite(ev: Stripe.Event): StripeEventLite {
  const obj = ev.data.object as unknown as Record<string, unknown>;
  if (ev.type.startsWith("checkout.session.")) {
    return {
      id: ev.id,
      type: ev.type,
      session: {
        id: String(obj.id),
        payment_status: String(obj.payment_status),
        payment_intent: idOf(obj.payment_intent),
      },
    };
  }
  if (ev.type === "charge.refunded") {
    return {
      id: ev.id,
      type: ev.type,
      charge: {
        payment_intent: idOf(obj.payment_intent),
        receipt_url: typeof obj.receipt_url === "string" ? obj.receipt_url : null,
        refunded: obj.refunded === true,
      },
    };
  }
  return { id: ev.id, type: ev.type };
}

export function realStripe(secretKey: string, webhookSecret: string): StripeGateway {
  const stripe = new Stripe(secretKey, { httpClient: Stripe.createFetchHttpClient() });
  const cryptoProvider = Stripe.createSubtleCryptoProvider();
  return {
    async createCheckoutSession(p) {
      const s = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [{
          quantity: 1,
          price_data: { currency: p.currency.toLowerCase(), unit_amount: p.amount, product_data: { name: p.description } },
        }],
        customer_email: p.customerEmail ?? undefined,
        client_reference_id: p.applicationId,
        metadata: { application_id: p.applicationId },
        payment_intent_data: { metadata: { application_id: p.applicationId } },
        success_url: p.successUrl,
        cancel_url: p.cancelUrl,
      });
      if (!s.url) throw new Error("Stripe returned no checkout URL");
      return { id: s.id, url: s.url };
    },
    async expireSession(id) {
      await stripe.checkout.sessions.expire(id);
    },
    async parseWebhook(payload, signature) {
      const ev = await stripe.webhooks.constructEventAsync(payload, signature, webhookSecret, undefined, cryptoProvider);
      return toLite(ev);
    },
  };
}

// Only terminal failures map to `failed` (a retry inside the same Checkout can still succeed otherwise).
export function mapStripeEvent(ev: StripeEventLite): PaymentAction {
  const s = ev.session;
  switch (ev.type) {
    case "checkout.session.completed":
      return s && s.payment_status === "paid"
        ? { kind: "mark", lookup: "session", key: s.id, status: "paid", paymentIntent: s.payment_intent, receiptUrl: null }
        : { kind: "ignore" };
    case "checkout.session.async_payment_succeeded":
      return s
        ? { kind: "mark", lookup: "session", key: s.id, status: "paid", paymentIntent: s.payment_intent, receiptUrl: null }
        : { kind: "ignore" };
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired":
      return s
        ? { kind: "mark", lookup: "session", key: s.id, status: "failed", paymentIntent: s.payment_intent, receiptUrl: null }
        : { kind: "ignore" };
    case "charge.refunded": {
      const c = ev.charge;
      return c && c.refunded && c.payment_intent
        ? { kind: "mark", lookup: "intent", key: c.payment_intent, status: "refunded", paymentIntent: c.payment_intent, receiptUrl: c.receipt_url }
        : { kind: "ignore" };
    }
    default:
      return { kind: "ignore" };
  }
}
```

Run `npm run fn:test` — the 5 unit tests pass.

- [ ] **Step 5: Write the failing integration test** — `supabase/functions/tests/payments.test.ts`:

```ts
import { assert, assertEquals } from "@std/assert";
import { makeHandler as makeCheckout } from "../payment-create-checkout/handler.ts";
import { makeHandler as makeWebhook } from "../stripe-webhook/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, createDraftApplication, createTestUser, localDeps } from "./helpers.ts";
import { fakeStripe } from "./fakes.ts";

const urls = { successUrl: "gbr://payment/success", cancelUrl: "gbr://payment/cancel" };

async function setup() {
  const d = await localDeps();
  const u = await createTestUser(d);
  const appId = await createDraftApplication(d, u.jwt);
  const stripe = fakeStripe();
  return { d, u, appId, stripe, checkout: makeCheckout({ ...d, stripe, ...urls }), webhook: makeWebhook({ ...d, stripe }) };
}

function event(type: string, sessionId: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    type,
    session: { id: sessionId, payment_status: "paid", payment_intent: "pi_" + sessionId, ...extra },
  });
}

Deno.test("checkout creates a pending payment for the server-side fee", async () => {
  const s = await setup();
  const r = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(r.status, 200);
  assertEquals(s.stripe.sessions[0].amount, 15000);
  assertEquals(s.stripe.sessions[0].currency, "USD");
  const { data } = await serviceClient(s.d).from("payments").select("status, amount, stripe_session_id").eq("application_id", s.appId).single();
  assertEquals(data?.status, "pending");
  assertEquals(data?.stripe_session_id, r.body.session_id);
});

Deno.test("second checkout expires the abandoned session first", async () => {
  const s = await setup();
  const first = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  const second = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(second.status, 200);
  assertEquals(s.stripe.expired, [first.body.session_id]);
  const { data } = await serviceClient(s.d).from("payments").select("status").eq("application_id", s.appId).order("created_at");
  assertEquals(data?.map((p) => p.status), ["failed", "pending"]);
});

Deno.test("other user gets 404", async () => {
  const s = await setup();
  const other = await createTestUser(s.d);
  const r = await call(s.checkout, "payment-create-checkout", { jwt: other.jwt, body: { application_id: s.appId } });
  assertEquals(r.status, 404);
});

Deno.test("webhook marks paid once, notifies once, records the event; refund follows", async () => {
  const s = await setup();
  const svc = serviceClient(s.d);
  const co = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  const sessionId = String(co.body.session_id);
  const paid = event("checkout.session.completed", sessionId);

  for (let i = 0; i < 2; i++) {
    const r = await call(s.webhook, "stripe-webhook", { body: paid, headers: { "stripe-signature": "valid" } });
    assertEquals(r.status, 200);
  }
  const { data: pay } = await svc.from("payments").select("status, stripe_payment_intent").eq("stripe_session_id", sessionId).single();
  assertEquals(pay?.status, "paid");
  const { count } = await svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", s.u.id).eq("type", "payment_received");
  assertEquals(count, 1);
  const { data: ev } = await svc.from("stripe_events").select("id").eq("id", JSON.parse(paid).id).maybeSingle();
  assert(ev);

  const already = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(already.status, 409);
  assertEquals(already.body.error, "ALREADY_PAID");

  const refund = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    type: "charge.refunded",
    charge: { payment_intent: pay?.stripe_payment_intent, receipt_url: "https://receipt", refunded: true },
  });
  await call(s.webhook, "stripe-webhook", { body: refund, headers: { "stripe-signature": "valid" } });
  const { data: after } = await svc.from("payments").select("status").eq("stripe_session_id", sessionId).single();
  assertEquals(after?.status, "refunded");
});

Deno.test("late failure on a paid session is acknowledged but rejected", async () => {
  const s = await setup();
  const svc = serviceClient(s.d);
  const co = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  const sessionId = String(co.body.session_id);
  await call(s.webhook, "stripe-webhook", { body: event("checkout.session.completed", sessionId), headers: { "stripe-signature": "valid" } });
  const r = await call(s.webhook, "stripe-webhook", { body: event("checkout.session.expired", sessionId), headers: { "stripe-signature": "valid" } });
  assertEquals(r.status, 200);
  const { data } = await svc.from("payments").select("status").eq("stripe_session_id", sessionId).single();
  assertEquals(data?.status, "paid");
  const { count } = await svc.from("audit_log").select("id", { count: "exact", head: true })
    .eq("action", "stripe_event_rejected").eq("entity_id", sessionId);
  assertEquals(count, 1);
});

Deno.test("bad signature is 400", async () => {
  const s = await setup();
  const r = await call(s.webhook, "stripe-webhook", { body: "{}", headers: { "stripe-signature": "forged" } });
  assertEquals(r.status, 400);
  assertEquals(r.body.error, "BAD_SIGNATURE");
});
```

- [ ] **Step 6: Run to verify failure**

Run: `npm run fn:test`
Expected: FAIL — `Module not found ".../payment-create-checkout/handler.ts"`.

- [ ] **Step 7: Implement `payment-create-checkout`** — `supabase/functions/payment-create-checkout/handler.ts`:

```ts
import { serviceClient, userClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, isUuid, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { requireUser } from "../_shared/auth.ts";
import type { StripeGateway } from "../_shared/stripe.ts";

export interface CheckoutDeps extends BaseDeps {
  stripe: StripeGateway;
  successUrl: string;
  cancelUrl: string;
}

export function makeHandler(deps: CheckoutDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const user = await requireUser(deps, req);
    const { application_id } = await readJson<{ application_id?: string }>(req);
    if (!isUuid(application_id)) throw new HttpError(400, "BAD_REQUEST");

    const db = userClient(deps, req);
    const { data: app, error } = await db.from("applications")
      .select("id, applicant_id, status, title, category_id").eq("id", application_id).maybeSingle();
    if (error) throw fromDbError(error);
    if (!app) throw new HttpError(404, "APPLICATION_NOT_FOUND");
    if (app.applicant_id !== user.id) throw new HttpError(403, "FORBIDDEN");
    if (app.status !== "draft") throw new HttpError(409, "NOT_DRAFT");
    if (!app.category_id) throw new HttpError(422, "CATEGORY_REQUIRED");

    const { data: feeRows, error: feeError } = await db.rpc("application_fee", { p_app: application_id });
    if (feeError) throw fromDbError(feeError);
    const fee = (feeRows as { amount: number; currency: string }[])[0];
    if (!fee) throw new HttpError(422, "CATEGORY_REQUIRED");

    const svc = serviceClient(deps);
    const { data: active, error: activeError } = await svc.from("payments")
      .select("status, stripe_session_id").eq("application_id", application_id).in("status", ["pending", "paid"]).maybeSingle();
    if (activeError) throw fromDbError(activeError);
    if (active?.status === "paid") throw new HttpError(409, "ALREADY_PAID");
    if (active?.status === "pending" && active.stripe_session_id) {
      await deps.stripe.expireSession(active.stripe_session_id);
      const { error: markError } = await svc.rpc("mark_payment", {
        p_session_id: active.stripe_session_id,
        p_status: "failed",
        p_failure_reason: "superseded by a new checkout",
      });
      if (markError) throw fromDbError(markError);
    }

    const session = await deps.stripe.createCheckoutSession({
      applicationId: application_id,
      amount: fee.amount,
      currency: fee.currency,
      customerEmail: user.email,
      description: `GBR record application: ${app.title ?? application_id}`,
      successUrl: deps.successUrl,
      cancelUrl: deps.cancelUrl,
    });

    const { error: insertError } = await svc.from("payments").insert({
      application_id,
      amount: fee.amount,
      currency: fee.currency,
      stripe_session_id: session.id,
    });
    if (insertError) {
      await deps.stripe.expireSession(session.id);
      if (insertError.code === "23505") throw new HttpError(409, "PAYMENT_IN_PROGRESS");
      throw fromDbError(insertError);
    }

    await svc.rpc("log_action_as", {
      p_actor: user.id,
      p_action: "checkout_created",
      p_entity: "payments",
      p_entity_id: session.id,
      p_data: { amount: fee.amount, currency: fee.currency },
      p_ip: clientIp(req),
      p_request_id: requestId(req),
    });
    return json({ url: session.url, session_id: session.id });
  });
}
```

`supabase/functions/payment-create-checkout/index.ts`:

```ts
import { baseDepsFromEnv, requireEnv } from "../_shared/env.ts";
import { realStripe } from "../_shared/stripe.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  stripe: realStripe(requireEnv("STRIPE_SECRET_KEY"), requireEnv("STRIPE_WEBHOOK_SECRET")),
  successUrl: requireEnv("CHECKOUT_SUCCESS_URL"),
  cancelUrl: requireEnv("CHECKOUT_CANCEL_URL"),
}));
```

- [ ] **Step 8: Implement `stripe-webhook`** — `supabase/functions/stripe-webhook/handler.ts`:

```ts
import { type Db, serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { fromDbError, handle, HttpError, json, requireMethod } from "../_shared/http.ts";
import { mapStripeEvent, type StripeEventLite, type StripeGateway } from "../_shared/stripe.ts";

export interface WebhookDeps extends BaseDeps {
  stripe: StripeGateway;
}

const ACKNOWLEDGED_DB_ERRORS = ["INVALID_PAYMENT_TRANSITION", "PAYMENT_NOT_FOUND"];

async function sessionForIntent(svc: Db, intent: string): Promise<string | null> {
  const { data, error } = await svc.from("payments").select("stripe_session_id").eq("stripe_payment_intent", intent).maybeSingle();
  if (error) throw fromDbError(error);
  return data?.stripe_session_id ?? null;
}

async function notifyPaid(svc: Db, payment: { application_id: string; amount: number; currency: string }) {
  const { data: app, error } = await svc.from("applications").select("applicant_id").eq("id", payment.application_id).single();
  if (error) throw fromDbError(error);
  const { error: insertError } = await svc.from("notifications").insert({
    user_id: app.applicant_id,
    type: "payment_received",
    payload: { application_id: payment.application_id, amount: payment.amount, currency: payment.currency },
  });
  if (insertError) throw fromDbError(insertError);
}

export function makeHandler(deps: WebhookDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const signature = req.headers.get("stripe-signature");
    if (!signature) throw new HttpError(400, "BAD_SIGNATURE");
    const payload = await req.text();
    let ev: StripeEventLite;
    try {
      ev = await deps.stripe.parseWebhook(payload, signature);
    } catch {
      throw new HttpError(400, "BAD_SIGNATURE");
    }

    const svc = serviceClient(deps);
    const action = mapStripeEvent(ev);
    if (action.kind === "mark") {
      const sessionId = action.lookup === "session" ? action.key : await sessionForIntent(svc, action.key);
      if (sessionId) {
        const { data: before } = await svc.from("payments")
          .select("status, application_id, amount, currency").eq("stripe_session_id", sessionId).maybeSingle();
        // mark first; only record the event once the payment row reflects it
        const { data: after, error } = await svc.rpc("mark_payment", {
          p_session_id: sessionId,
          p_status: action.status,
          p_payment_intent: action.paymentIntent,
          p_receipt_url: action.receiptUrl,
        });
        if (error) {
          if (!ACKNOWLEDGED_DB_ERRORS.includes(error.message)) throw fromDbError(error);
          await svc.rpc("log_action_as", {
            p_action: "stripe_event_rejected",
            p_entity: "payments",
            p_entity_id: sessionId,
            p_reason: error.message,
            p_data: { event_id: ev.id, type: ev.type },
          });
        } else if (before && before.status !== "paid" && (after as { status: string }).status === "paid") {
          await notifyPaid(svc, before);
        }
      }
    }

    const { error: recordError } = await svc.rpc("record_stripe_event", { p_event_id: ev.id, p_type: ev.type });
    if (recordError) throw fromDbError(recordError);
    return json({ received: true });
  });
}
```

`supabase/functions/stripe-webhook/index.ts`:

```ts
import { baseDepsFromEnv, requireEnv } from "../_shared/env.ts";
import { realStripe } from "../_shared/stripe.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  stripe: realStripe(requireEnv("STRIPE_SECRET_KEY"), requireEnv("STRIPE_WEBHOOK_SECRET")),
}));
```

Append to `supabase/config.toml`:

```toml
[functions.payment-create-checkout]
verify_jwt = true
import_map = "./functions/deno.json"

[functions.stripe-webhook]
verify_jwt = false
import_map = "./functions/deno.json"
```

- [ ] **Step 9: Run tests to verify they pass**

Run: `npm run fn:test && npm run fn:check`
Expected: all PASS (5 unit + 6 integration new).

- [ ] **Step 10: Commit**

```bash
git add supabase && git commit -m "feat(fn): Stripe checkout and idempotent webhook"
```

---
### Task 6: Certificate module — canonical payload, Ed25519 signature, PDF with QR

**Files:**
- Create: `supabase/functions/_shared/certificate.ts`, `supabase/functions/_shared/fonts/{NotoSans-Regular.ttf,NotoSans-Bold.ttf,OFL.txt}`, `scripts/gen-cert-keys.ts`, `supabase/functions/tests/certificate.test.ts`

**Interfaces:**
- Produces:
  - `CertificateData { certificateNumber; recordId; holderName; title; result; recordDate; location; category; issuedAt; verifyUrl }` (all `string`)
  - `canonicalPayload(d): string` — JSON with fixed key order `certificate_number, record_id, holder_name, title, result, record_date, location, category, issued_at` (the signed bytes; `verifyUrl` is not signed).
  - `signPayload(payload, pkcs8Base64): Promise<string>` (base64 Ed25519 signature), `verifyPayload(payload, signatureBase64, spkiBase64): Promise<boolean>`, `generateKeyPair(): Promise<{ privateKey: string; publicKey: string }>` (base64 PKCS8 / SPKI).
  - `buildCertificatePdf(d, fonts: { regular: Uint8Array; bold: Uint8Array }, signature: string): Promise<Uint8Array>` — one A4 landscape page; PDF keywords contain `gbr-signature:<signature>`.
  - `loadFonts(): Promise<{ regular; bold }>` reads the bundled TTFs.

- [ ] **Step 1: Bundle the fonts (Cyrillic needs an embedded font; pdf-lib's standard fonts are Latin-1 only)**

Download the static Noto Sans 400 and 700 TTFs from Google Fonts (SIL Open Font License). Google serves TTF to old user agents:

```bash
mkdir -p supabase/functions/_shared/fonts
curl -s -A "Mozilla/4.0" "https://fonts.googleapis.com/css2?family=Noto+Sans:wght@400;700" -o /tmp/notosans.css
grep -o "https://fonts.gstatic.com/[^)]*\.ttf" /tmp/notosans.css
```

Expected: two URLs (400 first, then 700). Download them:

```bash
URLS=($(grep -o "https://fonts.gstatic.com/[^)]*\.ttf" /tmp/notosans.css))
curl -s "${URLS[0]}" -o supabase/functions/_shared/fonts/NotoSans-Regular.ttf
curl -s "${URLS[1]}" -o supabase/functions/_shared/fonts/NotoSans-Bold.ttf
curl -s https://raw.githubusercontent.com/google/fonts/main/ofl/notosans/OFL.txt -o supabase/functions/_shared/fonts/OFL.txt
file supabase/functions/_shared/fonts/*.ttf
```

Expected: both reported as `TrueType Font data`. If the CSS contains a single variable-font URL instead of two, stop and report NEEDS_CONTEXT (pdf-lib cannot embed variable fonts reliably).

- [ ] **Step 2: Write the failing test** — `supabase/functions/tests/certificate.test.ts`:

```ts
import { assert, assertEquals } from "@std/assert";
import { PDFDocument } from "pdf-lib";
import {
  buildCertificatePdf,
  canonicalPayload,
  type CertificateData,
  generateKeyPair,
  loadFonts,
  signPayload,
  verifyPayload,
} from "../_shared/certificate.ts";

const data: CertificateData = {
  certificateNumber: "GBR-C-2026-0000001",
  recordId: "GBR-WR-2026-KZ-000001",
  holderName: "Айгерим Нурланова",
  title: "Больше всего отжиманий за один час",
  result: "2806 push-ups",
  recordDate: "2026-09-01",
  location: "Barys Arena, Astana, KZ",
  category: "Sport & Fitness",
  issuedAt: "2026-10-04",
  verifyUrl: "https://gbr.example/r/GBR-WR-2026-KZ-000001",
};

Deno.test("canonical payload has a fixed key order and excludes the URL", () => {
  const p = canonicalPayload(data);
  assertEquals(Object.keys(JSON.parse(p)), [
    "certificate_number",
    "record_id",
    "holder_name",
    "title",
    "result",
    "record_date",
    "location",
    "category",
    "issued_at",
  ]);
  assert(!p.includes("https://"));
});

Deno.test("signature verifies and detects tampering", async () => {
  const keys = await generateKeyPair();
  const payload = canonicalPayload(data);
  const sig = await signPayload(payload, keys.privateKey);
  assert(await verifyPayload(payload, sig, keys.publicKey));
  assert(!(await verifyPayload(canonicalPayload({ ...data, result: "2807 push-ups" }), sig, keys.publicKey)));
});

Deno.test("PDF renders Cyrillic text and carries the signature", async () => {
  const bytes = await buildCertificatePdf(data, await loadFonts(), "c2lnbmF0dXJl");
  assertEquals(new TextDecoder().decode(bytes.slice(0, 4)), "%PDF");
  const doc = await PDFDocument.load(bytes);
  assertEquals(doc.getPageCount(), 1);
  const { width, height } = doc.getPage(0).getSize();
  assert(width > height, "landscape");
  assert((doc.getKeywords() ?? "").includes("gbr-signature:c2lnbmF0dXJl"));
});

Deno.test("very long titles still fit", async () => {
  const bytes = await buildCertificatePdf({ ...data, title: "Очень длинное название рекорда ".repeat(8) }, await loadFonts(), "x");
  assert(bytes.length > 1000);
});
```

- [ ] **Step 3: Run to verify failure**

Run: `npm run fn:test`
Expected: FAIL — `Module not found ".../_shared/certificate.ts"`.

- [ ] **Step 4: Implement** — `supabase/functions/_shared/certificate.ts`:

```ts
import { PDFDocument, type PDFFont, type PDFPage, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import QRCode from "qrcode";
import { decodeBase64, encodeBase64 } from "@std/encoding";

export interface CertificateData {
  certificateNumber: string;
  recordId: string;
  holderName: string;
  title: string;
  result: string;
  recordDate: string;
  location: string;
  category: string;
  issuedAt: string;
  verifyUrl: string;
}

const NAVY = rgb(11 / 255, 31 / 255, 58 / 255);
const RED = rgb(200 / 255, 16 / 255, 46 / 255);
const GREY = rgb(122 / 255, 136 / 255, 153 / 255);

export function canonicalPayload(d: CertificateData): string {
  return JSON.stringify({
    certificate_number: d.certificateNumber,
    record_id: d.recordId,
    holder_name: d.holderName,
    title: d.title,
    result: d.result,
    record_date: d.recordDate,
    location: d.location,
    category: d.category,
    issued_at: d.issuedAt,
  });
}

export async function signPayload(payload: string, pkcs8Base64: string): Promise<string> {
  const key = await crypto.subtle.importKey("pkcs8", decodeBase64(pkcs8Base64), { name: "Ed25519" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(payload));
  return encodeBase64(new Uint8Array(sig));
}

export async function verifyPayload(payload: string, signatureBase64: string, spkiBase64: string): Promise<boolean> {
  const key = await crypto.subtle.importKey("spki", decodeBase64(spkiBase64), { name: "Ed25519" }, false, ["verify"]);
  return await crypto.subtle.verify("Ed25519", key, decodeBase64(signatureBase64), new TextEncoder().encode(payload));
}

export async function generateKeyPair(): Promise<{ privateKey: string; publicKey: string }> {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const priv = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const pub = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  return { privateKey: encodeBase64(priv), publicKey: encodeBase64(pub) };
}

export async function loadFonts(): Promise<{ regular: Uint8Array; bold: Uint8Array }> {
  const [regular, bold] = await Promise.all([
    Deno.readFile(new URL("./fonts/NotoSans-Regular.ttf", import.meta.url)),
    Deno.readFile(new URL("./fonts/NotoSans-Bold.ttf", import.meta.url)),
  ]);
  return { regular, bold };
}

function centered(page: PDFPage, text: string, y: number, font: PDFFont, size: number, color = NAVY, maxWidth = 720) {
  let s = size;
  while (s > 10 && font.widthOfTextAtSize(text, s) > maxWidth) s -= 1;
  const w = font.widthOfTextAtSize(text, s);
  page.drawText(text, { x: (page.getWidth() - w) / 2, y, size: s, font, color });
}

export async function buildCertificatePdf(
  d: CertificateData,
  fonts: { regular: Uint8Array; bold: Uint8Array },
  signature: string,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(fonts.regular, { subset: true });
  const bold = await doc.embedFont(fonts.bold, { subset: true });
  const page = doc.addPage([842, 595]);

  page.drawRectangle({ x: 18, y: 18, width: 806, height: 559, borderColor: NAVY, borderWidth: 4 });
  page.drawRectangle({ x: 28, y: 28, width: 786, height: 539, borderColor: RED, borderWidth: 0.8 });

  centered(page, "GBR", 505, bold, 44);
  centered(page, "THE WORLD BOOK OF RECORDS FOR ASIA AND AFRICA", 485, regular, 10, GREY);
  centered(page, "CERTIFICATE OF WORLD RECORD", 440, bold, 22, RED);
  centered(page, d.holderName, 392, bold, 28);
  centered(page, "has officially set the record", 368, regular, 12, GREY);
  centered(page, d.title, 330, bold, 20);
  centered(page, `Result: ${d.result}`, 296, regular, 13);
  centered(page, `${d.recordDate} · ${d.location}`, 276, regular, 11, GREY);
  centered(page, `Category: ${d.category}`, 258, regular, 11, GREY);

  const left = 60;
  page.drawText(`Record ID: ${d.recordId}`, { x: left, y: 120, size: 11, font: bold, color: NAVY });
  page.drawText(`Certificate No: ${d.certificateNumber}`, { x: left, y: 102, size: 11, font: regular, color: NAVY });
  page.drawText(`Issued: ${d.issuedAt}`, { x: left, y: 84, size: 11, font: regular, color: NAVY });
  page.drawText(`Digital signature (Ed25519): ${signature.slice(0, 32)}…`, { x: left, y: 52, size: 7, font: regular, color: GREY });

  const dataUrl: string = await QRCode.toDataURL(d.verifyUrl, { margin: 1, width: 300, errorCorrectionLevel: "M" });
  const qr = await doc.embedPng(decodeBase64(dataUrl.split(",")[1]));
  page.drawImage(qr, { x: 842 - 60 - 110, y: 70, width: 110, height: 110 });
  page.drawText("Scan to verify", { x: 842 - 60 - 110, y: 58, size: 8, font: regular, color: GREY });

  doc.setTitle(`GBR Certificate ${d.certificateNumber}`);
  doc.setSubject(canonicalPayload(d));
  doc.setKeywords([`gbr-signature:${signature}`, d.recordId]);
  doc.setProducer("GBR Digital Record Platform");
  return await doc.save();
}
```

- [ ] **Step 5: Key generation script** — `scripts/gen-cert-keys.ts`:

```ts
// Prints a new Ed25519 key pair for certificate signing.
// Put CERT_SIGNING_KEY in supabase/functions/.env (and `supabase secrets set` in prod);
// publish CERT_PUBLIC_KEY so anyone can verify certificates.
import { generateKeyPair } from "../supabase/functions/_shared/certificate.ts";

const { privateKey, publicKey } = await generateKeyPair();
console.log(`CERT_SIGNING_KEY=${privateKey}`);
console.log(`CERT_PUBLIC_KEY=${publicKey}`);
```

Add to `package.json` scripts: `"cert:keys": "deno run --config supabase/functions/deno.json scripts/gen-cert-keys.ts"`.

- [ ] **Step 6: Run tests to verify they pass**

Run: `npm run fn:test && npm run fn:check && npm run cert:keys`
Expected: tests PASS (4 new); `cert:keys` prints two base64 lines.

- [ ] **Step 7: Commit**

```bash
git add supabase/functions/_shared scripts package.json supabase/functions/tests && git commit -m "feat(fn): signed PDF certificate module with QR and Cyrillic fonts"
```

---
### Task 7: `decide` and `certificate-url` — approval, Record ID, signed PDF, public download

**Files:**
- Create: `supabase/functions/decide/{handler.ts,index.ts}`, `supabase/functions/certificate-url/{handler.ts,index.ts}`, `supabase/functions/tests/{decide.test.ts,certificate-url.test.ts}`
- Modify: `supabase/functions/tests/helpers.ts` (add `underReviewApplication`, `superAdmin`, `certifiedRecord`), `supabase/config.toml`

**Interfaces:**
- Consumes: Task 0 shared modules; `enforceRateLimit` (Task 1); `completeApplication` (Task 4); `CertificateData`, `canonicalPayload`, `signPayload`, `verifyPayload`, `generateKeyPair`, `buildCertificatePdf`, `loadFonts` (Task 6); SQL `has_role(r)`, `transition_application(p_app, p_to, p_reason)`, `create_record(p_app) → records`, `issue_certificate(p_record_pk) → certificates`, `log_action_as(...)`; tables `records`, `certificates`, `record_categories`; storage bucket `certificates` (private, PDF only, 10 MiB).
- Produces:
  - `POST /decide {application_id, decision: "approve" | "reject", reason?}` (super_admin JWT with aal2).
    - `reject` → `200 {status: "rejected"}`; `reason` is required (`REASON_REQUIRED` 400). Rejecting an already rejected case returns 200 without a new transition.
    - `approve` → `200 {status: "certified", record_id, certificate_number}`. Steps: `transition_application(app, 'approved')` with the **caller's JWT** (only when the case is `under_review`/`committee_review`), then with the service role `create_record` → `issue_certificate` → PDF upload → `certificates.pdf_path` + `signature` → `transition_application(app, 'certified')`. A case left `approved` (or `certified` without a PDF) by an earlier failed call is completed; repeating the call on a finished case returns the same identifiers.
    - Errors: `BAD_REQUEST` 400, `REASON_REQUIRED` 400, `REASON_TOO_LONG` 400, `UNAUTHENTICATED` 401, `FORBIDDEN` 403 (not super_admin, or no MFA), `APPLICATION_NOT_FOUND` 404, `TRANSITION_NOT_ALLOWED` 409, `HOLDER_NAME_REQUIRED` 422.
  - `certificatePath(recordId, certificateNumber): string` = `${recordId}/${certificateNumber}.pdf` (inside bucket `certificates`).
  - `GET /certificate-url?record_id=…` (public) → `200 {url, certificate_number, expires_in: 300}` — a signed download URL. Only published, non-cancelled records with an unrevoked certificate that has a PDF. Errors: `BAD_REQUEST` 400, `RECORD_NOT_FOUND` 404 (unknown or unpublished), `RECORD_CANCELLED` 410, `CERTIFICATE_NOT_FOUND` 404, `RATE_LIMITED` 429 (30 per IP per hour).
  - test helpers: `underReviewApplication(d, applicant) → appId`, `superAdmin(d) → { id, jwt }` (aal2), `certifiedRecord(d, opts?: { fullName?: string }) → { appId, recordId, certificateNumber, applicant, keys }`.

- [ ] **Step 1: Test helpers** — append to `supabase/functions/tests/helpers.ts`:

```ts
import { makeHandler as makeDecide } from "../decide/handler.ts";
import { generateKeyPair } from "../_shared/certificate.ts";

// A complete case moved to `under_review` the way precheck does it (service role = system actor).
export async function underReviewApplication(
  d: BaseDeps,
  applicant: { id: string; jwt: string },
): Promise<string> {
  const appId = await completeApplication(d, applicant);
  const svc = serviceClient(d);
  for (const to of ["submitted", "pre_check", "under_review"] as const) {
    const { error } = await svc.rpc("transition_application", { p_app: appId, p_to: to, p_reason: "test" });
    if (error) throw error;
  }
  return appId;
}

export async function superAdmin(d: BaseDeps): Promise<{ id: string; jwt: string }> {
  const u = await createTestUser(d, { fullName: "Super Admin" });
  await makeStaff(d, u.id, "super_admin");
  return { id: u.id, jwt: await signInAal2(d, u.email, u.password) };
}

// Runs the real `decide` handler end to end and returns the published record.
export async function certifiedRecord(d: BaseDeps, opts: { fullName?: string } = {}) {
  const applicant = await createTestUser(d, { fullName: opts.fullName ?? "Test Holder" });
  const appId = await underReviewApplication(d, applicant);
  const admin = await superAdmin(d);
  const keys = await generateKeyPair();
  const res = await call(makeDecide({ ...d, signingKey: keys.privateKey, linkBase: "https://gbr.example" }), "decide", {
    jwt: admin.jwt,
    body: { application_id: appId, decision: "approve", reason: "meets all criteria" },
  });
  if (res.status !== 200) throw new Error(`decide failed: ${JSON.stringify(res.body)}`);
  return {
    appId,
    recordId: String(res.body.record_id),
    certificateNumber: String(res.body.certificate_number),
    applicant,
    keys,
  };
}
```

- [ ] **Step 2: Write the failing `decide` test** — `supabase/functions/tests/decide.test.ts`:

```ts
import { assert, assertEquals, assertMatch } from "@std/assert";
import { PDFDocument } from "pdf-lib";
import { makeHandler } from "../decide/handler.ts";
import { generateKeyPair, verifyPayload } from "../_shared/certificate.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, createTestUser, localDeps, makeStaff, signInAal2, superAdmin, underReviewApplication } from "./helpers.ts";

async function setup() {
  const d = await localDeps();
  const applicant = await createTestUser(d, { fullName: "Айгерим Нурланова", locale: "ru" });
  const appId = await underReviewApplication(d, applicant);
  const admin = await superAdmin(d);
  const keys = await generateKeyPair();
  const deps = { ...d, signingKey: keys.privateKey, linkBase: "https://gbr.example" };
  return { d, applicant, appId, admin, keys, deps };
}

Deno.test("approve certifies: record, certificate, signed PDF in storage", async () => {
  const s = await setup();
  const r = await call(makeHandler(s.deps), "decide", {
    jwt: s.admin.jwt,
    body: { application_id: s.appId, decision: "approve", reason: "verified" },
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "certified");
  assertMatch(String(r.body.record_id), /^GBR-WR-\d{4}-KZ-\d{6,}$/);
  assertMatch(String(r.body.certificate_number), /^GBR-C-\d{4}-\d{7,}$/);

  const svc = serviceClient(s.d);
  const { data: app } = await svc.from("applications").select("status").eq("id", s.appId).single();
  assertEquals(app?.status, "certified");
  const { data: rec } = await svc.from("records").select("id, holder_name").eq("record_id", String(r.body.record_id)).single();
  assertEquals(rec?.holder_name, "Айгерим Нурланова");
  const { data: cert } = await svc.from("certificates").select("pdf_path, signature").eq("record_pk", rec!.id).single();
  assertEquals(cert?.pdf_path, `${r.body.record_id}/${r.body.certificate_number}.pdf`);

  const file = await svc.storage.from("certificates").download(cert!.pdf_path!);
  assert(!file.error, "PDF stored");
  const doc = await PDFDocument.load(new Uint8Array(await file.data!.arrayBuffer()));
  assert((doc.getKeywords() ?? "").includes(`gbr-signature:${cert!.signature}`));
  assert(await verifyPayload(doc.getSubject()!, cert!.signature!, s.keys.publicKey), "signature verifies");

  const { data: audit } = await svc.from("audit_log").select("actor_id").eq("action", "decide").eq("entity_id", s.appId).single();
  assertEquals(audit?.actor_id, s.admin.id);
});

Deno.test("repeating approve returns the same identifiers", async () => {
  const s = await setup();
  const handler = makeHandler(s.deps);
  const body = { application_id: s.appId, decision: "approve" };
  const first = await call(handler, "decide", { jwt: s.admin.jwt, body });
  const second = await call(handler, "decide", { jwt: s.admin.jwt, body });
  assertEquals(second.status, 200);
  assertEquals(second.body.record_id, first.body.record_id);
  assertEquals(second.body.certificate_number, first.body.certificate_number);
});

Deno.test("a failure after approval is completed by the next call", async () => {
  const s = await setup();
  const broken = makeHandler({ ...s.deps, loadFonts: () => Promise.reject(new Error("fonts missing")) });
  const failed = await call(broken, "decide", { jwt: s.admin.jwt, body: { application_id: s.appId, decision: "approve" } });
  assertEquals(failed.status, 500);
  const svc = serviceClient(s.d);
  const { data: mid } = await svc.from("applications").select("status").eq("id", s.appId).single();
  assertEquals(mid?.status, "approved");

  const ok = await call(makeHandler(s.deps), "decide", { jwt: s.admin.jwt, body: { application_id: s.appId, decision: "approve" } });
  assertEquals(ok.status, 200);
  assertEquals(ok.body.status, "certified");
  const { data: rec } = await svc.from("records").select("id").eq("application_id", s.appId).single();
  const { count } = await svc.from("certificates").select("id", { count: "exact", head: true }).eq("record_pk", rec!.id);
  assertEquals(count, 1);
});

Deno.test("reject requires a reason and creates no record", async () => {
  const s = await setup();
  const handler = makeHandler(s.deps);
  const noReason = await call(handler, "decide", { jwt: s.admin.jwt, body: { application_id: s.appId, decision: "reject" } });
  assertEquals(noReason.status, 400);
  assertEquals(noReason.body.error, "REASON_REQUIRED");

  const r = await call(handler, "decide", {
    jwt: s.admin.jwt,
    body: { application_id: s.appId, decision: "reject", reason: "video is cut" },
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "rejected");
  const svc = serviceClient(s.d);
  const { count } = await svc.from("records").select("id", { count: "exact", head: true }).eq("application_id", s.appId);
  assertEquals(count, 0);

  const approveAfter = await call(handler, "decide", { jwt: s.admin.jwt, body: { application_id: s.appId, decision: "approve" } });
  assertEquals(approveAfter.status, 409);
  assertEquals(approveAfter.body.error, "TRANSITION_NOT_ALLOWED");
});

Deno.test("expert, applicant and super_admin without MFA are forbidden", async () => {
  const s = await setup();
  const handler = makeHandler(s.deps);
  const body = { application_id: s.appId, decision: "approve" };

  const expert = await createTestUser(s.d);
  await makeStaff(s.d, expert.id, "expert");
  const expertJwt = await signInAal2(s.d, expert.email, expert.password);
  assertEquals((await call(handler, "decide", { jwt: expertJwt, body })).status, 403);

  assertEquals((await call(handler, "decide", { jwt: s.applicant.jwt, body })).status, 403);

  const aal1Admin = await createTestUser(s.d);
  await makeStaff(s.d, aal1Admin.id, "super_admin");
  assertEquals((await call(handler, "decide", { jwt: aal1Admin.jwt, body })).status, 403);

  const { data } = await serviceClient(s.d).from("applications").select("status").eq("id", s.appId).single();
  assertEquals(data?.status, "under_review");
});

Deno.test("unknown application is 404, bad decision is 400", async () => {
  const s = await setup();
  const handler = makeHandler(s.deps);
  const missing = await call(handler, "decide", {
    jwt: s.admin.jwt,
    body: { application_id: crypto.randomUUID(), decision: "approve" },
  });
  assertEquals(missing.status, 404);
  const bad = await call(handler, "decide", { jwt: s.admin.jwt, body: { application_id: s.appId, decision: "maybe" } });
  assertEquals(bad.status, 400);
});
```

- [ ] **Step 3: Run to verify failure**

Run: `npm run fn:test`
Expected: FAIL — `Module not found ".../decide/handler.ts"` (helpers.ts imports it too, so every integration file fails to load until Step 4).

- [ ] **Step 4: Implement `decide`** — `supabase/functions/decide/handler.ts`:

```ts
import { type Db, serviceClient, userClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, isUuid, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { requireUser } from "../_shared/auth.ts";
import {
  buildCertificatePdf,
  canonicalPayload,
  type CertificateData,
  loadFonts,
  signPayload,
} from "../_shared/certificate.ts";
import type { Database } from "../_shared/database.types.ts";

type RecordRow = Database["public"]["Tables"]["records"]["Row"];
type CertificateRow = Database["public"]["Tables"]["certificates"]["Row"];

export interface DecideDeps extends BaseDeps {
  signingKey: string; // base64 PKCS8 Ed25519 (CERT_SIGNING_KEY)
  linkBase: string; // QR target: {linkBase}/r/{record_id}
  loadFonts?: () => Promise<{ regular: Uint8Array; bold: Uint8Array }>;
}

interface Body {
  application_id?: string;
  decision?: "approve" | "reject";
  reason?: string;
}

// Statuses from which the super admin may approve or reject (status_transitions, actor super_admin)
const DECIDABLE = ["under_review", "committee_review"];

export function certificatePath(recordId: string, certificateNumber: string): string {
  return `${recordId}/${certificateNumber}.pdf`;
}

async function ensureCertificatePdf(deps: DecideDeps, svc: Db, record: RecordRow, cert: CertificateRow): Promise<void> {
  if (cert.pdf_path) return;

  const titles = record.public_title as Record<string, string>;
  const [locale, title] = Object.entries(titles)[0] ?? ["en", ""];
  let category = "";
  if (record.category_id) {
    const { data, error } = await svc.from("record_categories").select("name").eq("id", record.category_id).single();
    if (error) throw fromDbError(error);
    const names = data.name as Record<string, string>;
    category = names[locale] ?? names.en ?? "";
  }

  const data: CertificateData = {
    certificateNumber: cert.certificate_number,
    recordId: record.record_id,
    holderName: record.holder_name,
    title,
    result: record.result ?? "",
    recordDate: record.record_date ?? "",
    location: record.location ?? "",
    category,
    issuedAt: cert.issued_at.slice(0, 10),
    verifyUrl: `${deps.linkBase}/r/${encodeURIComponent(record.record_id)}`,
  };
  const signature = await signPayload(canonicalPayload(data), deps.signingKey);
  const pdf = await buildCertificatePdf(data, await (deps.loadFonts ?? loadFonts)(), signature);

  const path = certificatePath(record.record_id, cert.certificate_number);
  // upsert: a retry after a failed DB update overwrites its own unlinked upload
  const up = await svc.storage.from("certificates").upload(path, pdf, { contentType: "application/pdf", upsert: true });
  if (up.error) throw new HttpError(500, "INTERNAL", up.error.message);

  const { error } = await svc.from("certificates").update({ pdf_path: path, signature })
    .eq("id", cert.id).is("pdf_path", null);
  if (error) throw fromDbError(error);
}

export function makeHandler(deps: DecideDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const user = await requireUser(deps, req);
    const body = await readJson<Body>(req);
    const reason = body.reason?.trim() || null;
    if (!isUuid(body.application_id) || (body.decision !== "approve" && body.decision !== "reject")) {
      throw new HttpError(400, "BAD_REQUEST");
    }
    if (body.decision === "reject" && !reason) throw new HttpError(400, "REASON_REQUIRED");
    if (reason && reason.length > 5000) throw new HttpError(400, "REASON_TOO_LONG");
    const appId = body.application_id;

    // Also guards the service-role steps of a retry, where no transition runs as the caller.
    const db = userClient(deps, req);
    const { data: isAdmin, error: roleError } = await db.rpc("has_role", { r: "super_admin" });
    if (roleError) throw fromDbError(roleError);
    if (isAdmin !== true) throw new HttpError(403, "FORBIDDEN");

    const svc = serviceClient(deps);
    const { data: app, error } = await svc.from("applications").select("id, status").eq("id", appId).maybeSingle();
    if (error) throw fromDbError(error);
    if (!app) throw new HttpError(404, "APPLICATION_NOT_FOUND");

    const audit = async (data: Record<string, unknown>) => {
      const { error: auditError } = await svc.rpc("log_action_as", {
        p_actor: user.id,
        p_action: "decide",
        p_entity: "applications",
        p_entity_id: appId,
        p_reason: reason,
        p_data: data,
        p_ip: clientIp(req),
        p_request_id: requestId(req),
      });
      if (auditError) throw fromDbError(auditError);
    };

    if (body.decision === "reject") {
      if (app.status !== "rejected") {
        const { error: tError } = await db.rpc("transition_application", { p_app: appId, p_to: "rejected", p_reason: reason });
        if (tError) throw fromDbError(tError);
        await audit({ decision: "reject" });
      }
      return json({ status: "rejected" });
    }

    let status: string = app.status;
    if (DECIDABLE.includes(status)) {
      // the decision itself is made with the super admin's own JWT
      const { error: tError } = await db.rpc("transition_application", { p_app: appId, p_to: "approved", p_reason: reason });
      if (tError) throw fromDbError(tError);
      status = "approved";
    }
    if (status !== "approved" && status !== "certified") throw new HttpError(409, "TRANSITION_NOT_ALLOWED");

    const { data: record, error: recordError } = await svc.rpc("create_record", { p_app: appId });
    if (recordError) throw fromDbError(recordError);
    const rec = record as RecordRow;
    const { data: certificate, error: certError } = await svc.rpc("issue_certificate", { p_record_pk: rec.id });
    if (certError) throw fromDbError(certError);
    const cert = certificate as CertificateRow;

    await ensureCertificatePdf(deps, svc, rec, cert);

    if (status === "approved") {
      const { error: tError } = await svc.rpc("transition_application", {
        p_app: appId,
        p_to: "certified",
        p_reason: "certificate issued",
      });
      if (tError) throw fromDbError(tError);
    }
    await audit({ decision: "approve", record_id: rec.record_id, certificate_number: cert.certificate_number });
    return json({ status: "certified", record_id: rec.record_id, certificate_number: cert.certificate_number });
  });
}
```

`supabase/functions/decide/index.ts`:

```ts
import { baseDepsFromEnv, requireEnv } from "../_shared/env.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  signingKey: requireEnv("CERT_SIGNING_KEY"),
  linkBase: requireEnv("APP_LINK_BASE"),
}));
```

Append to `supabase/config.toml` (`static_files` bundles the fonts that `loadFonts()` reads at run time):

```toml
[functions.decide]
verify_jwt = true
import_map = "./functions/deno.json"
static_files = ["./functions/_shared/fonts/*.ttf"]
```

- [ ] **Step 5: Run the `decide` tests**

Run: `deno test --allow-all --config supabase/functions/deno.json supabase/functions/tests/decide.test.ts`
Expected: 6 PASS.

- [ ] **Step 6: Write the failing `certificate-url` test** — `supabase/functions/tests/certificate-url.test.ts`:

```ts
import { assertEquals, assertMatch } from "@std/assert";
import { makeHandler } from "../certificate-url/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, certifiedRecord, localDeps } from "./helpers.ts";

const ip = () => ({ "x-forwarded-for": `test-${crypto.randomUUID()}` });

Deno.test("published record returns a working signed PDF URL", async () => {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  const r = await call(makeHandler(d), "certificate-url", { method: "GET", query: { record_id: rec.recordId }, headers: ip() });
  assertEquals(r.status, 200);
  assertEquals(r.body.certificate_number, rec.certificateNumber);
  assertEquals(r.body.expires_in, 300);
  const pdf = await fetch(String(r.body.url));
  assertEquals(pdf.status, 200);
  assertMatch(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 4)), /^%PDF/);
});

Deno.test("unknown and unpublished records are 404", async () => {
  const d = await localDeps();
  const handler = makeHandler(d);
  const unknown = await call(handler, "certificate-url", { method: "GET", query: { record_id: "GBR-WR-1999-XX-000000" }, headers: ip() });
  assertEquals(unknown.status, 404);
  assertEquals(unknown.body.error, "RECORD_NOT_FOUND");

  const rec = await certifiedRecord(d);
  await serviceClient(d).from("records").update({ published: false }).eq("record_id", rec.recordId);
  const hidden = await call(handler, "certificate-url", { method: "GET", query: { record_id: rec.recordId }, headers: ip() });
  assertEquals(hidden.status, 404);
});

Deno.test("cancelled record is 410", async () => {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  await serviceClient(d).from("records").update({ status: "cancelled", status_reason: "test" }).eq("record_id", rec.recordId);
  const r = await call(makeHandler(d), "certificate-url", { method: "GET", query: { record_id: rec.recordId }, headers: ip() });
  assertEquals(r.status, 410);
  assertEquals(r.body.error, "RECORD_CANCELLED");
});

Deno.test("malformed id is 400 and the endpoint is rate limited", async () => {
  const d = await localDeps();
  const handler = makeHandler({ ...d, rateLimit: 1 });
  const headers = ip();
  const bad = await call(handler, "certificate-url", { method: "GET", query: { record_id: "a b" }, headers });
  assertEquals(bad.status, 400);
  const limited = await call(handler, "certificate-url", { method: "GET", query: { record_id: "x" }, headers });
  assertEquals(limited.status, 429);
});
```

- [ ] **Step 7: Run to verify failure**

Run: `deno test --allow-all --config supabase/functions/deno.json supabase/functions/tests/certificate-url.test.ts`
Expected: FAIL — `Module not found ".../certificate-url/handler.ts"`.

- [ ] **Step 8: Implement `certificate-url`** — `supabase/functions/certificate-url/handler.ts`:

```ts
import { serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, json, requireMethod } from "../_shared/http.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";

export interface CertificateUrlDeps extends BaseDeps {
  rateLimit?: number; // requests per IP per hour, default 30
}

const URL_TTL_SECONDS = 300;
// Record ID formats are configurable; they only ever contain letters, digits and - _ . /
const RECORD_ID_RE = /^[\w./-]{1,64}$/;

export function makeHandler(deps: CertificateUrlDeps) {
  return handle(async (req) => {
    requireMethod(req, "GET");
    const svc = serviceClient(deps);
    await enforceRateLimit(svc, `certificate-url:${clientIp(req) ?? "unknown"}`, deps.rateLimit ?? 30, 3600);

    const recordId = new URL(req.url).searchParams.get("record_id")?.trim() ?? "";
    if (!RECORD_ID_RE.test(recordId)) throw new HttpError(400, "BAD_REQUEST");

    const { data: rec, error } = await svc.from("records").select("id, status, published")
      .eq("record_id", recordId).maybeSingle();
    if (error) throw fromDbError(error);
    if (!rec || !rec.published) throw new HttpError(404, "RECORD_NOT_FOUND");
    if (rec.status === "cancelled") throw new HttpError(410, "RECORD_CANCELLED");

    const { data: cert, error: certError } = await svc.from("certificates").select("certificate_number, pdf_path")
      .eq("record_pk", rec.id).is("revoked_at", null).maybeSingle();
    if (certError) throw fromDbError(certError);
    if (!cert?.pdf_path) throw new HttpError(404, "CERTIFICATE_NOT_FOUND");

    const { data: signed, error: signError } = await svc.storage.from("certificates")
      .createSignedUrl(cert.pdf_path, URL_TTL_SECONDS, { download: `${cert.certificate_number}.pdf` });
    if (signError || !signed) throw new HttpError(500, "INTERNAL", signError?.message);
    return json({ url: signed.signedUrl, certificate_number: cert.certificate_number, expires_in: URL_TTL_SECONDS });
  });
}
```

`supabase/functions/certificate-url/index.ts`:

```ts
import { baseDepsFromEnv } from "../_shared/env.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler(baseDepsFromEnv()));
```

Append to `supabase/config.toml`:

```toml
[functions.certificate-url]
verify_jwt = false
import_map = "./functions/deno.json"
```

- [ ] **Step 9: Run all function tests**

Run: `npm run fn:test && npm run fn:check`
Expected: all PASS (6 decide + 4 certificate-url new); type check clean.

- [ ] **Step 10: Commit**

```bash
git add supabase && git commit -m "feat(fn): decide with Record ID and signed certificate, public certificate URL"
```

---
### Task 8: `verify` — public registry lookup

**Files:**
- Create: `supabase/functions/verify/{handler.ts,index.ts}`, `supabase/functions/tests/verify.test.ts`
- Modify: `supabase/config.toml`

**Interfaces:**
- Consumes: Task 0 shared modules; `enforceRateLimit` (Task 1); `certifiedRecord` (Task 7); SQL `search_public_records(p_query) returns setof public_records` (exact Record ID or certificate number, case-insensitive; holder name substring from 3 characters; max 20, newest first).
- Produces: `GET /verify?q=…` (public) → `200 {results: VerifyResult[]}` where `VerifyResult = { record_id, title /* {locale: text} */, holder_name, country_code, category_slug, category_name /* {locale: text} */, record_date, location, result, status, status_changed_at, cancelled_at /* = status_changed_at when status is "cancelled", else null */, registered_at, certificate_number }`. Errors: `BAD_QUERY` 400 (empty or > 100 characters), `RECORD_NOT_FOUND` 404 (no match), `RATE_LIMITED` 429 (60 per IP per hour, `rateLimit` dep overrides). The mobile app's QR flow calls this with the Record ID from `/r/{record_id}`.

- [ ] **Step 1: Write the failing test** — `supabase/functions/tests/verify.test.ts`:

```ts
import { assert, assertEquals } from "@std/assert";
import { makeHandler } from "../verify/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, certifiedRecord, localDeps } from "./helpers.ts";

const ip = () => ({ "x-forwarded-for": `test-${crypto.randomUUID()}` });

Deno.test("finds a record by Record ID (any case) and by certificate number", async () => {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  const handler = makeHandler(d);

  const byId = await call(handler, "verify", { method: "GET", query: { q: rec.recordId.toLowerCase() }, headers: ip() });
  assertEquals(byId.status, 200);
  const results = byId.body.results as Record<string, unknown>[];
  assertEquals(results.length, 1);
  assertEquals(results[0].record_id, rec.recordId);
  assertEquals(results[0].certificate_number, rec.certificateNumber);
  assertEquals(results[0].status, "verified");
  assertEquals(results[0].cancelled_at, null);
  assertEquals((results[0].title as Record<string, string>).en, "Most push-ups in one hour");

  const byCert = await call(handler, "verify", { method: "GET", query: { q: rec.certificateNumber }, headers: ip() });
  assertEquals((byCert.body.results as Record<string, unknown>[])[0].record_id, rec.recordId);
});

Deno.test("finds a record by part of the holder name", async () => {
  const d = await localDeps();
  const marker = `Holder${crypto.randomUUID().slice(0, 8)}`;
  const rec = await certifiedRecord(d, { fullName: `${marker} Testov` });
  const r = await call(makeHandler(d), "verify", { method: "GET", query: { q: marker.toLowerCase() }, headers: ip() });
  assertEquals(r.status, 200);
  assertEquals((r.body.results as Record<string, unknown>[]).map((x) => x.record_id), [rec.recordId]);
});

Deno.test("cancelled records are reported with the cancellation date", async () => {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  await serviceClient(d).from("records").update({ status: "cancelled", status_reason: "test" }).eq("record_id", rec.recordId);
  const r = await call(makeHandler(d), "verify", { method: "GET", query: { q: rec.recordId }, headers: ip() });
  const result = (r.body.results as Record<string, unknown>[])[0];
  assertEquals(result.status, "cancelled");
  assert(typeof result.cancelled_at === "string");
});

Deno.test("no match is RECORD_NOT_FOUND, unpublished records are invisible", async () => {
  const d = await localDeps();
  const handler = makeHandler(d);
  const none = await call(handler, "verify", { method: "GET", query: { q: "GBR-WR-1999-XX-000000" }, headers: ip() });
  assertEquals(none.status, 404);
  assertEquals(none.body.error, "RECORD_NOT_FOUND");

  const rec = await certifiedRecord(d);
  await serviceClient(d).from("records").update({ published: false }).eq("record_id", rec.recordId);
  const hidden = await call(handler, "verify", { method: "GET", query: { q: rec.recordId }, headers: ip() });
  assertEquals(hidden.status, 404);
});

Deno.test("empty or oversized query is 400, rate limit is 429", async () => {
  const d = await localDeps();
  const handler = makeHandler({ ...d, rateLimit: 2 });
  const headers = ip();
  assertEquals((await call(handler, "verify", { method: "GET", query: { q: " " }, headers })).status, 400);
  assertEquals((await call(handler, "verify", { method: "GET", query: { q: "x".repeat(101) }, headers })).status, 400);
  assertEquals((await call(handler, "verify", { method: "GET", query: { q: "abc" }, headers })).status, 429);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `deno test --allow-all --config supabase/functions/deno.json supabase/functions/tests/verify.test.ts`
Expected: FAIL — `Module not found ".../verify/handler.ts"`.

- [ ] **Step 3: Implement** — `supabase/functions/verify/handler.ts`:

```ts
import { serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, json, requireMethod } from "../_shared/http.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";
import type { Database } from "../_shared/database.types.ts";

type PublicRecord = Database["public"]["Views"]["public_records"]["Row"];

export interface VerifyDeps extends BaseDeps {
  rateLimit?: number; // requests per IP per hour, default 60
}

function toResult(r: PublicRecord) {
  return {
    record_id: r.record_id,
    title: r.public_title,
    holder_name: r.holder_name,
    country_code: r.country_code,
    category_slug: r.category_slug,
    category_name: r.category_name,
    record_date: r.record_date,
    location: r.location,
    result: r.result,
    status: r.status,
    status_changed_at: r.status_changed_at,
    cancelled_at: r.status === "cancelled" ? r.status_changed_at : null,
    registered_at: r.registered_at,
    certificate_number: r.certificate_number,
  };
}

export function makeHandler(deps: VerifyDeps) {
  return handle(async (req) => {
    requireMethod(req, "GET");
    const svc = serviceClient(deps);
    await enforceRateLimit(svc, `verify:${clientIp(req) ?? "unknown"}`, deps.rateLimit ?? 60, 3600);

    const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
    if (q.length === 0 || q.length > 100) throw new HttpError(400, "BAD_QUERY");

    const { data, error } = await svc.rpc("search_public_records", { p_query: q });
    if (error) throw fromDbError(error);
    const rows = (data ?? []) as PublicRecord[];
    if (rows.length === 0) throw new HttpError(404, "RECORD_NOT_FOUND");
    return json({ results: rows.map(toResult) });
  });
}
```

`supabase/functions/verify/index.ts`:

```ts
import { baseDepsFromEnv } from "../_shared/env.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler(baseDepsFromEnv()));
```

Append to `supabase/config.toml`:

```toml
[functions.verify]
verify_jwt = false
import_map = "./functions/deno.json"
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm run fn:test && npm run fn:check`
Expected: all PASS (5 new).

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(fn): public verify endpoint"
```

---
### Task 9: `notify` — e-mail for in-app notifications

**Files:**
- Create: `supabase/functions/notify/{handler.ts,index.ts}`, `supabase/functions/tests/notify.test.ts`
- Modify: `supabase/functions/_shared/crypto.ts` (add `timingSafeEqual`), `supabase/functions/tests/shared.test.ts`, `supabase/config.toml`

**Interfaces:**
- Consumes: Task 0 shared modules; `Mailer`, `renderEmail` (Task 2); `memoryMailer` (Task 2 fakes); `notifications.emailed_at` and the `notifications_dispatch` trigger (Task 1), which POSTs `{"notification_id": id}` with `Authorization: Bearer <Vault service_role_key>`; notification payloads written by Plan 1 `applications_status_effects` (`status_changed`: `{application_id, from, to}`) and Task 5 `notifyPaid` (`payment_received`: `{application_id, amount, currency}`, amount in minor units).
- Produces:
  - `timingSafeEqual(a: string, b: string): boolean` in `_shared/crypto.ts`.
  - `EMAILED_STATUSES` (exported from the handler): `status_changed` is e-mailed only when `to` is one of `draft, under_review, additional_evidence, committee_review, approved, rejected, appeal, certified` — the intermediate `submitted`/`pre_check` steps of a submission are not, so a submission sends one e-mail.
  - `POST /notify {notification_id}` (service key only; `verify_jwt = false`, the handler compares the bearer token with `SUPABASE_SERVICE_ROLE_KEY`) → `200 {sent: true}` or `200 {sent: false, reason}` with `reason` ∈ `ALREADY_EMAILED`, `NOT_EMAILED_TYPE`, `RECIPIENT_DELETED`, `NO_EMAIL`. `emailed_at` is claimed before sending and released if the mailer fails (`MAIL_FAILED` 502), so retries never double-send. Errors: `UNAUTHENTICATED` 401, `BAD_REQUEST` 400, `NOTIFICATION_NOT_FOUND` 404.

- [ ] **Step 1: Write the failing tests**

Append to `supabase/functions/tests/shared.test.ts`:

```ts
import { timingSafeEqual } from "../_shared/crypto.ts";

Deno.test("timingSafeEqual", () => {
  assert(timingSafeEqual("Bearer abc", "Bearer abc"));
  assert(!timingSafeEqual("Bearer abc", "Bearer abd"));
  assert(!timingSafeEqual("Bearer abc", "Bearer abcd"));
  assert(!timingSafeEqual("", "x"));
});
```

`supabase/functions/tests/notify.test.ts`:

```ts
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { makeHandler } from "../notify/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import type { Mailer } from "../_shared/mailer.ts";
import { call, createDraftApplication, createTestUser, localDeps } from "./helpers.ts";
import { memoryMailer } from "./fakes.ts";

async function setup(locale = "ru") {
  const d = await localDeps();
  const u = await createTestUser(d, { locale });
  const appId = await createDraftApplication(d, u.jwt);
  return { d, u, appId, svc: serviceClient(d) };
}

async function insertNotification(s: Awaited<ReturnType<typeof setup>>, type: string, payload: Record<string, unknown>) {
  const { data, error } = await s.svc.from("notifications")
    .insert({ user_id: s.u.id, type, payload: { application_id: s.appId, ...payload } }).select("id").single();
  if (error) throw error;
  return data.id;
}

const auth = (key: string) => ({ jwt: key });

Deno.test("status change is e-mailed once in the user's locale", async () => {
  const s = await setup("ru");
  const id = await insertNotification(s, "status_changed", { from: "under_review", to: "approved" });
  const mailer = memoryMailer();
  const handler = makeHandler({ ...s.d, mailer });

  const r = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.status, 200);
  assertEquals(r.body.sent, true);
  assertEquals(mailer.sent.length, 1);
  assertEquals(mailer.sent[0].to, s.u.email);
  assertStringIncludes(mailer.sent[0].subject, "статус");
  assertStringIncludes(mailer.sent[0].text, "Одобрена");
  const { data } = await s.svc.from("notifications").select("emailed_at").eq("id", id).single();
  assert(data?.emailed_at);

  const again = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(again.body, { sent: false, reason: "ALREADY_EMAILED" });
  assertEquals(mailer.sent.length, 1);
});

Deno.test("payment received shows the amount in major units", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "payment_received", { amount: 15000, currency: "USD" });
  const mailer = memoryMailer();
  await call(makeHandler({ ...s.d, mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(mailer.sent[0].subject, "GBR: payment received");
  assertStringIncludes(mailer.sent[0].text, "150.00 USD");
});

Deno.test("intermediate submission statuses and unknown types are not e-mailed", async () => {
  const s = await setup();
  const mailer = memoryMailer();
  const handler = makeHandler({ ...s.d, mailer });
  for (const id of [
    await insertNotification(s, "status_changed", { from: "draft", to: "submitted" }),
    await insertNotification(s, "something_else", {}),
  ]) {
    const r = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
    assertEquals(r.body, { sent: false, reason: "NOT_EMAILED_TYPE" });
  }
  assertEquals(mailer.sent.length, 0);
});

Deno.test("mailer failure releases the claim so a retry can send", async () => {
  const s = await setup();
  const id = await insertNotification(s, "status_changed", { from: "under_review", to: "rejected" });
  const failing: Mailer = { send: () => Promise.reject(new Error("smtp down")) };
  const r = await call(makeHandler({ ...s.d, mailer: failing }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "MAIL_FAILED");
  const { data } = await s.svc.from("notifications").select("emailed_at").eq("id", id).single();
  assertEquals(data?.emailed_at, null);

  const mailer = memoryMailer();
  const retry = await call(makeHandler({ ...s.d, mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(retry.body.sent, true);
});

Deno.test("deleted users get no e-mail", async () => {
  const s = await setup();
  await s.svc.from("profiles").update({ deleted_at: new Date().toISOString() }).eq("id", s.u.id);
  const id = await insertNotification(s, "status_changed", { from: "under_review", to: "approved" });
  const r = await call(makeHandler({ ...s.d, mailer: memoryMailer() }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body, { sent: false, reason: "RECIPIENT_DELETED" });
});

Deno.test("only the service key may call notify", async () => {
  const s = await setup();
  const id = await insertNotification(s, "status_changed", { from: "under_review", to: "approved" });
  const handler = makeHandler({ ...s.d, mailer: memoryMailer() });
  assertEquals((await call(handler, "notify", { jwt: s.u.jwt, body: { notification_id: id } })).status, 401);
  assertEquals((await call(handler, "notify", { body: { notification_id: id } })).status, 401);
  assertEquals((await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: crypto.randomUUID() } })).status, 404);
});
```

These tests insert notifications directly, which fires the dispatch trigger. Run them with **no** `notify_url` in the local Vault (a fresh `npm run db:reset` clears it), otherwise a served `notify` function may claim `emailed_at` first.

- [ ] **Step 2: Run to verify failure**

Run: `npm run fn:test`
Expected: FAIL — `timingSafeEqual` is not exported / `Module not found ".../notify/handler.ts"`.

- [ ] **Step 3: Implement `timingSafeEqual`** — append to `supabase/functions/_shared/crypto.ts`:

```ts
// Constant-time string comparison for shared secrets.
export function timingSafeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
```

- [ ] **Step 4: Implement `notify`** — `supabase/functions/notify/handler.ts`:

```ts
import { serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { fromDbError, handle, HttpError, isUuid, json, readJson, requireMethod } from "../_shared/http.ts";
import { timingSafeEqual } from "../_shared/crypto.ts";
import { renderEmail } from "../_shared/email-templates.ts";
import type { Mailer } from "../_shared/mailer.ts";

export interface NotifyDeps extends BaseDeps {
  mailer: Mailer;
}

// A submission passes submitted → pre_check → under_review in one request; only the last step is e-mailed.
export const EMAILED_STATUSES = [
  "draft",
  "under_review",
  "additional_evidence",
  "committee_review",
  "approved",
  "rejected",
  "appeal",
  "certified",
];

function formatAmount(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}

export function makeHandler(deps: NotifyDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    if (!timingSafeEqual(req.headers.get("Authorization") ?? "", `Bearer ${deps.serviceKey}`)) {
      throw new HttpError(401, "UNAUTHENTICATED");
    }
    const { notification_id } = await readJson<{ notification_id?: string }>(req);
    if (!isUuid(notification_id)) throw new HttpError(400, "BAD_REQUEST");

    const svc = serviceClient(deps);
    const { data: n, error } = await svc.from("notifications")
      .select("id, user_id, type, payload, emailed_at").eq("id", notification_id).maybeSingle();
    if (error) throw fromDbError(error);
    if (!n) throw new HttpError(404, "NOTIFICATION_NOT_FOUND");
    if (n.emailed_at) return json({ sent: false, reason: "ALREADY_EMAILED" });

    const payload = n.payload as Record<string, unknown>;
    const emailed = n.type === "payment_received" ||
      (n.type === "status_changed" && EMAILED_STATUSES.includes(String(payload.to)));
    if (!emailed) return json({ sent: false, reason: "NOT_EMAILED_TYPE" });

    const { data: profile, error: profileError } = await svc.from("profiles")
      .select("locale, deleted_at").eq("id", n.user_id).maybeSingle();
    if (profileError) throw fromDbError(profileError);
    if (!profile || profile.deleted_at) return json({ sent: false, reason: "RECIPIENT_DELETED" });
    const { data: authUser, error: userError } = await svc.auth.admin.getUserById(n.user_id);
    const to = authUser?.user?.email;
    if (userError || !to) return json({ sent: false, reason: "NO_EMAIL" });

    const data: Record<string, string> = { record_title: "", application_number: "" };
    if (typeof payload.application_id === "string") {
      const { data: app, error: appError } = await svc.from("applications")
        .select("title, application_number").eq("id", payload.application_id).maybeSingle();
      if (appError) throw fromDbError(appError);
      data.record_title = app?.title ?? "";
      data.application_number = app?.application_number ?? "";
    }
    if (n.type === "status_changed") data.status = String(payload.to);
    else data.amount = formatAmount(Number(payload.amount), String(payload.currency));

    // claim first: concurrent or repeated deliveries of the same notification send nothing
    const { data: claimed, error: claimError } = await svc.from("notifications")
      .update({ emailed_at: new Date().toISOString() }).eq("id", n.id).is("emailed_at", null).select("id");
    if (claimError) throw fromDbError(claimError);
    if (!claimed?.length) return json({ sent: false, reason: "ALREADY_EMAILED" });

    const mail = renderEmail(n.type as "status_changed" | "payment_received", profile.locale, data);
    try {
      await deps.mailer.send({ to, ...mail });
    } catch (e) {
      await svc.from("notifications").update({ emailed_at: null }).eq("id", n.id);
      throw new HttpError(502, "MAIL_FAILED", e instanceof Error ? e.message : String(e));
    }
    return json({ sent: true });
  });
}
```

`supabase/functions/notify/index.ts`:

```ts
import { baseDepsFromEnv } from "../_shared/env.ts";
import { mailerFromEnv } from "../_shared/mailer.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({ ...baseDepsFromEnv(), mailer: mailerFromEnv() }));
```

Append to `supabase/config.toml`:

```toml
[functions.notify]
verify_jwt = false
import_map = "./functions/deno.json"
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm run fn:test && npm run fn:check`
Expected: all PASS (1 shared + 6 notify new).

- [ ] **Step 6: End-to-end check of the dispatch trigger (manual, local)**

```bash
npm run db:secrets
npm run fn:serve
```

In a second terminal, insert a notification for any local user in Studio's SQL editor (`insert into public.notifications (user_id, type, payload) values ('<user id>', 'status_changed', '{"to":"approved"}');`). Expected: the `fn:serve` log shows `[mail:dev] to=… subject=GBR: …` (console mailer, because `RESEND_API_KEY` is empty) and the row's `emailed_at` is set. Note the result in the task report; stop `fn:serve` and run `npm run db:reset` before the next test run.

- [ ] **Step 7: Commit**

```bash
git add supabase && git commit -m "feat(fn): notify function e-mails notifications once"
```

---
### Task 10: `account-delete` — self-service deletion (App Store 5.1.1(v))

**Files:**
- Create: `supabase/functions/account-delete/{handler.ts,index.ts}`, `supabase/functions/tests/account-delete.test.ts`
- Modify: `supabase/config.toml`

**Interfaces:**
- Consumes: Task 0 shared modules; `createDraftApplication`, `underReviewApplication`, `makeStaff` (test helpers); Plan 1 rules: drafts that were never submitted can be deleted (cascade to evidence, versions, witnesses); a payment row (FK, `23503`) or a signed witness statement (`IMMUTABLE_ROW`) blocks deletion; submitted cases, evidence, records and `audit_log` are never deleted. FKs to `auth.users` have no `on delete`, so the auth user must stay.
- Produces: `POST /account-delete {confirm: "DELETE"}` (user JWT) → `200 {deleted: true, deleted_drafts: number, kept_applications: number}`. Steps, each idempotent so a retry after a partial failure finishes the job:
  1. delete every deletable draft and its storage objects in `evidence/{application_id}/…`;
  2. delete the user's `notifications`;
  3. anonymise `profiles` (`full_name`, `phone`, `country_code` → null, `deleted_at` = now; `locale` stays — it is an FK and not personal);
  4. auth user: e-mail → `deleted-{id}@deleted.invalid`, `user_metadata` cleared, banned for 876000 h; then global sign-out;
  5. `log_action_as(actor = user, 'account_delete', {deleted_drafts, kept_applications})`.
  Errors: `UNAUTHENTICATED` 401, `CONFIRMATION_REQUIRED` 400, `STAFF_ACCOUNT` 409 (staff accounts are removed by a super admin, not self-service).
- Retained on purpose (README, Task 11): submitted applications and their evidence, published records and certificates (the holder name stays on the public registry), payments, witness statements, organizations and the insert-only `audit_log` (including earlier profile snapshots) — the registry's legal trail.

- [ ] **Step 1: Write the failing test** — `supabase/functions/tests/account-delete.test.ts`:

```ts
import { assert, assertEquals } from "@std/assert";
import { createClient } from "@supabase/supabase-js";
import { makeHandler } from "../account-delete/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, clientFor, createDraftApplication, createTestUser, localDeps, makeStaff, underReviewApplication } from "./helpers.ts";

Deno.test("deletes free drafts, keeps the legal trail, anonymises and locks the account", async () => {
  const d = await localDeps();
  const svc = serviceClient(d);
  const u = await createTestUser(d, { fullName: "To Be Deleted" });
  await svc.from("profiles").update({ phone: "+77010000000", country_code: "KZ" }).eq("id", u.id);

  // a free draft with an uploaded file
  const freeDraft = await createDraftApplication(d, u.jwt);
  const { data: file } = await clientFor(d, u.jwt).from("evidence_files")
    .insert({ application_id: freeDraft, evidence_type: "photo" }).select("id").single();
  const objectPath = `${freeDraft}/${file!.id}/${crypto.randomUUID()}-p.jpg`;
  const up = await clientFor(d, u.jwt).storage.from("evidence").upload(objectPath, new Uint8Array([1, 2, 3]), { contentType: "image/jpeg" });
  assert(!up.error);
  // a draft with a payment row (cannot be deleted) and a submitted case
  const paidDraft = await createDraftApplication(d, u.jwt);
  await svc.from("payments").insert({ application_id: paidDraft, amount: 15000, currency: "USD", stripe_session_id: `cs_test_${crypto.randomUUID()}` });
  const submitted = await underReviewApplication(d, u);
  await svc.from("notifications").insert({ user_id: u.id, type: "test" });

  const r = await call(makeHandler(d), "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } });
  assertEquals(r.status, 200);
  assertEquals(r.body, { deleted: true, deleted_drafts: 1, kept_applications: 2 });

  const { data: apps } = await svc.from("applications").select("id").eq("applicant_id", u.id).order("created_at");
  assertEquals(apps?.map((a) => a.id).sort(), [paidDraft, submitted].sort());
  const { data: objects } = await svc.storage.from("evidence").list(`${freeDraft}/${file!.id}`);
  assertEquals(objects?.length ?? 0, 0);
  const { count: notes } = await svc.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", u.id);
  assertEquals(notes, 0);

  const { data: profile } = await svc.from("profiles").select("full_name, phone, country_code, deleted_at").eq("id", u.id).single();
  assertEquals([profile?.full_name, profile?.phone, profile?.country_code], [null, null, null]);
  assert(profile?.deleted_at);

  const { data: authUser } = await svc.auth.admin.getUserById(u.id);
  assertEquals(authUser.user?.email, `deleted-${u.id}@deleted.invalid`);
  assert(authUser.user?.banned_until && new Date(authUser.user.banned_until) > new Date());
  const anon = createClient(d.supabaseUrl, d.anonKey, { auth: { persistSession: false } });
  const signIn = await anon.auth.signInWithPassword({ email: u.email, password: u.password });
  assert(signIn.error, "old credentials no longer work");

  const { data: audit } = await svc.from("audit_log").select("actor_id").eq("action", "account_delete").eq("entity_id", u.id).single();
  assertEquals(audit?.actor_id, u.id);
});

Deno.test("a retry after success is harmless", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  const handler = makeHandler(d);
  assertEquals((await call(handler, "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } })).status, 200);
  // the access token stays valid until it expires; a second call must not fail
  const again = await call(handler, "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } });
  assert(again.status === 200 || again.status === 401, `unexpected ${again.status}`);
});

Deno.test("confirmation is required", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  const r = await call(makeHandler(d), "account-delete", { jwt: u.jwt, body: {} });
  assertEquals(r.status, 400);
  assertEquals(r.body.error, "CONFIRMATION_REQUIRED");
  const { data } = await serviceClient(d).from("profiles").select("deleted_at").eq("id", u.id).single();
  assertEquals(data?.deleted_at, null);
});

Deno.test("staff accounts cannot self-delete", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  await makeStaff(d, u.id, "expert");
  const r = await call(makeHandler(d), "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } });
  assertEquals(r.status, 409);
  assertEquals(r.body.error, "STAFF_ACCOUNT");
});

Deno.test("unauthenticated is 401", async () => {
  const d = await localDeps();
  const r = await call(makeHandler(d), "account-delete", { body: { confirm: "DELETE" } });
  assertEquals(r.status, 401);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `deno test --allow-all --config supabase/functions/deno.json supabase/functions/tests/account-delete.test.ts`
Expected: FAIL — `Module not found ".../account-delete/handler.ts"`.

- [ ] **Step 3: Implement** — `supabase/functions/account-delete/handler.ts`:

```ts
import { type Db, serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { requireUser } from "../_shared/auth.ts";

// Never auth.admin.deleteUser: applications, payments, records and audit rows reference auth.users
// without ON DELETE, and they are the registry's legal trail. The account is anonymised and locked instead.
const BAN_DURATION = "876000h"; // ~100 years

// evidence/{application_id}/{evidence_file_id}/{object}
async function draftObjectPaths(svc: Db, appId: string): Promise<string[]> {
  const bucket = svc.storage.from("evidence");
  const { data: folders, error } = await bucket.list(appId, { limit: 1000 });
  if (error) throw new HttpError(500, "INTERNAL", error.message);
  const paths: string[] = [];
  for (const folder of folders ?? []) {
    const { data: files, error: listError } = await bucket.list(`${appId}/${folder.name}`, { limit: 1000 });
    if (listError) throw new HttpError(500, "INTERNAL", listError.message);
    for (const f of files ?? []) paths.push(`${appId}/${folder.name}/${f.name}`);
  }
  return paths;
}

function isBlockedDelete(err: { code?: string; message?: string }): boolean {
  // 23503: a payment row references the draft; IMMUTABLE_ROW: a witness already signed a statement
  return err.code === "23503" || err.message === "IMMUTABLE_ROW";
}

export function makeHandler(deps: BaseDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const user = await requireUser(deps, req);
    const { confirm } = await readJson<{ confirm?: string }>(req);
    if (confirm !== "DELETE") throw new HttpError(400, "CONFIRMATION_REQUIRED");

    const svc = serviceClient(deps);
    const { count: staffRoles, error: staffError } = await svc.from("staff_roles")
      .select("user_id", { count: "exact", head: true }).eq("user_id", user.id);
    if (staffError) throw fromDbError(staffError);
    if (staffRoles) throw new HttpError(409, "STAFF_ACCOUNT");

    // 1. drafts that were never submitted
    const { data: drafts, error: draftsError } = await svc.from("applications").select("id")
      .eq("applicant_id", user.id).eq("status", "draft").is("submitted_at", null);
    if (draftsError) throw fromDbError(draftsError);
    let deletedDrafts = 0;
    for (const draft of drafts ?? []) {
      const paths = await draftObjectPaths(svc, draft.id);
      const { error } = await svc.from("applications").delete().eq("id", draft.id);
      if (error) {
        if (isBlockedDelete(error)) continue;
        throw fromDbError(error);
      }
      deletedDrafts++;
      if (paths.length) {
        const { error: removeError } = await svc.storage.from("evidence").remove(paths);
        if (removeError) throw new HttpError(500, "INTERNAL", removeError.message);
      }
    }

    // 2. inbox
    const { error: notesError } = await svc.from("notifications").delete().eq("user_id", user.id);
    if (notesError) throw fromDbError(notesError);

    // 3. profile
    const { error: profileError } = await svc.from("profiles")
      .update({ full_name: null, phone: null, country_code: null, deleted_at: new Date().toISOString() })
      .eq("id", user.id);
    if (profileError) throw fromDbError(profileError);

    // 4. auth user: unreachable e-mail, no metadata, locked, all sessions revoked
    const { error: authError } = await svc.auth.admin.updateUserById(user.id, {
      email: `deleted-${user.id}@deleted.invalid`,
      email_confirm: true,
      user_metadata: { full_name: null, locale: null },
      ban_duration: BAN_DURATION,
    });
    if (authError) throw new HttpError(500, "INTERNAL", authError.message);
    await svc.auth.admin.signOut(user.jwt, "global"); // best effort: the ban already blocks refresh

    // 5. trail
    const { count: kept, error: keptError } = await svc.from("applications")
      .select("id", { count: "exact", head: true }).eq("applicant_id", user.id);
    if (keptError) throw fromDbError(keptError);
    const { error: auditError } = await svc.rpc("log_action_as", {
      p_actor: user.id,
      p_action: "account_delete",
      p_entity: "profiles",
      p_entity_id: user.id,
      p_data: { deleted_drafts: deletedDrafts, kept_applications: kept ?? 0 },
      p_ip: clientIp(req),
      p_request_id: requestId(req),
    });
    if (auditError) throw fromDbError(auditError);

    return json({ deleted: true, deleted_drafts: deletedDrafts, kept_applications: kept ?? 0 });
  });
}
```

`supabase/functions/account-delete/index.ts`:

```ts
import { baseDepsFromEnv } from "../_shared/env.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler(baseDepsFromEnv()));
```

Append to `supabase/config.toml`:

```toml
[functions.account-delete]
verify_jwt = true
import_map = "./functions/deno.json"
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm run fn:test && npm run fn:check`
Expected: all PASS (5 new). If `requireUser` rejects the banned user's still-valid token on the retry test, the test accepts 401 — record which one happened in the report.

- [ ] **Step 5: Commit**

```bash
git add supabase && git commit -m "feat(fn): self-service account deletion that keeps the legal trail"
```

---
### Task 11: Configuration, documentation and full verification

**Files:**
- Create: `supabase/functions/.env.example`
- Modify: `README.md`, `supabase/config.toml` (check only), `docs/superpowers/notes/` (new handoff note)
- Outside the repo (with the user's consent, per their global instructions): `~/Desktop/VSC Settings/GBR/{.env.example,README.md}`, `~/Desktop/VSC Settings/PROJECTS.md`

**Interfaces:**
- Consumes: every env var read by an `index.ts` in Tasks 2–10 and `mailerFromEnv()`.
- Produces: `supabase/functions/.env.example` (every key, empty values); README section "Edge Functions"; `docs/superpowers/notes/2026-10-04-edge-functions-handoff.md` for Plan 3.

- [ ] **Step 1: Check function config** — every function has exactly one block in `supabase/config.toml`:

```bash
grep -A3 '^\[functions\.' supabase/config.toml
```

Expected, in any order: `witness-invite` (true), `witness-confirm` (false), `evidence-finalize` (true), `precheck` (true), `payment-create-checkout` (true), `stripe-webhook` (false), `decide` (true, with `static_files`), `certificate-url` (false), `verify` (false), `notify` (false), `account-delete` (true) — the value in brackets is `verify_jwt`; each has `import_map = "./functions/deno.json"`. Fix anything missing or duplicated.

- [ ] **Step 2: `.env.example`** — `supabase/functions/.env.example`:

```bash
# Edge Function secrets. Local: copy to supabase/functions/.env (git-ignored) and run `npm run fn:serve`.
# Production: `supabase secrets set --env-file supabase/functions/.env` against the hosted project.
# SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are injected by the runtime.

# Public base URL of the app/web (witness links /witness/{token}, certificate QR /r/{record_id})
APP_LINK_BASE=

# E-mail (Resend). Empty RESEND_API_KEY = e-mails are printed to the function log.
RESEND_API_KEY=
EMAIL_FROM=

# Stripe
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
CHECKOUT_SUCCESS_URL=
CHECKOUT_CANCEL_URL=

# Certificate signing (Ed25519, base64). Generate with `npm run cert:keys`.
# CERT_PUBLIC_KEY is not read by any function; publish it so anyone can check certificate signatures.
CERT_SIGNING_KEY=
CERT_PUBLIC_KEY=
```

Check that every `requireEnv("…")` / `Deno.env.get("…")` in `supabase/functions/**/*.ts` is listed:

```bash
grep -rhoE '(requireEnv|Deno\.env\.get)\("[A-Z_]+"\)' supabase/functions --include=*.ts | sort -u
```

Expected: only the keys above plus `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.

- [ ] **Step 3: README** — append to `README.md`:

````markdown
## Edge Functions

Deno functions in `supabase/functions/<name>/` (`handler.ts` = logic with injected deps, `index.ts` = wiring). Shared code: `supabase/functions/_shared/`.

| Function | Caller | Purpose |
|---|---|---|
| `precheck` | applicant | readiness check (`dry_run`) and submission (`submit`) |
| `evidence-finalize` | applicant | validates an uploaded file, re-hashes it (≤ 200 MiB), registers the version |
| `payment-create-checkout` | applicant | Stripe Checkout session for the server-side fee |
| `stripe-webhook` | Stripe | signature-checked, idempotent payment updates |
| `witness-invite` | applicant | e-mails a personal 14-day link |
| `witness-confirm` | witness (public) | shows invite details, records the statement |
| `decide` | super admin (MFA) | approve/reject; on approve: Record ID, signed PDF certificate, `certified` |
| `certificate-url` | public | short-lived download URL of a published certificate |
| `verify` | public | registry lookup by Record ID, certificate number or holder name |
| `notify` | database trigger | e-mails new notifications once, in the user's language |
| `account-delete` | applicant | self-service account deletion (see below) |

### Local setup

```bash
cp supabase/functions/.env.example supabase/functions/.env   # fill in test values
npm run cert:keys        # paste CERT_SIGNING_KEY / CERT_PUBLIC_KEY into .env
npm run fn:serve         # serves all functions on http://127.0.0.1:54321/functions/v1/<name>
npm run db:secrets       # optional: lets the notifications trigger call the local notify function
```

Stripe webhooks locally: `stripe listen --forward-to http://127.0.0.1:54321/functions/v1/stripe-webhook` and put the printed `whsec_…` into `STRIPE_WEBHOOK_SECRET`.

### Tests

```bash
supabase start && npm run db:reset
npm run fn:test          # unit + integration tests against the local stack (Stripe and e-mail are faked)
npm run fn:check         # type check
npm run db:reset && npm run db:test   # pgTAP; reset first, function tests leave rows behind
```

### Production

1. `supabase secrets set --env-file supabase/functions/.env` (live Stripe keys, Resend key, signing key, `APP_LINK_BASE`).
2. `supabase functions deploy` (deploys every function with its `config.toml` settings).
3. Vault (Studio → Vault): `notify_url` = `https://<project-ref>.supabase.co/functions/v1/notify`, `service_role_key` = the project's service-role key — the same value the functions receive as `SUPABASE_SERVICE_ROLE_KEY`.
4. Stripe dashboard webhook → `…/functions/v1/stripe-webhook`, events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`.
5. Publish `CERT_PUBLIC_KEY` (e.g. on the Verify page) so certificate signatures can be checked independently.

### Account deletion — what is kept and why

`account-delete` removes never-submitted drafts (with their files) and the notification inbox, clears the profile (`full_name`, `phone`, `country_code`), changes the login e-mail to `deleted-<id>@deleted.invalid`, bans the auth user and signs out every session. It deliberately keeps submitted applications and their evidence, payments, witness statements, organizations, published records and certificates (the holder name remains in the public registry) and the insert-only audit log, including earlier profile snapshots: they are the registry's legal and financial trail, and database foreign keys to `auth.users` prevent deleting the user row. The privacy policy must say this.
````

- [ ] **Step 4: Handoff note for Plan 3** — `docs/superpowers/notes/2026-10-04-edge-functions-handoff.md`:

```markdown
# Edge Functions — handoff notes for Plan 3 (mobile app)

All functions live under `supabase/functions/`; contracts are in Plan 2 (`docs/superpowers/plans/2026-10-04-gbr-02-edge-functions.md`, "Interfaces" of each task). Error bodies are always `{ "error": "<CODE>", "message": "..." }`; map codes, not messages, to UI text.

## The app must

- Evidence: upload with TUS to `evidence/{application_id}/{evidence_file_id}/{uuid}-{file_name}`, compute SHA-256 on the device, then call `evidence-finalize`. Show `HASH_MISMATCH`, `UNSUPPORTED_MEDIA_TYPE`, `FILE_TOO_LARGE`, `EVIDENCE_LOCKED`.
- Wizard step 13: call `precheck` with `dry_run` to render the checklist (`items[].step` = wizard step to jump to); `submit` only when `ready`. `duplicates` is a warning, not a blocker.
- Payment: `payment-create-checkout` → open `url` in an in-app browser; return deep links are `CHECKOUT_SUCCESS_URL` / `CHECKOUT_CANCEL_URL`. The payment is confirmed only by the webhook: poll `payments` or wait for the `payment_received` notification.
- Witnesses: `witness-invite` per witness (3 per witness per day). The `/witness/{token}` deep link opens a public screen that calls `witness-confirm` (GET details, POST statement).
- Registry: `verify?q=` for search and for QR scans of `/r/{record_id}`; `certificate-url?record_id=` for the PDF (URL valid 5 minutes — fetch it on tap, never cache it).
- Profile & Security: account deletion calls `account-delete` with `{ "confirm": "DELETE" }` after an explicit confirmation screen, then signs out locally.
- Temporary expert mode: approval and rejection go through `decide` (super admin with MFA only).

## Still deferred

- Only `status_changed` and `payment_received` are e-mailed; the other TZ §25 events need templates.
- `kk` and `tr` e-mails fall back to English.
- Holder-name search does not escape `%`/`_` (from Plan 1).
```

- [ ] **Step 5: Full verification**

```bash
supabase stop && supabase start
npm run db:reset && npm run db:test
npm run db:reset && npm run fn:test
npm run fn:check
supabase db lint
```

Expected: pgTAP files 01–12 `All tests successful.`; every Deno test passes (report the total count); type check clean; lint reports no errors. Paste the summary lines into the task report. If anything fails, fix it (use superpowers:systematic-debugging) before Step 6.

- [ ] **Step 6: Commit**

```bash
git add README.md supabase docs/superpowers/notes && git commit -m "docs(fn): env template, README and handoff for the mobile app"
```

- [ ] **Step 7: Central settings copy (ask the user first)**

Ask the user whether to copy the templates to `~/Desktop/VSC Settings/GBR/`. On yes:

```bash
grep -E '=[^[:space:]]' supabase/functions/.env.example && echo "STOP: values present" || echo "template is empty"
mkdir -p ~/Desktop/"VSC Settings"/GBR
cp supabase/functions/.env.example ~/Desktop/"VSC Settings"/GBR/.env.example
cp README.md ~/Desktop/"VSC Settings"/GBR/README.md
```

Expected: `template is empty` before copying. Then update the `## GBR` section of `~/Desktop/VSC Settings/PROJECTS.md`: status "план 2 (Edge Functions) готов — 11 функций, тесты `npm run fn:test`; шаблон секретов — `VSC Settings/GBR/.env.example`; следующий — план 3 (мобильное приложение)". Never copy `supabase/functions/.env`.
