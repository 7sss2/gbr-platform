import { assert, assertEquals, assertMatch } from "@std/assert";
import { clientIp, fromDbError, isUuid } from "../_shared/http.ts";
import { randomToken, sha256Hex, sha256HexStream, timingSafeEqual } from "../_shared/crypto.ts";
import { requireUser } from "../_shared/auth.ts";
import { createTestUser, localDeps, signInAal2, totp } from "./helpers.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";
import { serviceClient } from "../_shared/clients.ts";

Deno.test("fromDbError maps SQL raise messages", () => {
  assertEquals(fromDbError({ message: "TRANSITION_NOT_ALLOWED" }).status, 409);
  assertEquals(fromDbError({ message: "INVITE_INVALID" }).status, 410);
  assertEquals(fromDbError({ code: "42501", message: "permission denied" }).code, "FORBIDDEN");
  assertEquals(fromDbError({ code: "23505", message: "dup" }).status, 409);
  assertEquals(fromDbError({ message: "boom" }).status, 500);
});

Deno.test("fromDbError maps CONSENT_REQUIRED to 403", () => {
  const e = fromDbError({ code: "P0001", message: "CONSENT_REQUIRED" });
  assertEquals(e.status, 403);
  assertEquals(e.code, "CONSENT_REQUIRED");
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

Deno.test("timingSafeEqual", () => {
  assert(timingSafeEqual("Bearer abc", "Bearer abc"));
  assert(!timingSafeEqual("Bearer abc", "Bearer abd"));
  assert(!timingSafeEqual("Bearer abc", "Bearer abcd"));
  assert(!timingSafeEqual("", "x"));
});

const reqWith = (headers: Record<string, string>) => new Request("http://x/", { headers });

Deno.test("clientIp accepts valid IPv4 and IPv6", () => {
  assertEquals(clientIp(reqWith({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" })), "203.0.113.7");
  assertEquals(clientIp(reqWith({ "x-forwarded-for": "2001:db8::1" })), "2001:db8::1");
  assertEquals(clientIp(reqWith({ "x-forwarded-for": "::ffff:192.0.2.1" })), "::ffff:192.0.2.1");
});

Deno.test("clientIp drops junk values", () => {
  for (const bad of ["test-abc", "999.1.1.1", "1.2.3", "1.2.3.4.5", "::1::2", "2001:db8:::1", "12345::1", "", "01.2.3.4"]) {
    assertEquals(clientIp(reqWith({ "x-forwarded-for": bad })), null, bad);
  }
  assertEquals(clientIp(reqWith({})), null);
});

Deno.test("clientIp header precedence", () => {
  const all = { "cf-connecting-ip": "198.51.100.1", "x-real-ip": "198.51.100.2", "x-forwarded-for": "198.51.100.3" };
  assertEquals(clientIp(reqWith(all)), "198.51.100.1");
  assertEquals(clientIp(reqWith({ "x-real-ip": "198.51.100.2", "x-forwarded-for": "198.51.100.3" })), "198.51.100.2");
  assertEquals(clientIp(reqWith({ "cf-connecting-ip": "junk", "x-forwarded-for": "198.51.100.3" })), null);
});

Deno.test("fromDbError hides unknown database errors and ignores prototype keys", () => {
  const e = fromDbError({ code: "XX000", message: 'relation "secret" does not exist' });
  assertEquals(e.status, 500);
  assertEquals(e.code, "INTERNAL");
  assertEquals(e.message, "Unexpected error");
  assertEquals(fromDbError({ message: "constructor" }).code, "INTERNAL");
});
