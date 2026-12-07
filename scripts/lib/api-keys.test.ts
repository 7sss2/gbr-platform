import { assertEquals, assertThrows } from "@std/assert";
import { vaultServiceKey } from "./api-keys.ts";

const legacy = { name: "service_role", type: "legacy", api_key: "eyJ-legacy" };
const secret = { name: "default", type: "secret", api_key: "sb_secret_abc" };
const publishable = { name: "default", type: "publishable", api_key: "sb_publishable_abc" };

Deno.test("the secret key wins: hosted functions get it as SUPABASE_SERVICE_ROLE_KEY", () => {
  assertEquals(vaultServiceKey([legacy, publishable, secret]), "sb_secret_abc");
});

Deno.test("a project without the new keys falls back to the legacy service_role key", () => {
  assertEquals(vaultServiceKey([legacy, { name: "anon", type: "legacy", api_key: "eyJ-anon" }]), "eyJ-legacy");
});

Deno.test("no usable key is refused", () => {
  assertThrows(() => vaultServiceKey([publishable]), Error, "no secret");
});
