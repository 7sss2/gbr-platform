import { requireUser } from "../_shared/auth.ts";
import { type Db, serviceClient, userClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, isUuid, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";
import type { StripeGateway } from "../_shared/stripe.ts";

export interface PaymentRefundDeps extends BaseDeps {
  stripe: StripeGateway;
}

const REASON_MIN = 5;
const REASON_MAX = 500;

// has_role requires aal2, so a finance user without MFA is refused here too.
async function isFinanceStaff(db: Db): Promise<boolean> {
  for (const r of ["finance", "super_admin"] as const) {
    const { data, error } = await db.rpc("has_role", { r });
    if (error) throw fromDbError(error);
    if (data === true) return true;
  }
  return false;
}

export function makeHandler(deps: PaymentRefundDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const caller = await requireUser(deps, req);
    if (!(await isFinanceStaff(userClient(deps, req)))) throw new HttpError(403, "FORBIDDEN");
    const svc = serviceClient(deps);
    // before validation: malformed requests count too
    await enforceRateLimit(svc, `payment-refund:${caller.id}`, 30, 3600);

    const body = await readJson<{ payment_id?: unknown; reason?: unknown }>(req);
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    // characters, not UTF-16 units, as payment_record_refund counts them: a mismatch would refund in Stripe and then fail
    const chars = [...reason].length;
    if (!isUuid(body.payment_id) || chars < REASON_MIN || chars > REASON_MAX) {
      throw new HttpError(400, "BAD_REQUEST");
    }
    const paymentId = body.payment_id;

    const { data: rows, error: checkError } = await svc.rpc("payment_refund_check", { p_payment: paymentId });
    if (checkError) throw fromDbError(checkError);
    const check = rows?.[0];
    if (!check) throw new HttpError(404, "PAYMENT_NOT_FOUND");

    let refund: { id: string; status: string };
    try {
      refund = await deps.stripe.createRefund({
        paymentIntent: check.payment_intent,
        idempotencyKey: `refund-${paymentId}`,
        metadata: { payment_id: paymentId, application_id: check.application_id },
      });
    } catch (e) {
      // the Stripe text stays in the log: it can name the card or the account
      console.error("stripe refund failed", e);
      throw new HttpError(502, "STRIPE_ERROR");
    }
    if (refund.status !== "succeeded" && refund.status !== "pending") {
      // Stripe has a refund object; keep its id so staff can follow it up in the dashboard
      const { error: logError } = await svc.rpc("log_action_as", {
        p_actor: caller.id,
        p_action: "refund_not_completed",
        p_entity: "payments",
        p_entity_id: paymentId,
        p_reason: reason,
        p_data: { stripe_refund_id: refund.id, status: refund.status },
        p_ip: clientIp(req),
        p_request_id: requestId(req),
      });
      if (logError) console.error("refund_not_completed not logged", logError);
      throw new HttpError(502, "STRIPE_ERROR");
    }

    const { data: payment, error: recordError } = await svc.rpc("payment_record_refund", {
      p_payment: paymentId, p_refund_id: refund.id, p_reason: reason, p_actor: caller.id,
    });
    if (recordError) {
      // Stripe has the money back; keep the reason so staff can match it with the webhook's record
      const { error: logError } = await svc.rpc("log_action_as", {
        p_actor: caller.id,
        p_action: "refund_record_failed",
        p_entity: "payments",
        p_entity_id: paymentId,
        p_reason: reason,
        p_data: { stripe_refund_id: refund.id, error: recordError.message },
        p_ip: clientIp(req),
        p_request_id: requestId(req),
      });
      if (logError) console.error("refund_record_failed not logged", logError);
      throw fromDbError(recordError);
    }

    const { data: app, error: appError } = await svc.from("applications").select("status").eq("id", check.application_id).single();
    if (appError) throw fromDbError(appError);
    return json({ payment, application_status: app.status });
  });
}
