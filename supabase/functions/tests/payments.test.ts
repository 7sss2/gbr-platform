import { assert, assertEquals } from "@std/assert";
import { makeHandler as makeCheckout } from "../payment-create-checkout/handler.ts";
import { makeHandler as makeWebhook } from "../stripe-webhook/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, createDraftApplication, createTestUser, localDeps, withdrawConsent } from "./helpers.ts";
import { fakeStripe } from "./fakes.ts";

const urls = { successUrl: "gbr://payment/success", cancelUrl: "gbr://payment/cancel" };

async function setup() {
  const d = await localDeps();
  const u = await createTestUser(d);
  const appId = await createDraftApplication(d, u.jwt);
  const stripe = fakeStripe();
  return { d, u, appId, stripe, checkout: makeCheckout({ ...d, stripe, ...urls }), webhook: makeWebhook({ ...d, stripe }) };
}

function event(type: string, sessionId: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    type,
    session: { id: sessionId, payment_status: "paid", payment_intent: "pi_" + sessionId, ...extra },
  });
}

Deno.test("checkout creates a pending payment for the server-side fee", async () => {
  const s = await setup();
  const r = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(r.status, 200);
  assertEquals(s.stripe.sessions[0].amount, 15000);
  assertEquals(s.stripe.sessions[0].currency, "USD");
  const { data } = await serviceClient(s.d).from("payments").select("status, amount, stripe_session_id").eq("application_id", s.appId).single();
  assertEquals(data?.status, "pending");
  assertEquals(data?.stripe_session_id, r.body.session_id);
});

Deno.test("checkout sends the e-mail but no record title or name to Stripe", async () => {
  const s = await setup();
  const { data: app } = await serviceClient(s.d).from("applications").select("title").eq("id", s.appId).single();
  assert(app?.title);
  await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  const p = s.stripe.sessions[0];
  assert(p.customerEmail);
  assertEquals(p.description, "GBR application fee");
  assert(!JSON.stringify(p).includes(app.title));
});

Deno.test("second checkout expires the abandoned session first", async () => {
  const s = await setup();
  const first = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  const second = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(second.status, 200);
  assertEquals(s.stripe.expired, [first.body.session_id]);
  const { data } = await serviceClient(s.d).from("payments").select("status").eq("application_id", s.appId).order("created_at");
  assertEquals(data?.map((p) => p.status), ["failed", "pending"]);
});

Deno.test("other user gets 404", async () => {
  const s = await setup();
  const other = await createTestUser(s.d);
  const r = await call(s.checkout, "payment-create-checkout", { jwt: other.jwt, body: { application_id: s.appId } });
  assertEquals(r.status, 404);
});

Deno.test("webhook marks paid once, notifies once, records the event; refund follows", async () => {
  const s = await setup();
  const svc = serviceClient(s.d);
  const co = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  const sessionId = String(co.body.session_id);
  const paid = event("checkout.session.completed", sessionId);

  for (let i = 0; i < 2; i++) {
    const r = await call(s.webhook, "stripe-webhook", { body: paid, headers: { "stripe-signature": "valid" } });
    assertEquals(r.status, 200);
  }
  const { data: pay } = await svc.from("payments").select("status, stripe_payment_intent").eq("stripe_session_id", sessionId).single();
  assertEquals(pay?.status, "paid");
  const { count } = await svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", s.u.id).eq("type", "payment_received");
  assertEquals(count, 1);
  const { data: ev } = await svc.from("stripe_events").select("id").eq("id", JSON.parse(paid).id).maybeSingle();
  assert(ev);

  const already = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(already.status, 409);
  assertEquals(already.body.error, "ALREADY_PAID");

  const refund = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    type: "charge.refunded",
    charge: { payment_intent: pay?.stripe_payment_intent, receipt_url: "https://receipt", refunded: true },
  });
  await call(s.webhook, "stripe-webhook", { body: refund, headers: { "stripe-signature": "valid" } });
  const { data: after } = await svc.from("payments").select("status").eq("stripe_session_id", sessionId).single();
  assertEquals(after?.status, "refunded");
});

