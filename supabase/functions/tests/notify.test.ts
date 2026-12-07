import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { makeHandler } from "../notify/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import type { Mailer } from "../_shared/mailer.ts";
import { call, createDraftApplication, createTestUser, localDeps } from "./helpers.ts";
import { memoryMailer, memoryPusher } from "./fakes.ts";

async function setup(locale = "ru") {
  const d = await localDeps();
  const u = await createTestUser(d, { locale });
  const appId = await createDraftApplication(d, u.jwt);
  return { d, u, appId, svc: serviceClient(d) };
}

async function insertNotification(s: Awaited<ReturnType<typeof setup>>, type: string, payload: Record<string, unknown>) {
  const { data, error } = await s.svc.from("notifications")
    .insert({ user_id: s.u.id, type, payload: { application_id: s.appId, ...payload } }).select("id").single();
  if (error) throw error;
  return data.id;
}

const auth = (key: string) => ({ jwt: key });

Deno.test("status change is e-mailed once in the user's locale", async () => {
  const s = await setup("ru");
  const id = await insertNotification(s, "status_changed", { from: "under_review", to: "approved" });
  const mailer = memoryMailer();
  const handler = makeHandler({ ...s.d, pusher: memoryPusher(), mailer });

  const r = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.status, 200);
  assertEquals(r.body.sent, true);
  assertEquals(mailer.sent.length, 1);
  assertEquals(mailer.sent[0].to, s.u.email);
  assertStringIncludes(mailer.sent[0].subject, "статус");
  assertStringIncludes(mailer.sent[0].text, "Одобрена");
  const { data } = await s.svc.from("notifications").select("emailed_at").eq("id", id).single();
  assert(data?.emailed_at);

  const again = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(again.body, { sent: false, reason: "ALREADY_EMAILED" });
  assertEquals(mailer.sent.length, 1);
});

Deno.test("payment received shows the amount in major units", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "payment_received", { amount: 15000, currency: "USD" });
  const mailer = memoryMailer();
  await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(mailer.sent[0].subject, "GBR: payment received");
  assertStringIncludes(mailer.sent[0].text, "150.00 USD");
});

Deno.test("a message from GBR is e-mailed without its text", async () => {
  const s = await setup("ru");
  const id = await insertNotification(s, "message_received", { message_id: crypto.randomUUID() });
  const mailer = memoryMailer();
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body.sent, true);
  assertEquals(mailer.sent[0].subject, "GBR: новое сообщение по заявке");
  assertStringIncludes(mailer.sent[0].text, "откройте приложение");
});

Deno.test("an evidence due reminder names the deadline in UTC", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "evidence_due", { due_at: "2026-10-20T09:30:00+00:00" });
  const mailer = memoryMailer();
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body.sent, true);
  assertEquals(mailer.sent[0].subject, "GBR: evidence is due soon");
  assertStringIncludes(mailer.sent[0].text, "2026-10-20 09:30 UTC");
});

Deno.test("intermediate submission statuses and unknown types are not e-mailed", async () => {
  const s = await setup();
  const mailer = memoryMailer();
  const handler = makeHandler({ ...s.d, pusher: memoryPusher(), mailer });
  for (const id of [
    await insertNotification(s, "status_changed", { from: "draft", to: "submitted" }),
    await insertNotification(s, "something_else", {}),
  ]) {
    const r = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
    assertEquals(r.body, { sent: false, reason: "NOT_EMAILED_TYPE" });
  }
  assertEquals(mailer.sent.length, 0);
});

Deno.test("mailer failure releases the claim so a retry can send", async () => {
  const s = await setup();
  const id = await insertNotification(s, "status_changed", { from: "under_review", to: "rejected" });
  const failing: Mailer = { send: () => Promise.reject(new Error("smtp down")) };
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer: failing }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "MAIL_FAILED");
  const { data } = await s.svc.from("notifications").select("emailed_at").eq("id", id).single();
  assertEquals(data?.emailed_at, null);

  const mailer = memoryMailer();
  const retry = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(retry.body.sent, true);
});

