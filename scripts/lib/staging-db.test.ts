import { assertEquals, assertThrows } from "@std/assert";
import { stagingDbUrl } from "./staging-db.ts";

const REF = "abcdefghijklmnopqrst";
const POOLER = `postgresql://postgres.${REF}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres`;

Deno.test("the connection requires TLS (the service-role key travels over it)", () => {
  assertEquals(new URL(stagingDbUrl(POOLER, REF, "pw")).searchParams.get("sslmode"), "require");
});

Deno.test("the password is inserted URL-encoded", () => {
  const u = new URL(stagingDbUrl(`${POOLER}\n`, REF, "p@ss/word"));
  assertEquals(decodeURIComponent(u.password), "p@ss/word");
  assertEquals(u.host, "aws-0-eu-central-1.pooler.supabase.com:6543");
});

Deno.test("a URL for another project is refused", () => {
  assertThrows(() => stagingDbUrl(POOLER, "zzzzzzzzzzzzzzzzzzzz", "pw"), Error, "not for project");
});
