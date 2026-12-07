import { assertEquals, assertRejects } from "@std/assert";
import { createClient } from "@supabase/supabase-js";
import { localSupabase } from "./local.ts";
import { ensureSuperAdmin } from "./super-admin.ts";

const env = await localSupabase();
const plain = { auth: { persistSession: false, autoRefreshToken: false } };
const svc = createClient(env.url, env.serviceKey, plain);
const PASSWORD = "Bootstrap-Pass-123!";

async function roles(userId: string): Promise<string[]> {
  const { data, error } = await svc.from("staff_roles").select("role").eq("user_id", userId);
  if (error) throw error;
  return data.map((r) => r.role as string).sort();
}

Deno.test("creates a confirmed user with the super_admin role", async () => {
  const email = `sa-${crypto.randomUUID()}@test.local`;
  const out = await ensureSuperAdmin(svc, email, PASSWORD);
  try {
    assertEquals(out.created, true);
    assertEquals(await roles(out.userId), ["super_admin"]);
    const { data } = await svc.auth.admin.getUserById(out.userId);
    assertEquals(Boolean(data.user?.email_confirmed_at), true);
  } finally {
    await svc.auth.admin.deleteUser(out.userId);
  }
});

Deno.test("reuses an existing user by e-mail in any letter case and adds the role once", async () => {
  const email = `sa-${crypto.randomUUID()}@test.local`;
  const first = await ensureSuperAdmin(svc, email, PASSWORD);
  try {
    const again = await ensureSuperAdmin(svc, email.toUpperCase(), "Another-Pass-456!");
    assertEquals(again, { userId: first.userId, created: false });
    assertEquals(await roles(first.userId), ["super_admin"]);
    const signIn = await createClient(env.url, env.anonKey, plain).auth.signInWithPassword({ email, password: PASSWORD });
    assertEquals(signIn.error, null); // the password of an existing user is not changed
  } finally {
    await svc.auth.admin.deleteUser(first.userId);
  }
});

Deno.test("refuses a malformed e-mail or a short password", async () => {
  await assertRejects(() => ensureSuperAdmin(svc, "not-an-email", PASSWORD), Error, "e-mail");
  await assertRejects(() => ensureSuperAdmin(svc, "a@b.test", "short"), Error, "at least 12");
});
