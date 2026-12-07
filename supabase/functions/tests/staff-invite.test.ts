import { assert, assertEquals, assertMatch } from "@std/assert";
import { createClient } from "@supabase/supabase-js";
import { makeHandler } from "../staff-invite/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import type { Mailer } from "../_shared/mailer.ts";
import { memoryMailer } from "./fakes.ts";
import { call, createTestUser, localDeps, makeStaff, superAdmin } from "./helpers.ts";

const PORTAL = "https://portal.example";

async function setup(mailer: Mailer = memoryMailer()) {
  const d = await localDeps();
  const admin = await superAdmin(d);
  return { d, admin, mailer, handler: makeHandler({ ...d, mailer, portalUrl: PORTAL }) };
}

const freshEmail = () => `invitee-${crypto.randomUUID()}@test.local`;

async function rolesOf(d: Awaited<ReturnType<typeof localDeps>>, userId: string): Promise<string[]> {
  const { data } = await serviceClient(d).from("staff_roles").select("role").eq("user_id", userId);
  return (data ?? []).map((r) => r.role).sort();
}

Deno.test("a new e-mail gets an account, the roles and a one-time link in the chosen language", async () => {
  const s = await setup();
  const mailer = s.mailer as ReturnType<typeof memoryMailer>;
  const email = freshEmail();
  const r = await call(s.handler, "staff-invite", {
    jwt: s.admin.jwt, body: { email: email.toUpperCase(), roles: ["super_admin"], locale: "ru" },
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "invited");
  assertEquals(await rolesOf(s.d, String(r.body.user_id)), ["super_admin"]);

  assertEquals(mailer.sent.length, 1);
  assertEquals(mailer.sent[0].to, email);
  assertEquals(mailer.sent[0].subject, "GBR: приглашение в панель администратора");
  const m = mailer.sent[0].text.match(/https:\/\/portal\.example\/welcome\?token_hash=([^&\s]+)&type=invite/);
  assert(m, "the mail carries the welcome link");

  const anon = createClient(s.d.supabaseUrl, s.d.anonKey, { auth: { persistSession: false } });
  const v = await anon.auth.verifyOtp({ token_hash: decodeURIComponent(m[1]), type: "invite" });
  assert(!v.error && v.data.session, "the link signs the invitee in");

  const { data: profile } = await serviceClient(s.d).from("profiles").select("locale").eq("id", String(r.body.user_id)).single();
  assertEquals(profile?.locale, "ru");
  const { count } = await serviceClient(s.d).from("audit_log").select("id", { count: "exact", head: true })
    .eq("action", "staff_invite").eq("entity_id", String(r.body.user_id)).eq("actor_id", s.admin.id);
  assertEquals(count, 1);
});

Deno.test("inviting again before the first sign-in sends a new link", async () => {
  const s = await setup();
  const mailer = s.mailer as ReturnType<typeof memoryMailer>;
  const email = freshEmail();
  await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["super_admin"], locale: "en" } });
  const r = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["super_admin"], locale: "en" } });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "reinvited");
  assertEquals(await rolesOf(s.d, String(r.body.user_id)), ["super_admin"]);
  assertEquals(mailer.sent.length, 2);
  assertMatch(mailer.sent[1].text, /\/welcome\?token_hash=/);
});

Deno.test("an existing account gets the admin role and a sign-in link, not an invitation", async () => {
  const s = await setup();
  const mailer = s.mailer as ReturnType<typeof memoryMailer>;
  const user = await createTestUser(s.d); // confirmed and signed in
  const r = await call(s.handler, "staff-invite", {
    jwt: s.admin.jwt, body: { email: user.email, roles: ["super_admin"], locale: "en" },
  });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "roles_granted");
  assertEquals(r.body.user_id, user.id);
  const { data } = await serviceClient(s.d).from("staff_roles").select("role, country_code").eq("user_id", user.id).single();
  assertEquals(data, { role: "super_admin", country_code: null });
  assertEquals(mailer.sent[0].subject, "GBR: your access to the Admin Panel");
  assert(!mailer.sent[0].text.includes("token_hash"));
});