Deno.test("deleted users get no e-mail", async () => {
  const s = await setup();
  await s.svc.from("profiles").update({ deleted_at: new Date().toISOString() }).eq("id", s.u.id);
  const id = await insertNotification(s, "status_changed", { from: "under_review", to: "approved" });
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer: memoryMailer() }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body, { sent: false, reason: "RECIPIENT_DELETED" });
});

Deno.test("only the service key may call notify", async () => {
  const s = await setup();
  const id = await insertNotification(s, "status_changed", { from: "under_review", to: "approved" });
  const handler = makeHandler({ ...s.d, pusher: memoryPusher(), mailer: memoryMailer() });
  assertEquals((await call(handler, "notify", { jwt: s.u.jwt, body: { notification_id: id } })).status, 401);
  assertEquals((await call(handler, "notify", { body: { notification_id: id } })).status, 401);
  assertEquals((await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: crypto.randomUUID() } })).status, 404);
});

Deno.test("case e-mails carry a link to the application", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "message_received", { message_id: crypto.randomUUID() });
  const mailer = memoryMailer();
  await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer, linkBase: "https://gbr.example/" }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertStringIncludes(mailer.sent[0].text, `https://gbr.example/a/${s.appId}`);
});

Deno.test("staff notifications are e-mailed with a portal link, not an app link", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "case_assigned", { application_number: "APP-2026-000101" });
  const mailer = memoryMailer();
  const handler = makeHandler({ ...s.d, pusher: memoryPusher(), mailer, linkBase: "https://gbr.example", portalUrl: "https://portal.gbr.example/" });
  const r = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body.sent, true);
  assertEquals(mailer.sent[0].subject, "GBR: a case is assigned to you");
  assertStringIncludes(mailer.sent[0].text, `https://portal.gbr.example/case/${s.appId}`);
  assert(!mailer.sent[0].text.includes("https://gbr.example/a/"));
});

Deno.test("committee referral without PORTAL_URL has no link line", async () => {
  const s = await setup("ru");
  const id = await insertNotification(s, "committee_review", {});
  const mailer = memoryMailer();
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer, linkBase: "https://gbr.example" }), "notify",
    { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body.sent, true);
  assertEquals(mailer.sent[0].subject, "GBR: дело ждёт голоса комиссии");
  assert(!mailer.sent[0].text.includes("http"));
});

Deno.test("a withdrawal is e-mailed with the amount in major units and the reason", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "application_withdrawn", { amount: 15000, currency: "USD", reason: "Duplicate payment" });
  const mailer = memoryMailer();
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body.sent, true);
  assertStringIncludes(mailer.sent[0].text, "150.00 USD");
  assertStringIncludes(mailer.sent[0].text, "Duplicate payment");
});

Deno.test("refund_failed is e-mailed to staff with a portal link to the payment", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "refund_failed", { payment_id: "pay-1", application_number: "APP-1", reason: "card" });
  const mailer = memoryMailer();
  await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer, portalUrl: "https://portal.example/" }), "notify",
    { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertStringIncludes(mailer.sent[0].text, "https://portal.example/admin/payments?open=pay-1");
  assert(!mailer.sent[0].text.includes("/a/"), "no applicant app link");
});

Deno.test("a withdrawal without an amount says — instead of NaN", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "application_withdrawn", { reason: "Duplicate payment" });
  const mailer = memoryMailer();
  await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assert(!mailer.sent[0].text.includes("NaN"));
  assertStringIncludes(mailer.sent[0].text, "refunded — for");
});

Deno.test("refund_after_decision is e-mailed with a portal link; without PORTAL_URL there is no link line", async () => {
  const s = await setup("en");
  const withLink = await insertNotification(s, "refund_after_decision", { payment_id: "pay-2", application_number: "APP-2" });
  const mailer = memoryMailer();
  await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer, portalUrl: "https://portal.example" }), "notify",
    { ...auth(s.d.serviceKey), body: { notification_id: withLink } });
  assertStringIncludes(mailer.sent[0].text, "https://portal.example/admin/payments?open=pay-2");
  const noLink = await insertNotification(s, "refund_after_decision", { payment_id: "pay-3", application_number: "APP-3" });
  await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer, portalUrl: "" }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: noLink } });
  assert(!mailer.sent[1].text.includes("Open the payment"));
});

