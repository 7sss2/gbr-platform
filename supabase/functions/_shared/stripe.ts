import Stripe from "stripe";

export interface CheckoutParams {
  applicationId: string;
  amount: number;
  currency: string;
  customerEmail: string | null;
  description: string;
  successUrl: string;
  cancelUrl: string;
}

export interface RefundParams {
  paymentIntent: string;
  idempotencyKey: string;
  metadata: Record<string, string>;
}

export interface StripeEventLite {
  id: string;
  type: string;
  session?: { id: string; payment_status: string; payment_intent: string | null };
  refund?: { id: string; payment_intent: string | null; status: string; failure_reason: string | null };
  charge?: { payment_intent: string | null; receipt_url: string | null; refunded: boolean };
}

export interface StripeGateway {
  createCheckoutSession(p: CheckoutParams): Promise<{ id: string; url: string }>;
  expireSession(id: string): Promise<void>;
  retrieveSessionStatus(id: string): Promise<"open" | "expired" | "complete">;
  createRefund(p: RefundParams): Promise<{ id: string; status: string }>;
  parseWebhook(payload: string, signature: string): Promise<StripeEventLite>;
}

export type PaymentAction =
  | {
    kind: "mark";
    lookup: "session" | "intent";
    key: string;
    status: "paid" | "failed" | "refunded";
    paymentIntent: string | null;
    receiptUrl: string | null;
  }
  | { kind: "refund_failed"; paymentIntent: string; refundId: string; reason: string | null }
  | { kind: "ignore" };

function idOf(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "id" in v && typeof (v as { id: unknown }).id === "string") {
    return (v as { id: string }).id;
  }
  return null;
}

function toLite(ev: Stripe.Event): StripeEventLite {
  const obj = ev.data.object as unknown as Record<string, unknown>;
  if (ev.type.startsWith("checkout.session.")) {
    return {
      id: ev.id,
      type: ev.type,
      session: {
        id: String(obj.id),
        payment_status: String(obj.payment_status),
        payment_intent: idOf(obj.payment_intent),
      },
    };
  }
  if (ev.type === "charge.refunded") {
    return {
      id: ev.id,
      type: ev.type,
      charge: {
        payment_intent: idOf(obj.payment_intent),
        receipt_url: typeof obj.receipt_url === "string" ? obj.receipt_url : null,
        refunded: obj.refunded === true,
      },
    };
  }
  if (ev.type.startsWith("refund.")) {
    return {
      id: ev.id,
      type: ev.type,
      refund: {
        id: String(obj.id),
        payment_intent: idOf(obj.payment_intent),
        status: String(obj.status),
        failure_reason: typeof obj.failure_reason === "string" ? obj.failure_reason : null,
      },
    };
  }
  return { id: ev.id, type: ev.type };
}

export function realStripe(secretKey: string, webhookSecret: string): StripeGateway {
  const stripe = new Stripe(secretKey, { httpClient: Stripe.createFetchHttpClient() });
  const cryptoProvider = Stripe.createSubtleCryptoProvider();
  return {
    async createCheckoutSession(p) {
      const s = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [{
          quantity: 1,
          price_data: { currency: p.currency.toLowerCase(), unit_amount: p.amount, product_data: { name: p.description } },
        }],
        customer_email: p.customerEmail ?? undefined,
        client_reference_id: p.applicationId,
        metadata: { application_id: p.applicationId },
        payment_intent_data: { metadata: { application_id: p.applicationId } },
        success_url: p.successUrl,
        cancel_url: p.cancelUrl,
      });
      if (!s.url) throw new Error("Stripe returned no checkout URL");
      return { id: s.id, url: s.url };
    },
    async expireSession(id) {
      await stripe.checkout.sessions.expire(id);
    },
    async retrieveSessionStatus(id) {
      const s = await stripe.checkout.sessions.retrieve(id);
      return s.status === "complete" ? "complete" : s.status === "expired" ? "expired" : "open";
    },
    async createRefund(p) {
      const r = await stripe.refunds.create(
        { payment_intent: p.paymentIntent, metadata: p.metadata },
        { idempotencyKey: p.idempotencyKey },
      );
      return { id: r.id, status: r.status ?? "pending" };
    },
    async parseWebhook(payload, signature) {
      const ev = await stripe.webhooks.constructEventAsync(payload, signature, webhookSecret, undefined, cryptoProvider);
      return toLite(ev);
    },
  };
}

// Only terminal failures map to `failed` (a retry inside the same Checkout can still succeed otherwise).
export function mapStripeEvent(ev: StripeEventLite): PaymentAction {
  const s = ev.session;
  switch (ev.type) {
    case "checkout.session.completed":
      return s && s.payment_status === "paid"
        ? { kind: "mark", lookup: "session", key: s.id, status: "paid", paymentIntent: s.payment_intent, receiptUrl: null }
        : { kind: "ignore" };
    case "checkout.session.async_payment_succeeded":
      return s
        ? { kind: "mark", lookup: "session", key: s.id, status: "paid", paymentIntent: s.payment_intent, receiptUrl: null }
        : { kind: "ignore" };
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired":
      return s
        ? { kind: "mark", lookup: "session", key: s.id, status: "failed", paymentIntent: s.payment_intent, receiptUrl: null }
        : { kind: "ignore" };
    case "charge.refunded": {
      const c = ev.charge;
      return c && c.refunded && c.payment_intent
        ? { kind: "mark", lookup: "intent", key: c.payment_intent, status: "refunded", paymentIntent: c.payment_intent, receiptUrl: c.receipt_url }
        : { kind: "ignore" };
    }
    case "refund.failed": {
      const r = ev.refund;
      return r && r.payment_intent
        ? { kind: "refund_failed", paymentIntent: r.payment_intent, refundId: r.id, reason: r.failure_reason }
        : { kind: "ignore" };
    }
    default:
      return { kind: "ignore" };
  }
}
