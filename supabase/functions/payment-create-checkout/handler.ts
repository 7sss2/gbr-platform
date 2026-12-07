import { serviceClient, userClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, isUuid, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { requireConsent, requireUser } from "../_shared/auth.ts";
import type { StripeGateway } from "../_shared/stripe.ts";
import { holderName } from "../_shared/holder.ts";

// Stripe is a provider abroad: the line item carries no record title or applicant name.
const CHECKOUT_DESCRIPTION = "GBR application fee";

export interface CheckoutDeps extends BaseDeps {
  stripe: StripeGateway;
  successUrl: string;
  cancelUrl: string;
}

export function makeHandler(deps: CheckoutDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    const user = await requireUser(deps, req);
    await requireConsent(userClient(deps, req), user.id);
    const { application_id } = await readJson<{ application_id?: string }>(req);
    if (!isUuid(application_id)) throw new HttpError(400, "BAD_REQUEST");

    const db = userClient(deps, req);
    const { data: app, error } = await db.from("applications")
      .select("id, applicant_id, organization_id, status, category_id").eq("id", application_id).maybeSingle();
    if (error) throw fromDbError(error);
    if (!app) throw new HttpError(404, "APPLICATION_NOT_FOUND");
    if (app.applicant_id !== user.id) throw new HttpError(403, "FORBIDDEN");
    if (app.status !== "draft") throw new HttpError(409, "NOT_DRAFT");
    if (!app.category_id) throw new HttpError(422, "CATEGORY_REQUIRED");

    const { data: feeRows, error: feeError } = await db.rpc("application_fee", { p_app: application_id });
    if (feeError) throw fromDbError(feeError);
    const fee = (feeRows as { amount: number; currency: string }[])[0];
    if (!fee) throw new HttpError(422, "CATEGORY_REQUIRED");

    const svc = serviceClient(deps);
    // submit snapshots the holder name and refuses an empty one: refuse before the applicant pays
    if (!(await holderName(svc, app))) throw new HttpError(422, "APPLICANT_NAME_REQUIRED");
    const { data: active, error: activeError } = await svc.from("payments")
      .select("status, stripe_session_id").eq("application_id", application_id).in("status", ["pending", "paid"]).maybeSingle();
    if (activeError) throw fromDbError(activeError);
    if (active?.status === "paid") throw new HttpError(409, "ALREADY_PAID");
    if (active?.status === "pending" && active.stripe_session_id) {
      const state = await deps.stripe.retrieveSessionStatus(active.stripe_session_id);
      if (state === "complete") throw new HttpError(409, "PAYMENT_IN_PROGRESS");
      if (state === "open") await deps.stripe.expireSession(active.stripe_session_id);
      const { error: markError } = await svc.rpc("mark_payment", {
        p_session_id: active.stripe_session_id,
        p_status: "failed",
        p_failure_reason: "superseded by a new checkout",
      });
      if (markError) throw fromDbError(markError);
    }

    const session = await deps.stripe.createCheckoutSession({
      applicationId: application_id,
      amount: fee.amount,
      currency: fee.currency,
      customerEmail: user.email,
      description: CHECKOUT_DESCRIPTION,
      successUrl: deps.successUrl,
      cancelUrl: deps.cancelUrl,
    });

    const { error: insertError } = await svc.from("payments").insert({
      application_id,
      amount: fee.amount,
      currency: fee.currency,
      stripe_session_id: session.id,
    });
    if (insertError) {
      await deps.stripe.expireSession(session.id);
      if (insertError.code === "23505") throw new HttpError(409, "PAYMENT_IN_PROGRESS");
      throw fromDbError(insertError);
    }

    const { error: logError } = await svc.rpc("log_action_as", {
      p_actor: user.id,
      p_action: "checkout_created",
      p_entity: "payments",
      p_entity_id: session.id,
      p_data: { amount: fee.amount, currency: fee.currency },
      p_ip: clientIp(req),
      p_request_id: requestId(req),
    });
    if (logError) throw fromDbError(logError);
    return json({ url: session.url, session_id: session.id });
  });
}
