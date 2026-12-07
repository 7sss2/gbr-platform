import { type Db, serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { fromDbError, handle, HttpError, json, requireMethod } from "../_shared/http.ts";
import { mapStripeEvent, type StripeEventLite, type StripeGateway } from "../_shared/stripe.ts";

export interface WebhookDeps extends BaseDeps {
  stripe: StripeGateway;
}

const ACKNOWLEDGED_DB_ERRORS = ["INVALID_PAYMENT_TRANSITION", "PAYMENT_NOT_FOUND"];

async function sessionForIntent(svc: Db, intent: string): Promise<string | null> {
  const { data, error } = await svc.from("payments").select("stripe_session_id").eq("stripe_payment_intent", intent).maybeSingle();
  if (error) throw fromDbError(error);
  return data?.stripe_session_id ?? null;
}

async function notifyPaid(svc: Db, payment: { application_id: string; amount: number; currency: string }) {
  const { count, error: countError } = await svc.from("notifications").select("id", { count: "exact", head: true })
    .eq("type", "payment_received").eq("payload->>application_id", payment.application_id);
  if (countError) throw fromDbError(countError);
  if (count && count > 0) return;
  const { data: app, error } = await svc.from("applications").select("applicant_id").eq("id", payment.application_id).single();
  if (error) throw fromDbError(error);
  const { error: insertError } = await svc.from("notifications").insert({
    user_id: app.applicant_id,
    type: "payment_received",
    payload: { application_id: payment.application_id, amount: payment.amount, currency: payment.currency },
  });
  if (insertError) throw fromDbError(insertError);
}

async function refundFailed(svc: Db, action: { paymentIntent: string; refundId: string; reason: string | null }, eventId: string) {
  // one transaction: a redelivered or concurrent event is logged and notified once
  const { error } = await svc.rpc("payment_refund_failed", {
    p_intent: action.paymentIntent,
    p_event_id: eventId,
    p_refund_id: action.refundId,
    p_reason: action.reason ?? undefined,
  });
  if (error) throw fromDbError(error);
}

export function makeHandler(deps: WebhookDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const signature = req.headers.get("stripe-signature");
    if (!signature) throw new HttpError(400, "BAD_SIGNATURE");
    const payload = await req.text();
    let ev: StripeEventLite;
    try {
      ev = await deps.stripe.parseWebhook(payload, signature);
    } catch {
      throw new HttpError(400, "BAD_SIGNATURE");
    }

    const svc = serviceClient(deps);
    const action = mapStripeEvent(ev);
    if (action.kind === "mark") {
      const sessionId = action.lookup === "session" ? action.key : await sessionForIntent(svc, action.key);
      if (sessionId) {
        const { data: before, error: beforeError } = await svc.from("payments")
          .select("status, application_id, amount, currency").eq("stripe_session_id", sessionId).maybeSingle();
        if (beforeError) throw fromDbError(beforeError);
        // mark first; only record the event once the payment row reflects it
        const { data: after, error } = await svc.rpc("mark_payment", {
          p_session_id: sessionId,
          p_status: action.status,
          p_payment_intent: action.paymentIntent ?? undefined,
          p_receipt_url: action.receiptUrl ?? undefined,
        });
        if (error) {
          if (!ACKNOWLEDGED_DB_ERRORS.includes(error.message)) throw fromDbError(error);
          const { error: logError } = await svc.rpc("log_action_as", {
            p_action: "stripe_event_rejected",
            p_entity: "payments",
            p_entity_id: sessionId,
            p_reason: error.message,
            p_data: { event_id: ev.id, type: ev.type },
          });
          if (logError) throw fromDbError(logError);
        } else if (before && (after as { status: string }).status === "paid" && action.status === "paid") {
          await notifyPaid(svc, before);
        }
      }
    }
    if (action.kind === "refund_failed") await refundFailed(svc, action, ev.id);

    const { error: recordError } = await svc.rpc("record_stripe_event", { p_event_id: ev.id, p_type: ev.type });
    if (recordError) throw fromDbError(recordError);
    return json({ received: true });
  });
}