Deno.test("record_updated is e-mailed with both numbers and the case link", async () => {
  const s = await setup("en");
  const id = await insertNotification(s, "record_updated", { record_id: "GBR-WR-1", certificate_number: "GBR-C-2", previous_certificate_number: "GBR-C-1" });
  const mailer = memoryMailer();
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer, linkBase: "https://gbr.example" }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body.sent, true);
  assertStringIncludes(mailer.sent[0].text, "GBR-C-2");
  assertStringIncludes(mailer.sent[0].text, "GBR-C-1");
  assertStringIncludes(mailer.sent[0].text, `https://gbr.example/a/${s.appId}`);
});

Deno.test("record_cancelled is e-mailed with the reason", async () => {
  const s = await setup("ru");
  const id = await insertNotification(s, "record_cancelled", { record_id: "GBR-WR-1", reason: "Подлог в видео" });
  const mailer = memoryMailer();
  await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertStringIncludes(mailer.sent[0].text, "Подлог в видео");
  assertStringIncludes(mailer.sent[0].text, "GBR-WR-1");
});

async function insertRequest(s: Awaited<ReturnType<typeof setup>>, extra: Record<string, unknown> = {}) {
  const { data, error } = await s.svc.from("record_requests").insert({
    applicant_id: s.u.id, first_name: "Aibek", last_name: "Nurlan", age: 30, phone: "+7 701 123 45 67",
    email: "aibek@example.kz", description: "Pushed a car for ten kilometres", ...extra,
  }).select("id").single();
  if (error) throw error;
  return data.id as string;
}

const inboxedAt = async (s: Awaited<ReturnType<typeof setup>>, id: string) =>
  (await s.svc.from("record_requests").select("inbox_emailed_at").eq("id", id).single()).data?.inbox_emailed_at;

Deno.test("a new request is e-mailed once to the staff inbox with all fields and a portal link", async () => {
  const s = await setup("en");
  const id = await insertRequest(s);
  const mailer = memoryMailer();
  const handler = makeHandler({ ...s.d, pusher: memoryPusher(), mailer, inboxEmail: "inbox@gbr.example", portalUrl: "https://portal.gbr.example/" });
  const r = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { request_id: id } });
  assertEquals(r.body, { sent: true });
  assertEquals(mailer.sent.length, 1);
  assertEquals(mailer.sent[0].to, "inbox@gbr.example");
  assertStringIncludes(mailer.sent[0].subject, "Aibek Nurlan");
  for (const v of ["Aibek", "Nurlan", "30", "+7 701 123 45 67", "aibek@example.kz", "Pushed a car for ten kilometres"]) {
    assertStringIncludes(mailer.sent[0].text, v);
  }
  assertStringIncludes(mailer.sent[0].text, `https://portal.gbr.example/requests/${id}`);
  assertStringIncludes(mailer.sent[0].text, "Имя");
  assert(await inboxedAt(s, id));

  const again = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { request_id: id } });
  assertEquals(again.body, { sent: false, reason: "ALREADY_EMAILED" });
  assertEquals(mailer.sent.length, 1);
});

Deno.test("the inbox e-mail of a minor's request names the guardian; an adult's says there is none", async () => {
  const s = await setup("en");
  const minor = await insertRequest(s, { age: 15, guardian_name: "Dana Nurlan", guardian_phone: "+7 701 111 11 11", guardian_consent: true });
  const adult = await insertRequest(s);
  const mailer = memoryMailer();
  const handler = makeHandler({ ...s.d, pusher: memoryPusher(), mailer, inboxEmail: "inbox@gbr.example" });
  await call(handler, "notify", { ...auth(s.d.serviceKey), body: { request_id: minor } });
  await call(handler, "notify", { ...auth(s.d.serviceKey), body: { request_id: adult } });
  assertStringIncludes(mailer.sent[0].text, "Dana Nurlan, +7 701 111 11 11");
  assertStringIncludes(mailer.sent[1].text, "Родитель или представитель: —");
});

