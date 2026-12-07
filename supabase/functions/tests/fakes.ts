import type { CheckoutParams, RefundParams, StripeEventLite, StripeGateway } from "../_shared/stripe.ts";
import type { EmailMessage, Mailer } from "../_shared/mailer.ts";
import type { PushMessage, Pusher, PushTicket } from "../_shared/push.ts";

export function memoryMailer(): Mailer & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    send(m: EmailMessage) {
      sent.push(m);
      return Promise.resolve();
    },
  };
}

type FakeStripe = StripeGateway & {
  sessions: CheckoutParams[];
  expired: string[];
  statuses: Map<string, "open" | "expired" | "complete">;
  refunds: RefundParams[];
  refundStatus: string;
  refundError: Error | null;
  onRefund: (() => Promise<void>) | null;
};

export function fakeStripe(): FakeStripe {
  const refundIds = new Map<string, string>(); // idempotency key -> refund id, as Stripe does
  const fake: FakeStripe = {
    sessions: [],
    expired: [],
    statuses: new Map(),
    refunds: [],
    refundStatus: "succeeded",
    refundError: null,
    onRefund: null,
    createCheckoutSession(p) {
      fake.sessions.push(p);
      const id = `cs_test_${crypto.randomUUID()}`;
      return Promise.resolve({ id, url: `https://checkout.stripe.test/${id}` });
    },
    expireSession(id) {
      fake.expired.push(id);
      return Promise.resolve();
    },
    retrieveSessionStatus(id) {
      return Promise.resolve(fake.statuses.get(id) ?? "open");
    },
    async createRefund(p) {
      if (fake.refundError) throw fake.refundError;
      fake.refunds.push(p);
      if (fake.onRefund) await fake.onRefund();
      const id = refundIds.get(p.idempotencyKey) ?? `re_test_${crypto.randomUUID()}`;
      refundIds.set(p.idempotencyKey, id);
      return { id, status: fake.refundStatus };
    },
    parseWebhook(payload, signature) {
      if (signature !== "valid") return Promise.reject(new Error("bad signature"));
      return Promise.resolve(JSON.parse(payload) as StripeEventLite);
    },
  };
  return fake;
}

export function memoryPusher(
  respond: (m: PushMessage) => PushTicket = () => ({ status: "ok", id: "t" }),
): Pusher & { batches: PushMessage[][] } {
  const batches: PushMessage[][] = [];
  return {
    batches,
    send(messages) {
      batches.push(messages);
      return Promise.resolve(messages.map(respond));
    },
  };
}
