/** Creates (or reuses) the first super admin of a fresh environment. MFA is enrolled at the first portal sign-in. */
import type { SupabaseClient } from "@supabase/supabase-js";

const MIN_PASSWORD = 12;
const PAGE = 1000;
const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

async function findUserId(svc: SupabaseClient, email: string): Promise<string | null> {
  for (let page = 1;; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: PAGE });
    if (error) throw new Error(`listing users failed: ${error.message}`);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit.id;
    if (data.users.length < PAGE) return null;
  }
}

async function createUser(svc: SupabaseClient, email: string, password: string): Promise<string> {
  const { data, error } = await svc.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: "GBR Super Admin", locale: "en" },
  });
  if (error || !data.user) throw new Error(`creating the user failed: ${error?.message ?? "no user returned"}`);
  return data.user.id;
}

export async function ensureSuperAdmin(
  svc: SupabaseClient,
  rawEmail: string,
  password: string,
): Promise<{ userId: string; created: boolean }> {
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_SHAPE.test(email)) throw new Error(`not a valid e-mail: ${rawEmail}`);
  if (password.length < MIN_PASSWORD) throw new Error(`password must be at least ${MIN_PASSWORD} characters`);

  const existing = await findUserId(svc, email);
  const userId = existing ?? await createUser(svc, email, password);

  const { error } = await svc.from("staff_roles")
    .upsert({ user_id: userId, role: "super_admin" }, { onConflict: "user_id,role", ignoreDuplicates: true });
  if (error) throw new Error(`granting super_admin failed: ${error.message}`);
  return { userId, created: existing === null };
}