Deno.test("without an inbox address the request e-mail is skipped, logged and stays unclaimed", async () => {
  const s = await setup();
  const id = await insertRequest(s);
  const mailer = memoryMailer();
  const orig = console.warn;
  let warned = 0;
  console.warn = () => { warned++; };
  try {
    const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer, inboxEmail: "" }), "notify", { ...auth(s.d.serviceKey), body: { request_id: id } });
    assertEquals(r.body, { sent: false, reason: "NO_INBOX" });
  } finally {
    console.warn = orig;
  }
  assertEquals(warned > 0, true);
  assertEquals(mailer.sent.length, 0);
  assertEquals(await inboxedAt(s, id), null);
});

Deno.test("an inbox mailer failure releases the claim", async () => {
  const s = await setup();
  const id = await insertRequest(s);
  const failing: Mailer = { send: () => Promise.reject(new Error("smtp down")) };
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer: failing, inboxEmail: "inbox@gbr.example" }), "notify",
    { ...auth(s.d.serviceKey), body: { request_id: id } });
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "MAIL_FAILED");
  assertEquals(await inboxedAt(s, id), null);
});

Deno.test("a bad or unknown request id is rejected", async () => {
  const s = await setup();
  const handler = makeHandler({ ...s.d, pusher: memoryPusher(), mailer: memoryMailer(), inboxEmail: "inbox@gbr.example" });
  assertEquals((await call(handler, "notify", { ...auth(s.d.serviceKey), body: { request_id: "nope" } })).status, 400);
  assertEquals((await call(handler, "notify", { ...auth(s.d.serviceKey), body: { request_id: crypto.randomUUID() } })).status, 404);
  assertEquals((await call(handler, "notify", { jwt: s.u.jwt, body: { request_id: crypto.randomUUID() } })).status, 401);
});

Deno.test("request_received and request_status_changed e-mail the applicant in their language", async () => {
  for (const [locale, accepted, received] of [["ru", "мы свяжемся с вами", "заявк"], ["en", "we will contact you", "request"]]) {
    const s = await setup(locale);
    const rid = await insertRequest(s);
    const mailer = memoryMailer();
    const handler = makeHandler({ ...s.d, pusher: memoryPusher(), mailer });
    const a = await insertNotification(s, "request_received", { request_id: rid });
    const b = await insertNotification(s, "request_status_changed", { request_id: rid, from: "in_review", to: "accepted" });
    for (const id of [a, b]) {
      assertEquals((await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } })).body.sent, true);
    }
    assertEquals(mailer.sent.map((m) => m.to), [s.u.email, s.u.email]);
    assertStringIncludes(mailer.sent[0].text, received);
    assertStringIncludes(mailer.sent[1].text, accepted);
    for (const id of [a, b]) {
      assert((await s.svc.from("notifications").select("delivered_at").eq("id", id).single()).data?.delivered_at);
    }
  }
});

Deno.test("request_new is not e-mailed but is marked delivered; failures leave delivered_at empty", async () => {
  const s = await setup();
  const rid = await insertRequest(s);
  const deliveredAt = async (id: string) =>
    (await s.svc.from("notifications").select("delivered_at").eq("id", id).single()).data?.delivered_at;
  const n = await insertNotification(s, "request_new", { request_id: rid });
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer: memoryMailer() }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: n } });
  assertEquals(r.body, { sent: false, reason: "NOT_EMAILED_TYPE" });
  assert(await deliveredAt(n));

  const failing: Mailer = { send: () => Promise.reject(new Error("smtp down")) };
  const f = await insertNotification(s, "request_received", { request_id: rid });
  assertEquals((await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer: failing }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: f } })).status, 502);
  assertEquals(await deliveredAt(f), null);
  await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer: memoryMailer() }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: f } });
  assert(await deliveredAt(f));
});

