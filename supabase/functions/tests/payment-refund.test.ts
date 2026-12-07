import { assert, assertEquals } from "@std/assert";
import { makeHandler } from "../payment-refund/handler.ts";
import { makeHandler as makeWebhook } from "../stripe-webhook/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, createTestUser, localDeps, makeStaff, signInAal2, underReviewApplication } from "./helpers.ts";
import { fakeStripe } from "./fakes.ts";

async function setup() {
  const d = await localDeps();
  const svc = serviceClient(d);
  const applicant = await createTestUser(d);
  const appId = await underReviewApplication(d, applicant);
  const intent = `pi_${crypto.randomUUID()}`;
  const { data: pay, error } = await svc.from("payments").update({ stripe_payment_intent: intent })
    .eq("application_id", appId).select("id").single();
  if (error) throw error;
  const finance = await createTestUser(d, { fullName: "Fatima Finance" });
  await makeStaff(d, finance.id, "super_admin");
  const financeJwt = await signInAal2(d, finance.email, finance.password);
  const stripe = fakeStripe();
  return { d, svc, applicant, appId, paymentId: pay.id as string, intent, finance, financeJwt, stripe, handler: makeHandler({ ...d, stripe }) };
}

const refund = (s: Awaited<ReturnType<typeof setup>>, jwt = s.financeJwt, reason = "Duplicate payment") =>
  call(s.handler, "payment-refund", { jwt, body: { payment_id: s.paymentId, reason } });

Deno.test("finance refunds a paid payment: Stripe is called once with the idempotency key, the case is withdrawn", async () => {
  const s = await setup();
  const r = await refund(s);
  assertEquals(r.status, 200);
  assertEquals(r.body.application_status, "withdrawn");
  assertEquals(s.stripe.refunds.length, 1);
  assertEquals(s.stripe.refunds[0].paymentIntent, s.intent);
  assertEquals(s.stripe.refunds[0].idempotencyKey, `refund-${s.paymentId}`);
  const { data: pay } = await s.svc.from("payments").select("status, refund_reason, refunded_by, stripe_refund_id").eq("id", s.paymentId).single();
  assertEquals(pay?.status, "refunded");
  assertEquals(pay?.refund_reason, "Duplicate payment");
  assertEquals(pay?.refunded_by, s.finance.id);
  assert(pay?.stripe_refund_id?.startsWith("re_"));
  const { count } = await s.svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", s.applicant.id).eq("type", "application_withdrawn");
  assertEquals(count, 1);
});

Deno.test("a retry after success gets ALREADY_REFUNDED without calling Stripe again", async () => {
  const s = await setup();
  await refund(s);
  const again = await refund(s);
  assertEquals(again.status, 409);
  assertEquals(again.body.error, "ALREADY_REFUNDED");
  assertEquals(s.stripe.refunds.length, 1);
});

Deno.test("a Stripe error writes nothing", async () => {
  const s = await setup();
  s.stripe.refundError = new Error("card_declined");
  const r = await refund(s);
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "STRIPE_ERROR");
  const { data } = await s.svc.from("payments").select("status").eq("id", s.paymentId).single();
  assertEquals(data?.status, "paid");
});

Deno.test("a refund Stripe reports as failed writes nothing", async () => {
  const s = await setup();
  s.stripe.refundStatus = "failed";
  const r = await refund(s);
  assertEquals(r.status, 502);
  const { data } = await s.svc.from("payments").select("status").eq("id", s.paymentId).single();
  assertEquals(data?.status, "paid");
});

Deno.test("a decided application cannot be refunded", async () => {
  const s = await setup();
  await s.svc.from("applications").update({ status: "approved" }).eq("id", s.appId);
  const r = await refund(s);
  assertEquals(r.status, 409);
  assertEquals(r.body.error, "REFUND_NOT_ALLOWED");
  assertEquals(s.stripe.refunds.length, 0);
});

Deno.test("only a super admin with MFA may refund", async () => {
  const s = await setup();
  const plain = await createTestUser(s.d);
  const plainJwt = await signInAal2(s.d, plain.email, plain.password);
  assertEquals((await refund(s, plainJwt)).status, 403);
  // a finance user whose token is aal1 (never went through MFA sign-in); signInAal2 revokes the first user's original token
  const noMfa = await createTestUser(s.d);
  await makeStaff(s.d, noMfa.id, "super_admin");
  assertEquals((await refund(s, noMfa.jwt)).status, 403);
  assertEquals(s.stripe.refunds.length, 0);
});

Deno.test("a reason shorter than 5 characters is refused", async () => {
  const s = await setup();
  const r = await refund(s, s.financeJwt, " ab ");
  assertEquals(r.status, 400);
  assertEquals(r.body.error, "BAD_REQUEST");
});

Deno.test("if recording fails after Stripe accepted, the attempt is logged with the reason", async () => {
  const s = await setup();
  s.stripe.onRefund = async () => {
    // someone else recorded a different refund in between
    // stripe_refund_id is unique across runs, so the id must be too
    const { error } = await s.svc.rpc("payment_record_refund", {
      p_payment: s.paymentId, p_refund_id: `re_other_${crypto.randomUUID()}`, p_reason: "other", p_actor: s.finance.id,
    });
    if (error) throw error;
  };
  const r = await refund(s);
  assertEquals(r.status, 409);
  const { count } = await s.svc.from("audit_log").select("id", { count: "exact", head: true })
    .eq("action", "refund_record_failed").eq("entity_id", s.paymentId).eq("reason", "Duplicate payment");
  assertEquals(count, 1);
});