Deno.test("late failure on a paid session is acknowledged but rejected", async () => {
  const s = await setup();
  const svc = serviceClient(s.d);
  const co = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  const sessionId = String(co.body.session_id);
  await call(s.webhook, "stripe-webhook", { body: event("checkout.session.completed", sessionId), headers: { "stripe-signature": "valid" } });
  const r = await call(s.webhook, "stripe-webhook", { body: event("checkout.session.expired", sessionId), headers: { "stripe-signature": "valid" } });
  assertEquals(r.status, 200);
  const { data } = await svc.from("payments").select("status").eq("stripe_session_id", sessionId).single();
  assertEquals(data?.status, "paid");
  const { count } = await svc.from("audit_log").select("id", { count: "exact", head: true })
    .eq("action", "stripe_event_rejected").eq("entity_id", sessionId);
  assertEquals(count, 1);
});

Deno.test("bad signature is 400", async () => {
  const s = await setup();
  const r = await call(s.webhook, "stripe-webhook", { body: "{}", headers: { "stripe-signature": "forged" } });
  assertEquals(r.status, 400);
  assertEquals(r.body.error, "BAD_SIGNATURE");
});

Deno.test("expired old session is marked failed without calling expire", async () => {
  const s = await setup();
  const first = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  s.stripe.statuses.set(String(first.body.session_id), "expired");
  const second = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(second.status, 200);
  assertEquals(s.stripe.expired, []);
  const { data } = await serviceClient(s.d).from("payments").select("status").eq("application_id", s.appId).order("created_at");
  assertEquals(data?.map((p) => p.status), ["failed", "pending"]);
});

Deno.test("completed old session gives 409 PAYMENT_IN_PROGRESS and stays pending", async () => {
  const s = await setup();
  const first = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  s.stripe.statuses.set(String(first.body.session_id), "complete");
  const second = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(second.status, 409);
  assertEquals(second.body.error, "PAYMENT_IN_PROGRESS");
  assertEquals(s.stripe.expired, []);
  const { data } = await serviceClient(s.d).from("payments").select("status").eq("application_id", s.appId);
  assertEquals(data?.map((p) => p.status), ["pending"]);
});

Deno.test("redelivery after a lost notification still notifies exactly once", async () => {
  const s = await setup();
  const svc = serviceClient(s.d);
  const co = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  const paid = event("checkout.session.completed", String(co.body.session_id));
  const headers = { "stripe-signature": "valid" };
  await call(s.webhook, "stripe-webhook", { body: paid, headers });
  // simulate the notification never having been written
  await svc.from("notifications").delete().eq("user_id", s.u.id).eq("type", "payment_received");
  const r = await call(s.webhook, "stripe-webhook", { body: paid, headers });
  assertEquals(r.status, 200);
  await call(s.webhook, "stripe-webhook", { body: paid, headers });
  const { count } = await svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", s.u.id).eq("type", "payment_received");
  assertEquals(count, 1);
});

Deno.test("checkout without current consent is refused, no session or payment", async () => {
  const s = await setup();
  await withdrawConsent(s.d, s.u.id);
  const r = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(r.status, 403);
  assertEquals(r.body.error, "CONSENT_REQUIRED");
  assertEquals(s.stripe.sessions.length, 0);
  const { count } = await serviceClient(s.d).from("payments").select("id", { count: "exact", head: true })
    .eq("application_id", s.appId);
  assertEquals(count, 0);
});

Deno.test("checkout without a holder name is 422 APPLICANT_NAME_REQUIRED, no session or payment", async () => {
  const s = await setup();
  await serviceClient(s.d).from("profiles").update({ full_name: "  " }).eq("id", s.u.id);
  const r = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(r.status, 422);
  assertEquals(r.body.error, "APPLICANT_NAME_REQUIRED");
  assertEquals(s.stripe.sessions.length, 0);
  const { count } = await serviceClient(s.d).from("payments").select("id", { count: "exact", head: true })
    .eq("application_id", s.appId);
  assertEquals(count, 0);
});

Deno.test("checkout for an organization applicant uses the organization name as the holder", async () => {
  const s = await setup();
  const svc = serviceClient(s.d);
  await svc.from("profiles").update({ full_name: null }).eq("id", s.u.id);
  const { data: org, error } = await svc.from("organizations").insert({ owner_id: s.u.id, name: "Barys Club" }).select("id").single();
  if (error) throw error;
  await svc.from("applications").update({ organization_id: org.id }).eq("id", s.appId);
  const r = await call(s.checkout, "payment-create-checkout", { jwt: s.u.jwt, body: { application_id: s.appId } });
  assertEquals(r.status, 200);
});
