import { assertEquals } from "@std/assert";
import { makeHandler } from "../site-rebuild/handler.ts";
import { call, createTestUser, localDeps, signInAal2, superAdmin } from "./helpers.ts";

const REPO = "owner/gbr-site";
const TOKEN = "dispatch-token";
const DISPATCH_URL = "https://api.github.com/repos/owner/gbr-site/actions/workflows/deploy.yml/dispatches";

function fakeFetch(status = 204) {
  const calls: { url: string; method: string; headers: Headers; body: unknown }[] = [];
  const fn = ((input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    return Promise.resolve(new Response(status === 204 ? null : "{}", { status }));
  }) as typeof fetch;
  return { fn, calls };
}

async function setup(opts: { repo?: string; token?: string; status?: number } = {}) {
  const d = await localDeps();
  const f = fakeFetch(opts.status);
  const handler = makeHandler({ ...d, siteRepo: opts.repo ?? REPO, dispatchToken: opts.token ?? TOKEN, fetch: f.fn });
  return { d, f, handler, admin: await superAdmin(d) };
}

Deno.test("only a super admin with MFA triggers a rebuild", async () => {
  const s = await setup();
  const plain = await createTestUser(s.d);
  const plainJwt = await signInAal2(s.d, plain.email, plain.password);
  assertEquals((await call(s.handler, "site-rebuild", { jwt: plainJwt })).status, 403);
  assertEquals((await call(s.handler, "site-rebuild", {})).status, 401);
  assertEquals(s.f.calls.length, 0);
});

Deno.test("a super admin dispatches the deploy workflow exactly once", async () => {
  const s = await setup();
  const r = await call(s.handler, "site-rebuild", { jwt: s.admin.jwt });
  assertEquals(r.status, 200);
  assertEquals(r.body.ok, true);
  assertEquals(s.f.calls.length, 1);
  const [sent] = s.f.calls;
  assertEquals(sent.url, DISPATCH_URL);
  assertEquals(sent.method, "POST");
  assertEquals(sent.body, { ref: "main" });
  assertEquals(sent.headers.get("authorization"), `Bearer ${TOKEN}`);
  assertEquals(sent.headers.get("accept"), "application/vnd.github+json");
  assertEquals(sent.headers.get("x-github-api-version"), "2022-11-28");
  assertEquals(typeof sent.headers.get("user-agent"), "string");
});

Deno.test("an empty repository or token is SITE_HOOK_NOT_CONFIGURED (503)", async () => {
  for (const missing of [{ repo: "" }, { token: "" }]) {
    const s = await setup(missing);
    const r = await call(s.handler, "site-rebuild", { jwt: s.admin.jwt });
    assertEquals(r.status, 503);
    assertEquals(r.body.error, "SITE_HOOK_NOT_CONFIGURED");
    assertEquals(s.f.calls.length, 0);
  }
});

Deno.test("a refused dispatch is 502 SITE_HOOK_FAILED", async () => {
  const s = await setup({ status: 401 });
  const r = await call(s.handler, "site-rebuild", { jwt: s.admin.jwt });
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "SITE_HOOK_FAILED");
});

Deno.test("an unreachable GitHub is 502 SITE_HOOK_FAILED", async () => {
  const d = await localDeps();
  const handler = makeHandler({ ...d, siteRepo: REPO, dispatchToken: TOKEN, fetch: (() => Promise.reject(new Error("down"))) as typeof fetch });
  const admin = await superAdmin(d);
  const r = await call(handler, "site-rebuild", { jwt: admin.jwt });
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "SITE_HOOK_FAILED");
});

Deno.test("the 31st request in an hour is rate limited", async () => {
  const s = await setup();
  for (let i = 0; i < 30; i++) assertEquals((await call(s.handler, "site-rebuild", { jwt: s.admin.jwt })).status, 200);
  assertEquals((await call(s.handler, "site-rebuild", { jwt: s.admin.jwt })).status, 429);
});
