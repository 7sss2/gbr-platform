import { assertEquals } from "@std/assert";
import { type FetchFn, runSmoke } from "./smoke.ts";

const T = { portalUrl: "https://p.example", supabaseUrl: "https://ref.supabase.co", anonKey: "anon" };
const INDEX = "<!doctype html><div id=root></div>";
const HEADERS = { "x-frame-options": "DENY", "referrer-policy": "no-referrer", "content-type": "text/html" };
const VERIFY_URL = "https://ref.supabase.co/functions/v1/verify?q=GBR-SMOKE-NOT-A-RECORD";

type Call = [string, RequestInit | undefined];

function fakeFetch(overrides: Record<string, () => Response> = {}): { fn: FetchFn; seen: Call[] } {
  const seen: Call[] = [];
  const routes: Record<string, () => Response> = {
    "https://p.example/": () => new Response(INDEX, { headers: HEADERS }),
    "https://p.example/admin/records": () => new Response(INDEX, { headers: HEADERS }),
    [VERIFY_URL]: () => Response.json({ error: "RECORD_NOT_FOUND", message: "RECORD_NOT_FOUND" }, { status: 404 }),
    ...overrides,
  };
  const fn: FetchFn = (url, init) => {
    seen.push([url, init]);
    const route = routes[url];
    return Promise.resolve(route ? route() : new Response("no route", { status: 599 }));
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
  const f = fakeFetch({ [VERIFY_URL]: () => Response.json({ error: "INTERNAL" }, { status: 500 }) });
  assertEquals(await runSmoke(T, f.fn), ["verify returned 500 INTERNAL, expected 404 RECORD_NOT_FOUND"]);
});

Deno.test("a network error becomes a failure, not a crash", async () => {
  const fn: FetchFn = () => Promise.reject(new TypeError("connection refused"));
  assertEquals(await runSmoke(T, fn), [
    "portal / request failed: connection refused",
    "portal checks skipped",
    "verify request failed: connection refused",
  ]);
});