Deno.test("a deleted recipient is marked delivered", async () => {
  const s = await setup();
  await s.svc.from("profiles").update({ deleted_at: new Date().toISOString() }).eq("id", s.u.id);
  const id = await insertNotification(s, "request_received", {});
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer: memoryMailer() }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.body, { sent: false, reason: "RECIPIENT_DELETED" });
  assert((await s.svc.from("notifications").select("delivered_at").eq("id", id).single()).data?.delivered_at);
});

Deno.test("a lost claim returns ALREADY_EMAILED without marking delivered", async () => {
  const s = await setup();
  const id = await insertNotification(s, "request_received", {});
  const realFetch = globalThis.fetch;
  let raced = false;
  globalThis.fetch = async (input: Request | URL | string, init?: RequestInit) => {
    const req = new Request(input, init);
    // the claim is the only PATCH setting emailed_at; another call wins it just before
    if (!raced && req.method === "PATCH" && req.url.includes("/rest/v1/notifications")) {
      raced = true;
      await realFetch(req.url, {
        method: "PATCH",
        headers: req.headers,
        body: JSON.stringify({ emailed_at: new Date().toISOString() }),
      });
    }
    return realFetch(req);
  };
  try {
    const mailer = memoryMailer();
    const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
    assertEquals(r.body, { sent: false, reason: "ALREADY_EMAILED" });
    assertEquals(mailer.sent.length, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert(raced);
  const { data } = await s.svc.from("notifications").select("delivered_at").eq("id", id).single();
  assertEquals(data?.delivered_at, null);
});

Deno.test("an anonymised request is not mailed to the inbox", async () => {
  const s = await setup();
  const id = await insertRequest(s);
  await s.svc.from("record_requests").update({ anonymised_at: new Date().toISOString() }).eq("id", id);
  const mailer = memoryMailer();
  const r = await call(makeHandler({ ...s.d, pusher: memoryPusher(), mailer, inboxEmail: "inbox@gbr.example" }), "notify",
    { ...auth(s.d.serviceKey), body: { request_id: id } });
  assertEquals(r.body, { sent: false, reason: "ANONYMISED" });
  assertEquals(mailer.sent.length, 0);
  assertEquals(await inboxedAt(s, id), null);
});

async function addTokens(s: Awaited<ReturnType<typeof setup>>, ...tokens: string[]) {
  const { error } = await s.svc.from("push_tokens").insert(tokens.map((token) => ({ token, user_id: s.u.id, platform: "ios" })));
  if (error) throw error;
}

const pushRow = async (s: Awaited<ReturnType<typeof setup>>, id: string) =>
  (await s.svc.from("notifications").select("pushed_at, delivered_at, emailed_at").eq("id", id).single()).data!;

Deno.test("request_new is pushed to every token of the admin once, then delivered", async () => {
  const s = await setup("ru");
  await addTokens(s, `ExponentPushToken[${crypto.randomUUID()}]`, `ExponentPushToken[${crypto.randomUUID()}]`);
  const rid = await insertRequest(s);
  const id = await insertNotification(s, "request_new", { request_id: rid });
  const pusher = memoryPusher();
  const handler = makeHandler({ ...s.d, mailer: memoryMailer(), pusher });
  const r = await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.status, 200);
  assertEquals(pusher.batches.length, 1);
  assertEquals(pusher.batches[0].length, 2);
  assertEquals(pusher.batches[0][0].data, { request_id: rid });
  assertStringIncludes(pusher.batches[0][0].title, "заявка");
  const row = await pushRow(s, id);
  assert(row.pushed_at);
  assert(row.delivered_at);

  await call(handler, "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(pusher.batches.length, 1);
});

Deno.test("request_status_changed pushes in the recipient's language and is also e-mailed", async () => {
  const s = await setup("en");
  await addTokens(s, `ExponentPushToken[${crypto.randomUUID()}]`);
  const rid = await insertRequest(s);
  const id = await insertNotification(s, "request_status_changed", { request_id: rid, from: "unseen", to: "accepted" });
  const pusher = memoryPusher();
  const mailer = memoryMailer();
  await call(makeHandler({ ...s.d, mailer, pusher }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(pusher.batches[0].length, 1);
  assertStringIncludes(pusher.batches[0][0].body, "Accepted");
  assertEquals(mailer.sent.length, 1);
  const row = await pushRow(s, id);
  assert(row.pushed_at && row.delivered_at);
});

Deno.test("a DeviceNotRegistered ticket deletes only that token", async () => {
  const s = await setup();
  const gone = `ExponentPushToken[${crypto.randomUUID()}]`;
  const kept = `ExponentPushToken[${crypto.randomUUID()}]`;
  await addTokens(s, gone, kept);
  const id = await insertNotification(s, "request_new", { request_id: await insertRequest(s) });
  const pusher = memoryPusher((m) =>
    m.to === gone ? { status: "error", message: "x", details: { error: "DeviceNotRegistered" } } : { status: "ok" }
  );
  const r = await call(makeHandler({ ...s.d, mailer: memoryMailer(), pusher }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.status, 200);
  const { data } = await s.svc.from("push_tokens").select("token").eq("user_id", s.u.id);
  assertEquals(data?.map((t) => t.token), [kept]);
  assert((await pushRow(s, id)).delivered_at);
});

Deno.test("a user without tokens gets no push but the notification is delivered", async () => {
  const s = await setup();
  const id = await insertNotification(s, "request_new", { request_id: await insertRequest(s) });
  const pusher = memoryPusher();
  const r = await call(makeHandler({ ...s.d, mailer: memoryMailer(), pusher }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.status, 200);
  assertEquals(pusher.batches.length, 0);
  assert((await pushRow(s, id)).delivered_at);
});

Deno.test("a failing pusher still runs the e-mail part, returns 502 PUSH_FAILED and leaves the row undelivered", async () => {
  const s = await setup("en");
  await addTokens(s, `ExponentPushToken[${crypto.randomUUID()}]`);
  const id = await insertNotification(s, "request_status_changed", {
    request_id: await insertRequest(s), from: "unseen", to: "in_review",
  });
  const mailer = memoryMailer();
  const broken = { send: () => Promise.reject(new Error("expo down")) };
  const r = await call(makeHandler({ ...s.d, mailer, pusher: broken }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "PUSH_FAILED");
  assertEquals(mailer.sent.length, 1);
  const row = await pushRow(s, id);
  assertEquals(row.pushed_at, null);
  assert(row.emailed_at);
  assertEquals(row.delivered_at, null);

  // the retry pushes again, does not e-mail twice, and now finishes the notification
  const pusher = memoryPusher();
  const retry = await call(makeHandler({ ...s.d, mailer, pusher }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(retry.status, 200);
  assertEquals(pusher.batches.length, 1);
  assertEquals(mailer.sent.length, 1);
  assert((await pushRow(s, id)).delivered_at);
});

Deno.test("a failing mailer does not stop the push and the row stays undelivered", async () => {
  const s = await setup();
  await addTokens(s, `ExponentPushToken[${crypto.randomUUID()}]`);
  const id = await insertNotification(s, "request_status_changed", {
    request_id: await insertRequest(s), from: "unseen", to: "in_review",
  });
  const pusher = memoryPusher();
  const failing: Mailer = { send: () => Promise.reject(new Error("smtp down")) };
  const r = await call(makeHandler({ ...s.d, mailer: failing, pusher }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "MAIL_FAILED");
  assertEquals(pusher.batches.length, 1);
  const row = await pushRow(s, id);
  assert(row.pushed_at);
  assertEquals(row.delivered_at, null);
});

Deno.test("types that are not pushed never reach the pusher", async () => {
  const s = await setup();
  await addTokens(s, `ExponentPushToken[${crypto.randomUUID()}]`);
  const id = await insertNotification(s, "request_received", { request_id: await insertRequest(s) });
  const pusher = memoryPusher();
  await call(makeHandler({ ...s.d, mailer: memoryMailer(), pusher }), "notify", { ...auth(s.d.serviceKey), body: { notification_id: id } });
  assertEquals(pusher.batches.length, 0);
});
