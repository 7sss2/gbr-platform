// Creates (or reuses) the first super admin on a self-hosted environment (production, docs/kz-infra.md).
// Run by a person: the e-mail and password are typed in the terminal and never stored or printed.
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… deno run --allow-all --config supabase/functions/deno.json scripts/super-admin.ts
import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "../supabase/functions/_shared/env.ts";
import { readHidden } from "./lib/read-hidden.ts";
import { ensureSuperAdmin } from "./lib/super-admin.ts";

try {
  const svc = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let email = "";
  while (!email) email = prompt("Super admin e-mail:")?.trim() ?? ""; // an empty line is a stray Enter: ask again
  const password = await readHidden("Super admin password (min 12 characters, not shown): ");
  const admin = await ensureSuperAdmin(svc, email, password);
  console.log(`✓ super admin ${admin.created ? "created" : "already existed (password unchanged)"}`);
  console.log("Next: sign in at the portal, accept the privacy consent and enrol MFA (authenticator app).");
} catch (e) {
  console.error(`✗ ${e instanceof Error ? e.message : e}`);
  Deno.exit(1);
}
