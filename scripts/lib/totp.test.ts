import { assertEquals } from "@std/assert";
import { totp } from "./totp.ts";

// RFC 6238 appendix B, SHA-1, T = 59 s → 94287082; the last 6 digits are the 6-digit code
Deno.test("totp matches the RFC 6238 test vector", async () => {
  assertEquals(await totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000), "287082");
});

Deno.test("totp ignores spaces and lower case in the key", async () => {
  assertEquals(await totp("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", 59_000), "287082");
});
