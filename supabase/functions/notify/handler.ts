import { serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { fromDbError, handle, HttpError, isUuid, json, readJson, requireMethod } from "../_shared/http.ts";
import { timingSafeEqual } from "../_shared/crypto.ts";
import { type EmailType, renderEmail } from "../_shared/email-templates.ts";
import type { Mailer } from "../_shared/mailer.ts";
import type { Pusher } from "../_shared/push.ts";

export interface NotifyDeps extends BaseDeps {
  mailer: Mailer;
  linkBase?: string; // applicant case link {linkBase}/a/{application_id}; empty = no link in the e-mail
  portalUrl?: string; // staff case link {portalUrl}/case/{application_id}; empty = no link in the e-mail
  pusher: Pusher; // Expo push for the pushed types
  inboxEmail?: string; // staff inbox for new record requests; empty = inbox e-mail is skipped and logged
}

// Sent to GBR staff: they open cases in the web portal, not in the app.
const STAFF_TYPES = ["case_assigned", "committee_review"];

// Sent to finance and super admins about a payment: the link opens it in the portal.
const PAYMENT_STAFF_TYPES = ["refund_failed", "refund_after_decision"];

// Sent to the applicant when GBR corrects (reissues the certificate of) or cancels their record.
const RECORD_TYPES = ["record_updated", "record_cancelled"];

// Sent to the applicant about their record request; request_new (to admins) is covered by the inbox e-mail.
const REQUEST_TYPES = ["request_received", "request_status_changed"];

// Pushed to the app: a new request to the admins, a status change to the applicant.
const PUSH_TYPES = ["request_new", "request_status_changed"];

// A submission passes submitted → pre_check → under_review in one request; only the last step is e-mailed.
export const EMAILED_STATUSES = [
  "draft",
  "under_review",
  "additional_evidence",
  "committee_review",
  "approved",
  "rejected",
  "appeal",
  "certified",
];

function formatAmount(amount: unknown, currency: unknown): string {
  const cents = typeof amount === "number" ? amount : Number.NaN;
  if (!Number.isFinite(cents) || typeof currency !== "string" || !currency) return "—";
  return `${(cents / 100).toFixed(2)} ${currency}`;
}

function formatUtc(iso: string): string {
  return `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function makeHandler(deps: NotifyDeps) {
  return handle(async (req) => {
    requireMethod(req, "POST");
    if (!timingSafeEqual(req.headers.get("Authorization") ?? "", `Bearer ${deps.serviceKey}`)) {
      throw new HttpError(401, "UNAUTHENTICATED");
    }
    const { notification_id, request_id } = await readJson<{ notification_id?: string; request_id?: string }>(req);
    const svc = serviceClient(deps);
    if (request_id !== undefined) {
      if (!isUuid(request_id)) throw new HttpError(400, "BAD_REQUEST");
      return await emailInbox(svc, deps, request_id);
    }
    if (!isUuid(notification_id)) throw new HttpError(400, "BAD_REQUEST");

    const { data: n, error } = await svc.from("notifications")
      .select("id, user_id, type, payload, emailed_at, pushed_at").eq("id", notification_id).maybeSingle();
    if (error) throw fromDbError(error);
    if (!n) throw new HttpError(404, "NOTIFICATION_NOT_FOUND");

    // Push and e-mail are independent parts: a push failure must not stop the e-mail, and the call then fails
    // with PUSH_FAILED so the row stays undelivered for the retry job.
    const push = PUSH_TYPES.includes(n.type) && !n.pushed_at ? await pushPart(svc, deps, n) : "done";
    const mail = await emailPart(svc, deps, n);
    if (push === "failed") throw new HttpError(502, "PUSH_FAILED");
    // delivered_at marks a notification notify has finished with; a failed call or a lost claim leaves it null
    if (push === "done" && mail.done) {
      const { error: doneError } = await svc.from("notifications")
        .update({ delivered_at: new Date().toISOString() }).eq("id", n.id);
      if (doneError) throw fromDbError(doneError);
    }
    return json(mail.body);
  });
}

type Svc = ReturnType<typeof serviceClient>;
type Notification = {
  id: string;
  user_id: string;
  type: string;
  payload: unknown;
  emailed_at: string | null;
  pushed_at: string | null;
};

// "lost": another call is pushing this notification and owns the outcome.
async function pushPart(svc: Svc, deps: NotifyDeps, n: Notification): Promise<"done" | "failed" | "lost"> {
  const { data: profile, error: profileError } = await svc.from("profiles")
    .select("locale, deleted_at").eq("id", n.user_id).maybeSingle();
  if (profileError) throw fromDbError(profileError);
  if (!profile || profile.deleted_at) return "done";
  const { data: tokens, error: tokensError } = await svc.from("push_tokens").select("token").eq("user_id", n.user_id);
  if (tokensError) throw fromDbError(tokensError);
  if (!tokens?.length) return "done";

  const payload = n.payload as Record<string, unknown>;
  const mail = renderEmail(n.type as EmailType, profile.locale, { status: String(payload.to ?? "") });
  const requestId = String(payload.request_id ?? "");
  const messages = tokens.map((t) => ({
    to: t.token,
    title: mail.subject,
    body: mail.text.split("\n\n")[0],
    data: { request_id: requestId },
  }));

  // claim first, release if the push fails: concurrent or repeated deliveries push once
  const { data: claimed, error: claimError } = await svc.from("notifications")
    .update({ pushed_at: new Date().toISOString() }).eq("id", n.id).is("pushed_at", null).select("id");
  if (claimError) throw fromDbError(claimError);
  if (!claimed?.length) return "lost";
  const release = async () => {
    const { error: releaseError } = await svc.from("notifications").update({ pushed_at: null }).eq("id", n.id);
    if (releaseError) throw fromDbError(releaseError);
  };
  let tickets;
  try {
    tickets = await deps.pusher.send(messages);
  } catch (e) {
    console.warn(`push for notification ${n.id} failed: ${e instanceof Error ? e.message : String(e)}`);
    await release();
    return "failed";
  }
  const isGone = (i: number) => tickets[i]?.status === "error" && tickets[i]?.details?.error === "DeviceNotRegistered";
  const gone = messages.filter((_, i) => isGone(i)).map((m) => m.to);
  if (gone.length) {
    const { error: deleteError } = await svc.from("push_tokens").delete().in("token", gone);
    if (deleteError) throw fromDbError(deleteError);
  }
  const accepted = messages.filter((_, i) => tickets[i]?.status === "ok").length;
  // every ticket failed for a reason other than a dead token: nothing reached a device, try again later
  if (accepted === 0 && gone.length < messages.length) {
    console.warn(`push for notification ${n.id}: no message was accepted`);
    await release();
    return "failed";
  }
  return "done";
}

async function emailPart(svc: Svc, deps: NotifyDeps, n: Notification): Promise<{ body: Record<string, unknown>; done: boolean }> {
    const skip = (reason: string) => ({ body: { sent: false, reason }, done: true });
    if (n.emailed_at) return skip("ALREADY_EMAILED");

    const payload = n.payload as Record<string, unknown>;
    const emailed = ["payment_received", "message_received", "evidence_due", "application_withdrawn", ...RECORD_TYPES, ...REQUEST_TYPES, ...STAFF_TYPES, ...PAYMENT_STAFF_TYPES]
      .includes(n.type) ||
      (n.type === "status_changed" && EMAILED_STATUSES.includes(String(payload.to)));
    if (!emailed) return skip("NOT_EMAILED_TYPE");

    const { data: profile, error: profileError } = await svc.from("profiles")
      .select("locale, deleted_at").eq("id", n.user_id).maybeSingle();
    if (profileError) throw fromDbError(profileError);
    if (!profile || profile.deleted_at) return skip("RECIPIENT_DELETED");
    const { data: authUser, error: userError } = await svc.auth.admin.getUserById(n.user_id);
    if (userError) throw new HttpError(502, "USER_LOOKUP_FAILED");
    const to = authUser?.user?.email;
    if (!to) return skip("NO_EMAIL");

    const data: Record<string, string> = { record_title: "", application_number: "" };
    if (typeof payload.application_id === "string") {
      const { data: app, error: appError } = await svc.from("applications")
        .select("title, application_number").eq("id", payload.application_id).maybeSingle();
      if (appError) throw fromDbError(appError);
      data.record_title = app?.title ?? "";
      data.application_number = app?.application_number ?? "";
      const id = encodeURIComponent(payload.application_id);
      const portal = (deps.portalUrl ?? "").replace(/\/+$/, "");
      const base = (deps.linkBase ?? "").replace(/\/+$/, "");
      if (PAYMENT_STAFF_TYPES.includes(n.type)) {
        if (portal && typeof payload.payment_id === "string") {
          data.payment_url = `${portal}/admin/payments?open=${encodeURIComponent(payload.payment_id)}`;
        }
      } else if (STAFF_TYPES.includes(n.type)) {
        if (portal) data.case_url = `${portal}/case/${id}`;
      } else if (base) {
        data.case_url = `${base}/a/${id}`;
      }
    }
    if (n.type === "status_changed" || n.type === "request_status_changed") data.status = String(payload.to);
    else if (n.type === "evidence_due") data.due_date = formatUtc(String(payload.due_at));
    else if (n.type === "payment_received") data.amount = formatAmount(payload.amount, payload.currency);
    else if (n.type === "application_withdrawn") {
      data.amount = formatAmount(payload.amount, payload.currency);
      data.reason = typeof payload.reason === "string" && payload.reason ? payload.reason : "—";
    }
    if (RECORD_TYPES.includes(n.type)) {
      const text = (v: unknown) => (typeof v === "string" && v ? v : "—");
      data.record_id = text(payload.record_id);
      data.certificate_number = text(payload.certificate_number);
      data.previous_certificate_number = text(payload.previous_certificate_number);
      data.reason = text(payload.reason);
    }
    if (PAYMENT_STAFF_TYPES.includes(n.type)) {
      data.application_number = String(payload.application_number ?? data.application_number);
      data.reason = typeof payload.reason === "string" && payload.reason ? payload.reason : "—";
    }

    // render before claiming: a render error must not leave emailed_at set
    const mail = renderEmail(n.type as EmailType, profile.locale, data);

    // claim first: concurrent or repeated deliveries of the same notification send nothing
    const { data: claimed, error: claimError } = await svc.from("notifications")
      .update({ emailed_at: new Date().toISOString() }).eq("id", n.id).is("emailed_at", null).select("id");
    if (claimError) throw fromDbError(claimError);
    // lost claim: the winner is still sending and owns delivered_at (it may yet release on failure)
    if (!claimed?.length) return { body: { sent: false, reason: "ALREADY_EMAILED" }, done: false };

    try {
      await deps.mailer.send({ to, ...mail });
    } catch (e) {
      const { error: releaseError } = await svc.from("notifications").update({ emailed_at: null }).eq("id", n.id);
      if (releaseError) throw fromDbError(releaseError);
      throw new HttpError(502, "MAIL_FAILED", e instanceof Error ? e.message : String(e));
    }
    return { body: { sent: true }, done: true };
}

// The staff inbox e-mail for a new record request, in Russian whatever the applicant's locale.
async function emailInbox(svc: Svc, deps: NotifyDeps, requestId: string): Promise<Response> {
  const { data: r, error } = await svc.from("record_requests")
    .select("id, first_name, last_name, age, phone, email, description, guardian_name, guardian_phone, inbox_emailed_at, anonymised_at").eq("id", requestId).maybeSingle();
  if (error) throw fromDbError(error);
  if (!r) throw new HttpError(404, "REQUEST_NOT_FOUND");
  if (r.inbox_emailed_at) return json({ sent: false, reason: "ALREADY_EMAILED" });
  if (r.anonymised_at) return json({ sent: false, reason: "ANONYMISED" });
  const to = (deps.inboxEmail ?? "").trim();
  if (!to) {
    console.warn(`REQUESTS_INBOX_EMAIL is empty: the inbox e-mail for request ${r.id} was skipped`);
    return json({ sent: false, reason: "NO_INBOX" });
  }
  const portal = (deps.portalUrl ?? "").replace(/\/+$/, "");
  const mail = renderEmail("request_inbox", "ru", {
    first_name: r.first_name,
    last_name: r.last_name,
    age: String(r.age),
    phone: r.phone,
    email: r.email,
    description: r.description,
    // under 18 only (20261022000100_request_guardian.sql); an adult's request has none
    guardian: r.guardian_name ? `${r.guardian_name}, ${r.guardian_phone ?? ""}` : "—",
    request_url: portal ? `${portal}/requests/${encodeURIComponent(r.id)}` : "",
  });

  // claim first, release if the mail fails: same as notifications
  const { data: claimed, error: claimError } = await svc.from("record_requests")
    .update({ inbox_emailed_at: new Date().toISOString() }).eq("id", r.id).is("inbox_emailed_at", null).select("id");
  if (claimError) throw fromDbError(claimError);
  if (!claimed?.length) return json({ sent: false, reason: "ALREADY_EMAILED" });
  try {
    await deps.mailer.send({ to, ...mail });
  } catch (e) {
    const { error: releaseError } = await svc.from("record_requests").update({ inbox_emailed_at: null }).eq("id", r.id);
    if (releaseError) throw fromDbError(releaseError);
    throw new HttpError(502, "MAIL_FAILED", e instanceof Error ? e.message : String(e));
  }
  return json({ sent: true });
}
