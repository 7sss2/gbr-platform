// DEMO ONLY, local stack. Idempotent: creates the demo admin (password + enrolled TOTP), a demo applicant and
// the Control Center demo data. TOTP secrets go to supabase/demo/.staff-totp.json (git-ignored).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { localSupabase } from "./lib/local.ts";
import { totp } from "./lib/totp.ts";

const PASSWORD = "gbr-demo-staff";
const SECRETS = new URL("../supabase/demo/.staff-totp.json", import.meta.url);
const STAFF = [
  { email: "admin@demo.gbr.test", name: "Demo Super Admin", roles: ["super_admin"] },
] as const;
const APPLICANT = { email: "applicant@demo.gbr.test", name: "Demo Applicant" };

const env = await localSupabase();
const svc = createClient(env.url, env.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function ensureUser(email: string, name: string): Promise<string> {
  const { data, error } = await svc.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw error;
  const found = data.users.find((u) => u.email === email);
  if (found) return found.id;
  const created = await svc.auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: name, locale: "ru" },
  });
  if (created.error) throw created.error;
  return created.data.user.id;
}

async function readSecrets(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await Deno.readTextFile(SECRETS));
  } catch {
    return {};
  }
}

async function ensureTotp(userId: string, email: string, secrets: Record<string, string>): Promise<void> {
  const user = createClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const signIn = await user.auth.signInWithPassword({ email, password: PASSWORD });
  if (signIn.error) throw signIn.error;
  const factors = await user.auth.mfa.listFactors();
  if (factors.error) throw factors.error;
  const verified = factors.data.all.find((f) => f.factor_type === "totp" && f.status === "verified");
  if (verified && secrets[email]) return;
  // a factor whose secret we no longer know is useless for the demo: replace it
  for (const f of factors.data.all) {
    const del = await svc.auth.admin.mfa.deleteFactor({ id: f.id, userId });
    if (del.error) throw del.error;
  }
  const enrolled = await user.auth.mfa.enroll({ factorType: "totp", friendlyName: `GBR demo ${Date.now()}` });
  if (enrolled.error) throw enrolled.error;
  const code = await totp(enrolled.data.totp.secret);
  const ok = await user.auth.mfa.challengeAndVerify({ factorId: enrolled.data.id, code });
  if (ok.error) throw ok.error;
  secrets[email] = enrolled.data.totp.secret;
}

async function main(client: SupabaseClient) {
  const secrets = await readSecrets();
  for (const s of STAFF) {
    const id = await ensureUser(s.email, s.name);
    const roles = await client.from("staff_roles").upsert(s.roles.map((role) => ({ user_id: id, role })), { onConflict: "user_id,role", ignoreDuplicates: true });
    if (roles.error) throw roles.error;
    await ensureTotp(id, s.email, secrets);
  }
  await Deno.mkdir(new URL(".", SECRETS), { recursive: true });
  await Deno.writeTextFile(SECRETS, JSON.stringify(secrets, null, 2) + "\n");

  await ensureUser(APPLICANT.email, APPLICANT.name);
  // Control Center demo: a switched-off category and a draft rules version to publish
  const RETIRED = "20000000-0000-0000-0000-0000000000f1";
  {
    const { error } = await svc.from("record_categories").upsert({
      id: RETIRED, slug: "demo-retired",
      name: { en: "Retired demo category", ru: "Выключенная демо-категория" },
      description: { en: "Switched off: not offered to applicants.", ru: "Выключена: заявителям не показывается." },
      fee_individual: 10000, fee_organization: 30000, currency: "USD", min_witnesses: 0, active: false,
    }, { onConflict: "id" });
    if (error) throw error;
  }
  {
    const { data, error } = await svc.from("rule_versions").select("id").eq("version", "1.1").maybeSingle();
    if (error) throw error;
    if (!data) {
      const ins = await svc.from("rule_versions").insert({
        version: "1.1",
        body: { en: "GBR Rules v1.1 — demo draft. Publish it from the Control Center.", ru: "Правила GBR v1.1 — демо-черновик. Опубликуйте его в Control Center." },
      });
      if (ins.error) throw ins.error;
    }
  }

  console.log(`Demo staff (password: ${PASSWORD}) — current code: npm run demo:totp -- <email>`);
  for (const s of STAFF) console.log(`  ${s.email.padEnd(28)} ${s.roles.join(", ")}`);
}

await main(svc);