Deno.test("webhook refund.failed is logged and finance is notified", async () => {
  const s = await setup();
  const webhook = makeWebhook({ ...s.d, stripe: s.stripe });
  const body = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`, type: "refund.failed",
    refund: { id: "re_failed", payment_intent: s.intent, status: "failed", failure_reason: "expired_or_canceled_card" },
  });
  const r = await call(webhook, "stripe-webhook", { body, headers: { "stripe-signature": "valid" } });
  assertEquals(r.status, 200);
  const { count: logged } = await s.svc.from("audit_log").select("id", { count: "exact", head: true })
    .eq("action", "refund_failed").eq("entity_id", s.paymentId);
  assertEquals(logged, 1);
  const { count: told } = await s.svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", s.finance.id).eq("type", "refund_failed");
  assertEquals(told, 1);
});

Deno.test("a redelivered refund.failed event is logged and notified once", async () => {
  const s = await setup();
  const webhook = makeWebhook({ ...s.d, stripe: s.stripe });
  const body = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`, type: "refund.failed",
    refund: { id: "re_failed", payment_intent: s.intent, status: "failed", failure_reason: "expired_or_canceled_card" },
  });
  for (let i = 0; i < 2; i++) {
    const r = await call(webhook, "stripe-webhook", { body, headers: { "stripe-signature": "valid" } });
    assertEquals(r.status, 200);
  }
  const { count: logged } = await s.svc.from("audit_log").select("id", { count: "exact", head: true })
    .eq("action", "refund_failed").eq("entity_id", s.paymentId);
  assertEquals(logged, 1);
  const { count: told } = await s.svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", s.finance.id).eq("type", "refund_failed");
  assertEquals(told, 1);
});

Deno.test("a reason over 500 characters, a non-uuid id and an unknown payment are refused", async () => {
  const s = await setup();
  assertEquals((await refund(s, s.financeJwt, "x".repeat(501))).status, 400);
  const bad = await call(s.handler, "payment-refund", { jwt: s.financeJwt, body: { payment_id: "abc", reason: "Duplicate payment" } });
  assertEquals(bad.status, 400);
  const missing = await call(s.handler, "payment-refund", { jwt: s.financeJwt, body: { payment_id: crypto.randomUUID(), reason: "Duplicate payment" } });
  assertEquals(missing.status, 404);
  assertEquals(missing.body.error, "PAYMENT_NOT_FOUND");
  assertEquals(s.stripe.refunds.length, 0);
});

Deno.test("a super admin may refund", async () => {
  const s = await setup();
  const admin = await createTestUser(s.d);
  await makeStaff(s.d, admin.id, "super_admin");
  const adminJwt = await signInAal2(s.d, admin.email, admin.password);
  assertEquals((await refund(s, adminJwt)).status, 200);
});

Deno.test("a pending payment cannot be refunded", async () => {
  const s = await setup();
  await s.svc.from("payments").update({ status: "pending" }).eq("id", s.paymentId);
  const r = await refund(s);
  assertEquals(r.status, 409);
  assertEquals(r.body.error, "REFUND_NOT_ALLOWED");
  assertEquals(s.stripe.refunds.length, 0);
});

Deno.test("a Stripe error does not reach the client and leaves no refund rows", async () => {
  const s = await setup();
  s.stripe.refundError = new Error("secret detail");
  const r = await refund(s);
  assertEquals(r.status, 502);
  assert(!JSON.stringify(r.body).includes("secret detail"));
  const { count: logged } = await s.svc.from("audit_log").select("id", { count: "exact", head: true })
    .like("action", "refund%").eq("entity_id", s.paymentId);
  assertEquals(logged, 0);
  const { count: told } = await s.svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", s.applicant.id).eq("type", "application_withdrawn");
  assertEquals(told, 0);
});

Deno.test("a refund Stripe created but did not complete is logged with its id", async () => {
  const s = await setup();
  s.stripe.refundStatus = "requires_action";
  const r = await refund(s);
  assertEquals(r.status, 502);
  const { data } = await s.svc.from("audit_log").select("new_value, reason")
    .eq("action", "refund_not_completed").eq("entity_id", s.paymentId);
  assertEquals(data?.length, 1);
  assert(String((data?.[0].new_value as Record<string, unknown>).stripe_refund_id).startsWith("re_"));
  assertEquals((data?.[0].new_value as Record<string, unknown>).status, "requires_action");
  assertEquals(data?.[0].reason, "Duplicate payment");
});

Deno.test("webhook refund.failed notifies super admins too", async () => {
  const s = await setup();
  const admin = await createTestUser(s.d);
  await makeStaff(s.d, admin.id, "super_admin");
  const webhook = makeWebhook({ ...s.d, stripe: s.stripe });
  const body = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`, type: "refund.failed",
    refund: { id: "re_failed", payment_intent: s.intent, status: "failed", failure_reason: "declined" },
  });
  assertEquals((await call(webhook, "stripe-webhook", { body, headers: { "stripe-signature": "valid" } })).status, 200);
  const { count } = await s.svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("user_id", admin.id).eq("type", "refund_failed");
  assertEquals(count, 1);
});

Deno.test("invalid refund requests count against the rate limit", async () => {
  const s = await setup();
  let last = 0;
  for (let i = 0; i < 31; i++) last = (await refund(s, s.financeJwt, "x")).status;
  assertEquals(last, 429);
});

Deno.test("the reason length counts characters, as the database does", async () => {
  const s = await setup();
  // 5 UTF-16 units but 4 characters: refused before Stripe, not after it
  const r = await refund(s, s.financeJwt, "ok 👍");
  assertEquals(r.status, 400);
  assertEquals(s.stripe.refunds.length, 0);
});
