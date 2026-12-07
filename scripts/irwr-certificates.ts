// Builds and signs the PDF of every imported IRWR record whose certificate has none yet
// (the certificate rows come from supabase/import/irwr_records.sql). Safe to re-run.
// --force rebuilds the existing PDFs too, under the same numbers: use it after CERT_LINK_BASE changes the QR target.
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… SUPABASE_ANON_KEY=… CERT_SIGNING_KEY=… APP_LINK_BASE=… [CERT_LINK_BASE=…] npm run irwr:certificates [-- --force]
import { baseDepsFromEnv, requireEnv } from "../supabase/functions/_shared/env.ts";
import { serviceClient } from "../supabase/functions/_shared/clients.ts";
import { type CertificateRow, ensureCertificatePdf, type RecordRow } from "../supabase/functions/_shared/certificate-issue.ts";

export const parseForce = (args: readonly string[]): boolean => args.includes("--force");

/** A certificate without a PDF always; one with a PDF only under --force. */
export const needsBuild = (cert: Pick<CertificateRow, "pdf_path"> | null, force: boolean): boolean => !!cert && (force || !cert.pdf_path);

async function main() {
  const force = parseForce(Deno.args);
  const svc = serviceClient(baseDepsFromEnv());
  const deps = {
    signingKey: requireEnv("CERT_SIGNING_KEY"),
    linkBase: requireEnv("APP_LINK_BASE"),
    certLinkBase: Deno.env.get("CERT_LINK_BASE") ?? "",
  };

  const { data: records, error } = await svc.from("records").select("*").like("record_id", "IRWR-%").order("record_id");
  if (error) throw error;

  let done = 0;
  const failed: string[] = [];
  for (const record of records as RecordRow[]) {
    const { data: cert, error: certError } = await svc.from("certificates").select("*")
      .eq("record_pk", record.id).is("revoked_at", null).maybeSingle();
    if (certError) throw certError;
    if (!needsBuild(cert, force)) continue;
    try {
      await ensureCertificatePdf(deps, svc, record, cert as CertificateRow, { force });
      done++;
    } catch (e) {
      failed.push(`${record.record_id}: ${e instanceof Error ? e.message : e}`);
    }
  }
  console.log(`PDFs built ${done}, failed ${failed.length}`);
  for (const f of failed) console.log(`  ✗ ${f}`);
  if (failed.length) Deno.exit(1);
}

if (import.meta.main) await main();
