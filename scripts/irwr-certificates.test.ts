import { assertEquals } from "@std/assert";
import { needsBuild, parseForce } from "./irwr-certificates.ts";

Deno.test("--force is off unless asked for", () => {
  assertEquals(parseForce([]), false);
  assertEquals(parseForce(["--force"]), true);
});

Deno.test("an existing PDF is rebuilt only under --force; no certificate is never built", () => {
  assertEquals(needsBuild({ pdf_path: null }, false), true);
  assertEquals(needsBuild({ pdf_path: "a.pdf" }, false), false);
  assertEquals(needsBuild({ pdf_path: "a.pdf" }, true), true);
  assertEquals(needsBuild(null, true), false);
});