Deno.test("an invitee who opened the link but set no password gets a recovery link to /welcome", async () => {
  const s = await setup();
  const mailer = s.mailer as ReturnType<typeof memoryMailer>;
  const email = freshEmail();
  const first = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["super_admin"], locale: "en" } });
  const m1 = mailer.sent[0].text.match(/token_hash=([^&\s]+)&type=invite/);
  assert(m1);
  const anon = createClient(s.d.supabaseUrl, s.d.anonKey, { auth: { persistSession: false } });
  const v1 = await anon.auth.verifyOtp({ token_hash: decodeURIComponent(m1[1]), type: "invite" });
  assert(!v1.error && v1.data.session, "the invite link was opened (confirmed, signed in, no password)");

  const r = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["super_admin"], locale: "en" } });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "reinvited");
  assertEquals(r.body.user_id, first.body.user_id);
  assertEquals(await rolesOf(s.d, String(r.body.user_id)), ["super_admin"]);
  assertEquals(mailer.sent[1].subject, mailer.sent[0].subject, "the invitation mail, not the roles-granted one");
  const m2 = mailer.sent[1].text.match(/https:\/\/portal\.example\/welcome\?token_hash=([^&\s]+)&type=recovery/);
  assert(m2, "the mail carries a recovery welcome link");
  const v2 = await anon.auth.verifyOtp({ token_hash: decodeURIComponent(m2[1]), type: "recovery" });
  assert(!v2.error && v2.data.session, "the recovery link signs the invitee in");
});

Deno.test("an invitee who finished /welcome is an existing account: roles only, no link", async () => {
  const s = await setup();
  const mailer = s.mailer as ReturnType<typeof memoryMailer>;
  const email = freshEmail();
  await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["super_admin"], locale: "en" } });
  const m = mailer.sent[0].text.match(/token_hash=([^&\s]+)&type=invite/);
  assert(m);
  const invitee = createClient(s.d.supabaseUrl, s.d.anonKey, { auth: { persistSession: false } });
  const v = await invitee.auth.verifyOtp({ token_hash: decodeURIComponent(m[1]), type: "invite" });
  assert(!v.error && v.data.session);
  // what web/src/lib/welcome.ts completeWelcome does
  const u = await invitee.auth.updateUser({ password: "Welcome-Pass-123", data: { password_set: true } });
  assert(!u.error, u.error?.message);

  const r = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["super_admin"], locale: "en" } });
  assertEquals([r.status, r.body.status], [200, "roles_granted"]);
  assert(!mailer.sent[1].text.includes("token_hash"));
});

Deno.test("only a super admin with MFA may invite", async () => {
  const s = await setup();
  const plain = await createTestUser(s.d);
  const asPlain = await call(s.handler, "staff-invite", {
    jwt: plain.jwt, body: { email: freshEmail(), roles: ["super_admin"], locale: "en" },
  });
  assertEquals(asPlain.status, 403);

  const admin1 = await createTestUser(s.d);
  await makeStaff(s.d, admin1.id, "super_admin");
  const aal1 = await call(s.handler, "staff-invite", {
    jwt: admin1.jwt, body: { email: freshEmail(), roles: ["super_admin"], locale: "en" },
  });
  assertEquals(aal1.status, 403);
  assertEquals(aal1.body.error, "FORBIDDEN");
});

Deno.test("input is validated before anything is created", async () => {
  const s = await setup();
  const bad = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email: "nope", roles: ["super_admin"], locale: "en" } });
  assertEquals([bad.status, bad.body.error], [400, "BAD_REQUEST"]);
  const noRoles = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email: freshEmail(), roles: [], locale: "en" } });
  assertEquals([noRoles.status, noRoles.body.error], [400, "BAD_REQUEST"]);
  const badRole = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email: freshEmail(), roles: ["owner"], locale: "en" } });
  assertEquals([badRole.status, badRole.body.error], [400, "INVALID_ROLE"]);
  for (const role of ["expert", "committee", "country_officer", "finance"]) {
    const retired = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email: freshEmail(), roles: [role], locale: "en" } });
    assertEquals([retired.status, retired.body.error], [400, "INVALID_ROLE"], role);
  }
  const mixed = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email: freshEmail(), roles: ["super_admin", "expert"], locale: "en" } });
  assertEquals([mixed.status, mixed.body.error], [400, "INVALID_ROLE"]);
});

Deno.test("a failed e-mail keeps the roles and reports MAIL_FAILED", async () => {
  const failing: Mailer = { send: () => Promise.reject(new Error("smtp down")) };
  const s = await setup(failing);
  const email = freshEmail();
  const r = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["super_admin"], locale: "en" } });
  assertEquals([r.status, r.body.error], [502, "MAIL_FAILED"]);
  const { data: found } = await serviceClient(s.d).rpc("auth_user_by_email", { p_email: email });
  assertEquals(await rolesOf(s.d, found![0].id), ["super_admin"]);
});

Deno.test("the same e-mail can be invited at most 5 times a day", async () => {
  const s = await setup();
  const email = freshEmail();
  for (let i = 0; i < 5; i++) {
    const ok = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["super_admin"], locale: "en" } });
    assertEquals(ok.status, 200);
  }
  const sixth = await call(s.handler, "staff-invite", { jwt: s.admin.jwt, body: { email, roles: ["super_admin"], locale: "en" } });
  assertEquals([sixth.status, sixth.body.error], [429, "RATE_LIMITED"]);
});
