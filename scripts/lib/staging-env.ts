/** Parsing and checks for supabase/functions/.env.staging (function secrets of the staging project). */

export const REQUIRED_STAGING_SECRETS = [
  "APP_LINK_BASE",
  "PORTAL_URL",
  "CERT_SIGNING_KEY",
] as const;

// CERT_LINK_BASE is optional, but when set it has the same form.
const ORIGIN_KEYS = ["APP_LINK_BASE", "PORTAL_URL", "CERT_LINK_BASE"] as const;

function unquote(v: string): string {
  const quoted = v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0];
  return quoted ? v.slice(1, -1) : v;
}

/** KEY=VALUE lines; `#` comments and blank lines skipped; the value is everything after the first `=`. */
export function parseEnvFile(text: string): Record<string, string> {
  const entries = text.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), unquote(line.slice(i + 1).trim())] as const;
    });
  return Object.fromEntries(entries);
}

function isBareHttpsOrigin(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "https:" && u.pathname === "/" && !u.search && !u.hash && !v.endsWith("/");
  } catch {
    return false;
  }
}

/** Problems that must stop the bootstrap; empty when the file is usable. */
export function stagingEnvProblems(env: Record<string, string>): string[] {
  const value = (k: string) => (env[k] ?? "").trim();
  const empty = REQUIRED_STAGING_SECRETS
    .filter((k) => value(k) === "")
    .map((k) => `${k} is empty`);
  const origins = ORIGIN_KEYS
    .filter((k) => value(k) !== "" && !isBareHttpsOrigin(value(k)))
    .map((k) => `${k} must be an https origin without a path, e.g. https://gbr-staging.pages.dev`);
  const stripe = value("STRIPE_SECRET_KEY");
  const live = stripe !== "" && !stripe.startsWith("sk_test_")
    ? ["STRIPE_SECRET_KEY must be a test-mode key (sk_test_…) on staging"]
    : [];
  const emailFrom = value("RESEND_API_KEY") !== "" && value("EMAIL_FROM") === ""
    ? ["EMAIL_FROM is required when RESEND_API_KEY is set"]
    : [];
  return [...empty, ...origins, ...live, ...emailFrom];
}

/** Gaps that do not stop the bootstrap but should be fixed; printed as warnings. */
export function stagingEnvWarnings(env: Record<string, string>): string[] {
  const value = (k: string) => (env[k] ?? "").trim();
  return value("REQUESTS_INBOX_EMAIL") === ""
    ? ["REQUESTS_INBOX_EMAIL is empty: new record requests will not be e-mailed to the staff inbox"]
    : [];
}

/** The non-empty values as an env file for `supabase secrets set --env-file` (empty values are not sent). */
export function secretsEnvFile(env: Record<string, string>): string {
  return Object.entries(env)
    .filter(([, v]) => v.trim() !== "")
    .map(([k, v]) => `${k}=${v}\n`)
    .join("");
}
