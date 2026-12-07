import { assertEquals } from "@std/assert";
import { parseEnvFile, REQUIRED_STAGING_SECRETS, secretsEnvFile, stagingEnvProblems, stagingEnvWarnings } from "./staging-env.ts";

const valid = (): Record<string, string> => ({
  APP_LINK_BASE: "https://gbr-staging.pages.dev",
  PORTAL_URL: "https://gbr-staging.pages.dev",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  CHECKOUT_SUCCESS_URL: "https://gbr-staging.pages.dev/pay/success",
  CHECKOUT_CANCEL_URL: "https://gbr-staging.pages.dev/pay/cancel",
  CERT_SIGNING_KEY: "MC4CAQAwBQYDK2VwBCIEIA==",
  REQUESTS_INBOX_EMAIL: "requests@gbr.example",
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
  const { CERT_SIGNING_KEY: _dropped, ...rest } = valid();
  const env = { ...rest, APP_LINK_BASE: "   " };
  assertEquals(stagingEnvProblems(env), ["APP_LINK_BASE is empty", "CERT_SIGNING_KEY is empty"]);
});

Deno.test("link bases must be bare https origins", () => {
  const env = { ...valid(), APP_LINK_BASE: "http://gbr-staging.pages.dev", PORTAL_URL: "https://gbr-staging.pages.dev/app/" };
  assertEquals(stagingEnvProblems(env), [
    "APP_LINK_BASE must be an https origin without a path, e.g. https://gbr-staging.pages.dev",
    "PORTAL_URL must be an https origin without a path, e.g. https://gbr-staging.pages.dev",
  ]);
});

Deno.test("Stripe keys are optional, but a live key is refused on staging", () => {
  assertEquals(stagingEnvProblems({ ...valid(), STRIPE_SECRET_KEY: "" }), []);
  assertEquals(stagingEnvProblems({ ...valid(), STRIPE_SECRET_KEY: "sk_live_x" }), [
    "STRIPE_SECRET_KEY must be a test-mode key (sk_test_…) on staging",
  ]);
});

Deno.test("the required list matches the spec", () => {
  assertEquals([...REQUIRED_STAGING_SECRETS], [
    "APP_LINK_BASE", "PORTAL_URL", "CERT_SIGNING_KEY",
  ]);
});

Deno.test("a Resend key needs EMAIL_FROM (the mailer requires it at function boot)", () => {
  assertEquals(stagingEnvProblems({ ...valid(), RESEND_API_KEY: "re_x", EMAIL_FROM: " " }), [
    "EMAIL_FROM is required when RESEND_API_KEY is set",
  ]);
  assertEquals(stagingEnvProblems({ ...valid(), RESEND_API_KEY: "", EMAIL_FROM: "" }), []);
});

Deno.test("secretsEnvFile keeps only non-empty values, one KEY=VALUE per line", () => {
  assertEquals(secretsEnvFile({ A: "1==", B: "", C: "  ", D: "x" }), "A=1==\nD=x\n");
});

Deno.test("an empty REQUESTS_INBOX_EMAIL is a warning, not a problem", () => {
  assertEquals(stagingEnvWarnings(valid()), []);
  for (const env of [{ ...valid(), REQUESTS_INBOX_EMAIL: "  " }, (({ REQUESTS_INBOX_EMAIL: _x, ...rest }) => rest)(valid())]) {
    assertEquals(stagingEnvWarnings(env), [
      "REQUESTS_INBOX_EMAIL is empty: new record requests will not be e-mailed to the staff inbox",
    ]);
    assertEquals(stagingEnvProblems(env), []);
  }
});

Deno.test("CERT_LINK_BASE may be empty, but when set it must be a bare https origin", () => {
  assertEquals(stagingEnvProblems({ ...valid(), CERT_LINK_BASE: "" }), []);
  assertEquals(stagingEnvProblems({ ...valid(), CERT_LINK_BASE: "https://gbr-site.pages.dev" }), []);
  assertEquals(stagingEnvProblems({ ...valid(), CERT_LINK_BASE: "https://gbr-site.pages.dev/en" }), [
    "CERT_LINK_BASE must be an https origin without a path, e.g. https://gbr-staging.pages.dev",
  ]);
});
