// Builds, signs and stores the PDF of a certificate. Used by the record issue flow (first certificate) and
// record-manage (a reissue, or a PDF that failed before).
import type { Db } from "./clients.ts";
import { fromDbError, HttpError } from "./http.ts";
import {
  buildCertificatePdf,
  type CertificateAssets,
  canonicalPayload,
  type CertificateData,
  loadCertificateAssets,
  signPayload,
} from "./certificate.ts";
import type { Database } from "./database.types.ts";

export type RecordRow = Database["public"]["Tables"]["records"]["Row"];
export type CertificateRow = Database["public"]["Tables"]["certificates"]["Row"];

export interface CertificateDeps {
  signingKey: string; // base64 PKCS8 Ed25519 (CERT_SIGNING_KEY)
  linkBase: string; // APP_LINK_BASE: the QR target when certLinkBase is empty
  certLinkBase?: string; // CERT_LINK_BASE: the QR target only, {certLinkBase}/r/{record_id}
  loadAssets?: () => Promise<CertificateAssets>;
}

export function certificatePath(recordId: string, certificateNumber: string): string {
  return `${recordId}/${certificateNumber}.pdf`;
}

/** The address behind the QR code. CERT_LINK_BASE is for this link only: applicant links stay on APP_LINK_BASE. */
export function certificateVerifyUrl(deps: Pick<CertificateDeps, "linkBase" | "certLinkBase">, recordId: string): string {
  return `${deps.certLinkBase || deps.linkBase}/r/${encodeURIComponent(recordId)}`;
}

/** The applicant's language, then English, then any language the record has. */
export function certificateTitle(titles: Record<string, string>, locale: string | null): { locale: string; title: string } {
  if (locale && titles[locale]) return { locale, title: titles[locale] };
  if (titles.en) return { locale: "en", title: titles.en };
  const [first] = Object.entries(titles);
  return first ? { locale: first[0], title: first[1] } : { locale: "en", title: "" };
}

async function applicantLocale(svc: Db, applicationId: string): Promise<string | null> {
  const { data: app, error } = await svc.from("applications").select("applicant_id").eq("id", applicationId).maybeSingle();
  if (error) throw fromDbError(error);
  if (!app) return null;
  const { data: profile, error: profileError } = await svc.from("profiles").select("locale").eq("id", app.applicant_id).maybeSingle();
  if (profileError) throw fromDbError(profileError);
  return profile?.locale ?? null;
}

/** No-op when the certificate already has its PDF, so retries are safe; `force` rebuilds it under the same number. */
export async function ensureCertificatePdf(
  deps: CertificateDeps,
  svc: Db,
  record: RecordRow,
  cert: CertificateRow,
  { force = false }: { force?: boolean } = {},
): Promise<void> {
  if (cert.pdf_path && !force) return;

  const { locale, title } = certificateTitle(record.public_title as Record<string, string>, await applicantLocale(svc, record.application_id));
  let category = "";
  if (record.category_id) {
    const { data, error } = await svc.from("record_categories").select("name").eq("id", record.category_id).single();
    if (error) throw fromDbError(error);
    const names = data.name as Record<string, string>;
    category = names[locale] ?? names.en ?? "";
  }

  const data: CertificateData = {
    certificateNumber: cert.certificate_number,
    recordId: record.record_id,
    holderName: record.holder_name,
    title,
    result: record.result ?? "",
    recordDate: record.record_date ?? record.date_text ?? "",
    location: record.location ?? "",
    category,
    issuedAt: cert.issued_at.slice(0, 10),
    verifyUrl: certificateVerifyUrl(deps, record.record_id),
  };
  const signature = await signPayload(canonicalPayload(data), deps.signingKey);
  const pdf = await buildCertificatePdf(data, await (deps.loadAssets ?? loadCertificateAssets)(), signature);

  const path = certificatePath(record.record_id, cert.certificate_number);
  // upsert: a retry after a failed DB update overwrites its own unlinked upload; force replaces the old file
  const up = await svc.storage.from("certificates").upload(path, pdf, { contentType: "application/pdf", upsert: true });
  if (up.error) throw new HttpError(500, "INTERNAL", up.error.message);

  const saved = svc.from("certificates").update({ pdf_path: path, signature }).eq("id", cert.id);
  const { error } = await (force ? saved : saved.is("pdf_path", null));
  if (error) throw fromDbError(error);
}
