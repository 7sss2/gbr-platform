import { assert, assertEquals } from "@std/assert";
import { createClient } from "@supabase/supabase-js";
import { makeHandler } from "../account-delete/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, clientFor, createDraftApplication, createTestUser, giveConsent, localDeps, makeStaff, underReviewApplication } from "./helpers.ts";

Deno.test("deletes free drafts, keeps the legal trail, anonymises and locks the account", async () => {
  const d = await localDeps();
  const svc = serviceClient(d);
  const u = await createTestUser(d, { fullName: "To Be Deleted" });
  await svc.from("profiles").update({ phone: "+77010000000", country_code: "KZ" }).eq("id", u.id);

  // a free draft with an uploaded file
  const freeDraft = await createDraftApplication(d, u.jwt);
  const { data: file } = await clientFor(d, u.jwt).from("evidence_files")
    .insert({ application_id: freeDraft, evidence_type: "photo" }).select("id").single();
  const objectPath = `${freeDraft}/${file!.id}/${crypto.randomUUID()}-p.jpg`;
  const up = await clientFor(d, u.jwt).storage.from("evidence").upload(objectPath, new Uint8Array([1, 2, 3]), { contentType: "image/jpeg" });
  assert(!up.error);
  // a draft with a payment row (cannot be deleted) and a submitted case
  const paidDraft = await createDraftApplication(d, u.jwt);
  await svc.from("payments").insert({ application_id: paidDraft, amount: 15000, currency: "USD", stripe_session_id: `cs_test_${crypto.randomUUID()}` });
  const submitted = await underReviewApplication(d, u);
  await svc.from("notifications").insert({ user_id: u.id, type: "test" });
  const other = await createTestUser(d);
  const myToken = `ExponentPushToken[${crypto.randomUUID()}]`;
  const otherToken = `ExponentPushToken[${crypto.randomUUID()}]`;
  assert(!(await svc.from("push_tokens").insert([
    { token: myToken, user_id: u.id, platform: "ios" }, { token: otherToken, user_id: other.id, platform: "android" },
  ])).error);

  const r = await call(makeHandler(d), "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } });
  assertEquals(r.status, 200);
  assertEquals(r.body, { deleted: true, deleted_drafts: 1, kept_applications: 2, anonymised_requests: 0, storage_cleanup_failed: 0 });

  const { data: apps } = await svc.from("applications").select("id").eq("applicant_id", u.id).order("created_at");
  assertEquals(apps?.map((a) => a.id).sort(), [paidDraft, submitted].sort());
  const { data: objects } = await svc.storage.from("evidence").list(`${freeDraft}/${file!.id}`);
  assertEquals(objects?.length ?? 0, 0);
  const { count: notes } = await svc.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", u.id);
  assertEquals(notes, 0);
  const { data: tokens } = await svc.from("push_tokens").select("token").in("token", [myToken, otherToken]);
  assertEquals(tokens?.map((t) => t.token), [otherToken], "only the deleted user's push tokens are removed");

  const { data: profile } = await svc.from("profiles").select("full_name, phone, country_code, deleted_at").eq("id", u.id).single();
  assertEquals([profile?.full_name, profile?.phone, profile?.country_code], [null, null, null]);
  assert(profile?.deleted_at);

  const { data: authUser } = await svc.auth.admin.getUserById(u.id);
  assertEquals(authUser.user?.email, `deleted-${u.id}@deleted.invalid`);
  assert(authUser.user?.banned_until && new Date(authUser.user.banned_until) > new Date());
  const anon = createClient(d.supabaseUrl, d.anonKey, { auth: { persistSession: false } });
  const signIn = await anon.auth.signInWithPassword({ email: u.email, password: u.password });
  assert(signIn.error, "old credentials no longer work");

  const { data: audit } = await svc.from("audit_log").select("actor_id").eq("action", "account_delete").eq("entity_id", u.id).single();
  assertEquals(audit?.actor_id, u.id);
});

Deno.test("anonymises the user's record requests: contacts cleared, description and status kept, no notification", async () => {
  const d = await localDeps();
  const svc = serviceClient(d);
  const u = await createTestUser(d, { fullName: "Requester" });
  const other = await createTestUser(d, { fullName: "Someone Else" });
  const row = (applicant_id: string, status: "unseen" | "accepted") => ({
    applicant_id, status, first_name: "Ann", last_name: "Lee", age: 30, phone: "+7 701 000 0000",
    email: "ann@example.com", description: "A description that is long enough to pass",
  });
  const { data: mine, error } = await svc.from("record_requests")
    .insert([row(u.id, "unseen"), row(u.id, "accepted")]).select("id, status");
  assert(!error, error?.message);
  const { data: theirs } = await svc.from("record_requests").insert(row(other.id, "unseen")).select("id").single();
  const { count: notesBefore } = await svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("type", "request_status_changed");

  const r = await call(makeHandler(d), "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } });
  assertEquals(r.status, 200);
  assertEquals(r.body.anonymised_requests, 2);

  const { data: after } = await svc.from("record_requests").select("*").eq("applicant_id", u.id);
  assertEquals(after?.length, 2);
  for (const q of after ?? []) {
    assertEquals([q.first_name, q.last_name, q.age, q.phone, q.email], ["", "", null, "", ""]);
    assertEquals(q.description, "A description that is long enough to pass");
    assert(q.anonymised_at);
    assertEquals(q.status, mine!.find((m) => m.id === q.id)!.status);
  }
  const { data: untouched } = await svc.from("record_requests").select("first_name, anonymised_at").eq("id", theirs!.id).single();
  assertEquals([untouched?.first_name, untouched?.anonymised_at], ["Ann", null]);
  const { count: notesAfter } = await svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("type", "request_status_changed");
  assertEquals(notesAfter, notesBefore);
});

Deno.test("withdraws every active consent, so the name leaves the public registry", async () => {
  const d = await localDeps();
  const svc = serviceClient(d);
  const u = await createTestUser(d, { fullName: "Registry Holder" });
  await giveConsent(d, u.id, "public_registry");

  const r = await call(makeHandler(d), "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } });
  assertEquals(r.status, 200);

  const { data: rows } = await svc.from("consents").select("purpose, withdrawn_at").eq("user_id", u.id).order("purpose");
  assertEquals(rows?.map((c) => c.purpose), ["pd_processing", "public_registry"]);
  assert(rows?.every((c) => c.withdrawn_at !== null), "all consents carry withdrawn_at");
  for (const purpose of ["pd_processing", "public_registry"] as const) {
    const { data } = await svc.rpc("has_current_consent", { p_uid: u.id, p_purpose: purpose });
    assertEquals(data, false, purpose);
  }
});

Deno.test("a retry after success is harmless", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  const handler = makeHandler(d);
  assertEquals((await call(handler, "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } })).status, 200);
  // the access token stays valid until it expires; a second call must not fail
  const again = await call(handler, "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } });
  assert(again.status === 200 || again.status === 401, `unexpected ${again.status}`);
});

Deno.test("confirmation is required", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  const r = await call(makeHandler(d), "account-delete", { jwt: u.jwt, body: {} });
  assertEquals(r.status, 400);
  assertEquals(r.body.error, "CONFIRMATION_REQUIRED");
  const { data } = await serviceClient(d).from("profiles").select("deleted_at").eq("id", u.id).single();
  assertEquals(data?.deleted_at, null);
});

Deno.test("staff accounts cannot self-delete", async () => {
  const d = await localDeps();
  const u = await createTestUser(d);
  await makeStaff(d, u.id, "super_admin");
  const r = await call(makeHandler(d), "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } });
  assertEquals(r.status, 409);
  assertEquals(r.body.error, "STAFF_ACCOUNT");
});

Deno.test("unauthenticated is 401", async () => {
  const d = await localDeps();
  const r = await call(makeHandler(d), "account-delete", { body: { confirm: "DELETE" } });
  assertEquals(r.status, 401);
});

Deno.test("a storage cleanup failure does not fail the deletion and is reported", async () => {
  const d = await localDeps();
  const svc = serviceClient(d);
  const u = await createTestUser(d);
  const draft = await createDraftApplication(d, u.jwt);
  const fileId = crypto.randomUUID();
  const { error: insertError } = await clientFor(d, u.jwt).from("evidence_files")
    .insert({ id: fileId, application_id: draft, evidence_type: "photo" });
  assert(!insertError, insertError?.message);
  const up = await clientFor(d, u.jwt).storage.from("evidence")
    .upload(`${draft}/${fileId}/${crypto.randomUUID()}-p.jpg`, new Uint8Array([1]), { contentType: "image/jpeg" });
  assert(!up.error);

  const handler = makeHandler({ ...d, removeObjects: () => Promise.resolve({ error: { message: "boom" } }) });
  const r = await call(handler, "account-delete", { jwt: u.jwt, body: { confirm: "DELETE" } });
  assertEquals(r.status, 200);
  assertEquals(r.body, { deleted: true, deleted_drafts: 1, kept_applications: 0, anonymised_requests: 0, storage_cleanup_failed: 1 });
  const { count } = await svc.from("applications").select("id", { count: "exact", head: true }).eq("id", draft);
  assertEquals(count, 0);
  const { data: audit } = await svc.from("audit_log").select("new_value").eq("action", "account_delete").eq("entity_id", u.id).single();
  assertEquals((audit?.new_value as { storage_cleanup_failed: number }).storage_cleanup_failed, 1);
});
