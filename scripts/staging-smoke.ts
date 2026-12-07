// Post-deploy smoke checks: deno run --allow-net --config supabase/functions/deno.json scripts/staging-smoke.ts <portal-url> <supabase-url> <anon-key>
// Retries because Cloudflare serves a new deployment a few seconds after `wrangler pages deploy` returns.
import { runSmoke } from "./lib/smoke.ts";

const ATTEMPTS = 6;
const DELAY_MS = 10_000;

const [portalUrl, supabaseUrl, anonKey] = Deno.args;
if (!portalUrl || !supabaseUrl || !anonKey) {
  console.error("usage: staging-smoke.ts <portal-url> <supabase-url> <anon-key>");
  Deno.exit(2);
}

for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
  const failures = await runSmoke({ portalUrl, supabaseUrl, anonKey });
  if (failures.length === 0) {
    console.log(`smoke: all checks passed (attempt ${attempt})`);
    Deno.exit(0);
  }
  console.error(`smoke attempt ${attempt}/${ATTEMPTS}:\n  ${failures.join("\n  ")}`);
  if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, DELAY_MS));
}
Deno.exit(1);
