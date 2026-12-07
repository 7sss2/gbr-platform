// One-time setup of the hosted STAGING project (docs/staging.md). Run by a person, not by CI:
//   npm run staging:bootstrap
// Needs env SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, SUPABASE_DB_PASSWORD, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
// (optional SUPABASE_DB_URL = Session pooler URI) and supabase/functions/.env.staging. Safe to re-run.
import { createClient } from "@supabase/supabase-js";
import postgres from "npm:postgres@3.4.9";
import { type ApiKey, vaultServiceKey } from "./lib/api-keys.ts";
import { stagingDbUrl } from "./lib/staging-db.ts";
import { parseEnvFile, secretsEnvFile, stagingEnvProblems, stagingEnvWarnings } from "./lib/staging-env.ts";
import { readHidden } from "./lib/read-hidden.ts";
import { ensureSuperAdmin } from "./lib/super-admin.ts";

const ENV_FILE = "supabase/functions/.env.staging";
const PAGES_PROJECT = "gbr-staging";
const WRANGLER = "wrangler@4.145.0"; // same version as in .github/workflows/ci.yml
const REQUIRED_ENV = [
  "SUPABASE_ACCESS_TOKEN",
  "SUPABASE_PROJECT_REF",
  "SUPABASE_DB_PASSWORD",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
];

function fail(msg: string): never {
  console.error(`\n✗ ${msg}`);
  Deno.exit(1);
}

async function run(cmd: string, args: string[], opts: { capture?: boolean } = {}): Promise<string> {
  console.log(`$ ${cmd} ${args.join(" ")}`); // never put a secret in args: the CLI reads them from the environment
  const out = await new Deno.Command(cmd, { args, stdout: opts.capture ? "piped" : "inherit", stderr: "inherit" })
    .output();
  if (!out.success) fail(`${cmd} ${args.slice(0, 2).join(" ")} failed (exit ${out.code})`);
  return opts.capture ? new TextDecoder().decode(out.stdout) : "";
}

async function dbUrl(ref: string, password: string): Promise<string> {
  const raw = Deno.env.get("SUPABASE_DB_URL") ??
    await Deno.readTextFile("supabase/.temp/pooler-url").catch(() =>
      fail("no supabase/.temp/pooler-url after `supabase link`; set SUPABASE_DB_URL to the Session pooler URI (Dashboard → Connect)")
    );
  try {
    return stagingDbUrl(raw, ref, password);
  } catch (e) {
    fail((e as Error).message);
  }
}

async function apiKeys(ref: string): Promise<ApiKey[]> {
  const out = await run("supabase", ["projects", "api-keys", "--project-ref", ref, "--reveal", "-o", "json"], {
    capture: true,
  });
  return JSON.parse(out) as ApiKey[];
}

async function setVaultSecrets(ref: string, dbPassword: string, serviceKey: string): Promise<void> {
  // the notifications trigger calls the hosted notify function, the daily retention job the retention function
  // (same SQL as scripts/local-secrets.sh)
  const sql = postgres(await dbUrl(ref, dbPassword), { prepare: false, max: 1 });
  try {
    await sql`delete from vault.secrets where name in ('notify_url', 'retention_url', 'service_role_key')`;
    await sql`select vault.create_secret(${`https://${ref}.supabase.co/functions/v1/notify`}, 'notify_url')`;
    await sql`select vault.create_secret(${`https://${ref}.supabase.co/functions/v1/retention`}, 'retention_url')`;
    await sql`select vault.create_secret(${serviceKey}, 'service_role_key')`;
  } finally {
    await sql.end();
  }
  console.log("✓ Vault secrets set");
}

async function ensurePagesProject(): Promise<void> {
  const list = await run("npx", ["--yes", WRANGLER, "pages", "project", "list"], { capture: true });
  if (list.includes(PAGES_PROJECT)) {
    console.log(`✓ Pages project ${PAGES_PROJECT} exists`);
    return;
  }
  await run("npx", ["--yes", WRANGLER, "pages", "project", "create", PAGES_PROJECT, "--production-branch", "main"]);
}

// 0. inputs — nothing runs until they are complete
const missingEnv = REQUIRED_ENV.filter((k) => !Deno.env.get(k));
if (missingEnv.length) fail(`missing environment variables: ${missingEnv.join(", ")}`);
const ref = Deno.env.get("SUPABASE_PROJECT_REF")!;
const dbPassword = Deno.env.get("SUPABASE_DB_PASSWORD")!;
const envText = await Deno.readTextFile(ENV_FILE).catch(() => fail(`${ENV_FILE} not found; copy it from ${ENV_FILE}.example`));
const secrets = parseEnvFile(envText);
const problems = stagingEnvProblems(secrets);
if (problems.length) fail(`${ENV_FILE}:\n  ${problems.join("\n  ")}`);
for (const w of stagingEnvWarnings(secrets)) console.warn(`warning: ${ENV_FILE}: ${w}`);

// 1. schema and reference data (the CLI records the seed and does not apply it twice)
// SUPABASE_DB_PASSWORD is read by the CLI from the environment
await run("supabase", ["link", "--project-ref", ref]);
await run("supabase", ["db", "push", "--include-seed", "--yes"]);

// 2. Vault, function secrets, functions
const keys = await apiKeys(ref);
const serviceKey = keys.find((k) => k.name === "service_role")?.api_key ??
  fail("no legacy service_role key: enable legacy API keys in Dashboard → Settings → API Keys");
let vaultKey = "";
try {
  vaultKey = vaultServiceKey(keys);
} catch (e) {
  fail((e as Error).message);
}
await setVaultSecrets(ref, dbPassword, vaultKey);
const secretsFile = await Deno.makeTempFile({ suffix: ".env" });
try {
  await Deno.writeTextFile(secretsFile, secretsEnvFile(secrets), { mode: 0o600 });
  await run("supabase", ["secrets", "set", "--env-file", secretsFile, "--project-ref", ref]);
} finally {
  await Deno.remove(secretsFile);
}
await run("supabase", ["functions", "deploy", "--project-ref", ref]);

// 3. Cloudflare Pages project (the first web deploy comes from CI)
await ensurePagesProject();

// 4. first super admin, typed by the person running this script
const email = prompt("Super admin e-mail:")?.trim() ?? "";
const password = await readHidden("Super admin password (min 12 characters, not shown): ").catch((e: Error) => fail(e.message));
const svc = createClient(`https://${ref}.supabase.co`, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const admin = await ensureSuperAdmin(svc, email, password).catch((e: Error) => fail(e.message));
console.log(`✓ super admin ${admin.created ? "created" : "already existed"}; enrol MFA at the first portal sign-in`);
console.log("\nDone. Deploy: GitHub → Actions → CI → Run workflow (branch main).");
