import { type Db, serviceClient, userClient } from "../_shared/clients.ts";
import { requireUser } from "../_shared/auth.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, json, requireMethod } from "../_shared/http.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";

export interface CertificateUrlDeps extends BaseDeps {
  rateLimit?: number; // requests per IP per hour, default 30
}

const URL_TTL_SECONDS = 300;
// Record ID formats are configurable; they only ever contain letters, digits and - _ . /
const RECORD_ID_RE = /^[\w./-]{1,64}$/;

// The PDF prints the holder name. Without the applicant's active public_registry consent only the
// applicant and staff may download it (the public registry shows "name hidden").
async function requireCertificateAccess(deps: CertificateUrlDeps, svc: Db, req: Request, applicantId: string) {
  const { data: shown, error } = await svc.rpc("has_current_consent", { p_uid: applicantId, p_purpose: "public_registry" });
  if (error) throw fromDbError(error);
  if (shown === true) return;
  if (!req.headers.get("Authorization")) throw new HttpError(403, "FORBIDDEN");
  const user = await requireUser(deps, req);
  if (user.id === applicantId) return;
  // is_staff requires aal2 and a current pd_processing consent
  const { data: staff, error: staffError } = await userClient(deps, req).rpc("is_staff");
  if (staffError) throw fromDbError(staffError);
  if (staff !== true) throw new HttpError(403, "FORBIDDEN");
}

export function makeHandler(deps: CertificateUrlDeps) {
  return handle(async (req) => {
    requireMethod(req, "GET");
    const svc = serviceClient(deps);
    await enforceRateLimit(svc, `certificate-url:${clientIp(req) ?? "unknown"}`, deps.rateLimit ?? 30, 3600);

    const recordId = new URL(req.url).searchParams.get("record_id")?.trim() ?? "";
    if (!RECORD_ID_RE.test(recordId)) throw new HttpError(400, "BAD_REQUEST");

    const { data: rec, error } = await svc.from("records").select("id, status, published, application_id")
      .eq("record_id", recordId).maybeSingle();
    if (error) throw fromDbError(error);
    if (!rec || !rec.published) throw new HttpError(404, "RECORD_NOT_FOUND");
    if (rec.status === "cancelled") throw new HttpError(410, "RECORD_CANCELLED");
    const { data: app, error: appError } = await svc.from("applications").select("applicant_id")
      .eq("id", rec.application_id).single();
    if (appError) throw fromDbError(appError);
    await requireCertificateAccess(deps, svc, req, app.applicant_id);

    const { data: cert, error: certError } = await svc.from("certificates").select("certificate_number, pdf_path")
      .eq("record_pk", rec.id).is("revoked_at", null).maybeSingle();
    if (certError) throw fromDbError(certError);
    if (!cert?.pdf_path) throw new HttpError(404, "CERTIFICATE_NOT_FOUND");

    const { data: signed, error: signError } = await svc.storage.from("certificates")
      .createSignedUrl(cert.pdf_path, URL_TTL_SECONDS, { download: `${cert.certificate_number}.pdf` });
    if (signError || !signed) throw new HttpError(500, "INTERNAL", signError?.message);
    return json({ url: signed.signedUrl, certificate_number: cert.certificate_number, expires_in: URL_TTL_SECONDS });
  });
}
