import { requireUser } from "../_shared/auth.ts";
import { type Db, serviceClient, userClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, isUuid, json, readJson, requestId, requireMethod } from "../_shared/http.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";
import { type CertificateDeps, type CertificateRow, ensureCertificatePdf, type RecordRow } from "../_shared/certificate-issue.ts";
import type { Database } from "../_shared/database.types.ts";

type Json = Database["public"]["Functions"]["record_update"]["Args"]["p_changes"];

export interface RecordManageDeps extends BaseDeps, CertificateDeps {}

const REASON_MIN = 5;
const REASON_MAX = 500;
const ACTIONS = ["update", "cancel", "regenerate", "create", "set_published", "set_presentation"] as const;
type Action = (typeof ACTIONS)[number];

interface Body { action?: unknown; record?: unknown; changes?: unknown; reason?: unknown; input?: unknown; published?: unknown }

// characters, not UTF-16 units: the database counts the same way
const validReason = (r: string) => [...r].length >= REASON_MIN && [...r].length <= REASON_MAX;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

async function loadRecord(svc: Db, id: string): Promise<RecordRow> {
  const { data, error } = await svc.from("records").select("*").eq("id", id).maybeSingle();
  if (error) throw fromDbError(error);
  if (!data) throw new HttpError(404, "RECORD_NOT_FOUND");
  return data;
}

async function currentCertificate(svc: Db, recordPk: string): Promise<CertificateRow | null> {
  const { data, error } = await svc.from("certificates").select("*").eq("record_pk", recordPk).is("revoked_at", null).maybeSingle();
  if (error) throw fromDbError(error);
  return data;
}

export function makeHandler(deps: RecordManageDeps) {
  async function createRecord(req: Request, actor: string, svc: Db, body: Body) {
    if (!isObject(body.input)) throw new HttpError(400, "BAD_REQUEST");
    const { data: recordPk, error } = await svc.rpc("record_create", { p_input: body.input as Json, p_actor: actor });
    if (error) throw fromDbError(error);
    const record = await loadRecord(svc, recordPk);
    const cert = await currentCertificate(svc, recordPk);
    let pdf: "ok" | "failed" = "ok";
    try {
      if (!cert) throw new Error("no current certificate after the creation");
      await ensureCertificatePdf(deps, svc, record, cert);
    } catch (e) {
      // the record exists; "Generate PDF" (regenerate) finishes the job
      console.error("certificate PDF failed", e);
      pdf = "failed";
      const { error: logError } = await svc.rpc("log_action_as", {
        p_actor: actor,
        p_action: "certificate_pdf_failed",
        p_entity: "certificates",
        p_entity_id: cert?.id ?? recordPk,
        p_data: { record_id: record.record_id, error: e instanceof Error ? e.message : String(e) },
        p_ip: clientIp(req),
        p_request_id: requestId(req),
      });
      if (logError) console.error("certificate_pdf_failed not logged", logError);
    }
    return json({ record: recordPk, record_id: record.record_id, certificate_number: cert?.certificate_number ?? null, pdf });
  }

  return handle(async (req) => {
    requireMethod(req, "POST");
    const caller = await requireUser(deps, req);
    // has_role requires aal2, so a super admin without MFA is refused too
    const { data: isAdmin, error: roleError } = await userClient(deps, req).rpc("has_role", { r: "super_admin" });
    if (roleError) throw fromDbError(roleError);
    if (isAdmin !== true) throw new HttpError(403, "FORBIDDEN");
    const svc = serviceClient(deps);
    // before validation: malformed requests count too
    await enforceRateLimit(svc, `record-manage:${caller.id}`, 30, 3600);

    const body = await readJson<Body>(req);
    const action = body.action as Action;
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!ACTIONS.includes(action)) throw new HttpError(400, "BAD_REQUEST");
    if (action === "create") return await createRecord(req, caller.id, svc, body);
    if (!isUuid(body.record)) throw new HttpError(400, "BAD_REQUEST");
    if (action !== "regenerate" && !validReason(reason)) throw new HttpError(400, "BAD_REQUEST");
    if ((action === "update" || action === "set_presentation") && !isObject(body.changes)) throw new HttpError(400, "BAD_REQUEST");
    if (action === "set_published" && typeof body.published !== "boolean") throw new HttpError(400, "BAD_REQUEST");
    const recordPk = body.record;

    if (action === "set_published") {
      const { error } = await svc.rpc("record_set_published", {
        p_record: recordPk, p_published: body.published as boolean, p_reason: reason, p_actor: caller.id,
      });
      if (error) throw fromDbError(error);
      return json({ published: body.published });
    }

    if (action === "set_presentation") {
      const { error } = await svc.rpc("record_set_presentation", {
        p_record: recordPk, p_changes: body.changes as Json, p_reason: reason, p_actor: caller.id,
      });
      if (error) throw fromDbError(error);
      return json({ ok: true });
    }

    if (action === "cancel") {
      const { data, error } = await svc.rpc("record_cancel", { p_record: recordPk, p_reason: reason, p_actor: caller.id });
      if (error) throw fromDbError(error);
      return json({ record_id: data.record_id, status: data.status });
    }

    if (action === "regenerate") {
      const record = await loadRecord(svc, recordPk);
      if (record.status === "cancelled") throw new HttpError(409, "RECORD_CANCELLED");
      const cert = await currentCertificate(svc, recordPk);
      if (!cert) throw new HttpError(404, "CERTIFICATE_NOT_FOUND");
      try {
        await ensureCertificatePdf(deps, svc, record, cert);
      } catch (e) {
        console.error("certificate PDF failed", e);
        throw new HttpError(502, "PDF_FAILED");
      }
      return json({ certificate_number: cert.certificate_number, pdf: "ok" });
    }

    const { data: rows, error } = await svc.rpc("record_update", {
      p_record: recordPk, p_changes: body.changes as Json, p_reason: reason, p_actor: caller.id,
    });
    if (error) throw fromDbError(error);
    const done = rows[0];
    const record = await loadRecord(svc, recordPk);
    const cert = await currentCertificate(svc, recordPk);
    let pdf: "ok" | "failed" = "ok";
    try {
      if (!cert) throw new Error("no current certificate after the update");
      await ensureCertificatePdf(deps, svc, record, cert);
    } catch (e) {
      // the correction and the new number are saved; "Generate PDF" (regenerate) finishes the job
      console.error("certificate PDF failed", e);
      pdf = "failed";
      const { error: logError } = await svc.rpc("log_action_as", {
        p_actor: caller.id,
        p_action: "certificate_pdf_failed",
        p_entity: "certificates",
        p_entity_id: done.certificate_id,
        p_data: { record_id: done.record_id, certificate_number: done.certificate_number, error: e instanceof Error ? e.message : String(e) },
        p_ip: clientIp(req),
        p_request_id: requestId(req),
      });
      if (logError) console.error("certificate_pdf_failed not logged", logError);
    }
    return json({
      record_id: done.record_id,
      certificate_number: done.certificate_number,
      previous_certificate_number: done.previous_certificate_number,
      pdf,
    });
  });
}
