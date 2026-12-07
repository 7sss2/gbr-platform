import { assertEquals } from "jsr:@std/assert";

const HEAVY = /sharp|turndown/;

Deno.test("import-only packages stay out of the functions' config and lock file", () => {
  // Every function bundle carries these files, and the platform refuses a bundle over 20 MB.
  assertEquals(HEAVY.test(Deno.readTextFileSync("supabase/functions/deno.json")), false);
  assertEquals(HEAVY.test(Deno.readTextFileSync("supabase/functions/deno.lock")), false);
});
