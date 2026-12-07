import { assertEquals } from "@std/assert";
import { mapStripeEvent } from "../_shared/stripe.ts";

const session = (payment_status: string) => ({ id: "cs_1", payment_status, payment_intent: "pi_1" });

Deno.test("completed + paid marks paid by session", () => {
  assertEquals(mapStripeEvent({ id: "e", type: "checkout.session.completed", session: session("paid") }), {
    kind: "mark",
    lookup: "session",
    key: "cs_1",
    status: "paid",
    paymentIntent: "pi_1",
    receiptUrl: null,
  });
});

Deno.test("completed but unpaid (async method) is ignored", () => {
  assertEquals(mapStripeEvent({ id: "e", type: "checkout.session.completed", session: session("unpaid") }).kind, "ignore");
});

Deno.test("async success pays, async failure and expiry fail", () => {
  const status = (type: string) => {
    const a = mapStripeEvent({ id: "e", type, session: session("unpaid") });
    return a.kind === "mark" ? a.status : "ignore";
  };
  assertEquals(status("checkout.session.async_payment_succeeded"), "paid");
  assertEquals(status("checkout.session.async_payment_failed"), "failed");
  assertEquals(status("checkout.session.expired"), "failed");
});

Deno.test("charge.refunded refunds by payment intent", () => {
  const a = mapStripeEvent({
    id: "e",
    type: "charge.refunded",
    charge: { payment_intent: "pi_9", receipt_url: "https://r", refunded: true },
  });
  assertEquals(a.kind === "mark" && a.lookup, "intent");
  assertEquals(a.kind === "mark" && a.key, "pi_9");
  assertEquals(a.kind === "mark" && a.status, "refunded");
});

Deno.test("partial refund and non-terminal failures are ignored", () => {
  assertEquals(mapStripeEvent({ id: "e", type: "charge.refunded", charge: { payment_intent: "pi", receipt_url: null, refunded: false } }).kind, "ignore");
  assertEquals(mapStripeEvent({ id: "e", type: "payment_intent.payment_failed" }).kind, "ignore");
});

Deno.test("refund.failed maps to a refund_failed action", () => {
  const a = mapStripeEvent({
    id: "evt_1", type: "refund.failed",
    refund: { id: "re_1", payment_intent: "pi_1", status: "failed", failure_reason: "expired_or_canceled_card" },
  });
  assertEquals(a, { kind: "refund_failed", paymentIntent: "pi_1", refundId: "re_1", reason: "expired_or_canceled_card" });
});

Deno.test("refund.failed without a payment intent is ignored", () => {
  const a = mapStripeEvent({ id: "evt_2", type: "refund.failed", refund: { id: "re_2", payment_intent: null, status: "failed", failure_reason: null } });
  assertEquals(a, { kind: "ignore" });
});
