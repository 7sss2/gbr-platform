import { assertEquals, assertNotEquals } from "@std/assert";
import { type CertificateRow, certificateTitle, certificateVerifyUrl, ensureCertificatePdf, type RecordRow } from "../_shared/certificate-issue.ts";
import { serviceClient } from "../_shared/clients.ts";
import { certifiedRecord, localDeps } from "./helpers.ts";

Deno.test("the certificate title follows the applicant's language, then English, then any", () => {
  assertEquals(certificateTitle({ en: "A", ru: "Б" }, "ru"), { locale: "ru", title: "Б" });
  assertEquals(certificateTitle({ en: "A", ru: "Б" }, "kk"), { locale: "en", title: "A" });
  assertEquals(certificateTitle({ ru: "Б" }, "en"), { locale: "ru", title: "Б" });
  assertEquals(certificateTitle({}, "en"), { locale: "en", title: "" });
});

Deno.test("the QR target uses CERT_LINK_BASE when set, else APP_LINK_BASE", () => {
  const app = { linkBase: "https://portal.example" };
  assertEquals(certificateVerifyUrl(app, "IRWR-00007"), "https://portal.example/r/IRWR-00007");
  assertEquals(certificateVerifyUrl({ ...app, certLinkBase: "" }, "IRWR-00007"), "https://portal.example/r/IRWR-00007");
  assertEquals(certificateVerifyUrl({ ...app, certLinkBase: "https://site.example" }, "A B"), "https://site.example/r/A%20B");
});

async function issued() {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  const svc = serviceClient(d);
  const load = async () => {
    const { data: record, error } = await svc.from("records").select("*").eq("record_id", rec.recordId).single();
    if (error) throw error;
    const { data: cert, error: certError } = await svc.from("certificates").select("*").eq("record_pk", record.id).is("revoked_at", null).single();
    if (certError) throw certError;
    return { record: record as RecordRow, cert: cert as CertificateRow };
  };
  const pdfBytes = async (path: string) => {
    const { data, error } = await svc.storage.from("certificates").download(path);
    if (error) throw error;
    return new Uint8Array(await data.arrayBuffer());
  };
  return { svc, keys: rec.keys, load, pdfBytes };
}

Deno.test("force rebuilds an existing PDF under the same number; without it the PDF stays", async () => {
  const s = await issued();
  const first = { signingKey: s.keys.privateKey, linkBase: "https://portal.example" };
  const { record, cert } = await s.load();
  await ensureCertificatePdf(first, s.svc, record, cert);
  const built = await s.load();
  const path = built.cert.pdf_path!;
  const before = await s.pdfBytes(path);

  // the QR target is the only change, and the signed payload does not hold it
  const site = { ...first, certLinkBase: "https://site.example" };
  await ensureCertificatePdf(site, s.svc, built.record, built.cert);
  assertEquals(await s.pdfBytes(path), before);

  await ensureCertificatePdf(site, s.svc, built.record, built.cert, { force: true });
  const forced = await s.load();
  assertEquals(forced.cert.pdf_path, path);
  assertEquals(forced.cert.certificate_number, built.cert.certificate_number);
  assertEquals(forced.cert.signature, built.cert.signature);
  assertNotEquals(await s.pdfBytes(path), before);
});
