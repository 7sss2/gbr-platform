import { assertEquals, assertMatch } from "@std/assert";
import { makeHandler } from "../certificate-url/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, certifiedRecord, createTestUser, localDeps, randomIp, superAdmin, withdrawConsent } from "./helpers.ts";

const ip = () => ({ "x-forwarded-for": randomIp() });

Deno.test("published record returns a working signed PDF URL", async () => {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  const r = await call(makeHandler(d), "certificate-url", { method: "GET", query: { record_id: rec.recordId }, headers: ip() });
  assertEquals(r.status, 200);
  assertEquals(r.body.certificate_number, rec.certificateNumber);
  assertEquals(r.body.expires_in, 300);
  const pdf = await fetch(String(r.body.url));
  assertEquals(pdf.status, 200);
  assertMatch(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 4)), /^%PDF/);
});

Deno.test("unknown and unpublished records are 404", async () => {
  const d = await localDeps();
  const handler = makeHandler(d);
  const unknown = await call(handler, "certificate-url", { method: "GET", query: { record_id: "GBR-WR-1999-XX-000000" }, headers: ip() });
  assertEquals(unknown.status, 404);
  assertEquals(unknown.body.error, "RECORD_NOT_FOUND");

  const rec = await certifiedRecord(d);
  await serviceClient(d).from("records").update({ published: false }).eq("record_id", rec.recordId);
  const hidden = await call(handler, "certificate-url", { method: "GET", query: { record_id: rec.recordId }, headers: ip() });
  assertEquals(hidden.status, 404);
});

Deno.test("cancelled record is 410", async () => {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  await serviceClient(d).from("records").update({ status: "cancelled", status_reason: "test" }).eq("record_id", rec.recordId);
  const r = await call(makeHandler(d), "certificate-url", { method: "GET", query: { record_id: rec.recordId }, headers: ip() });
  assertEquals(r.status, 410);
  assertEquals(r.body.error, "RECORD_CANCELLED");
});

Deno.test("malformed id is 400 and the endpoint is rate limited", async () => {
  const d = await localDeps();
  const handler = makeHandler({ ...d, rateLimit: 1 });
  const headers = ip();
  const bad = await call(handler, "certificate-url", { method: "GET", query: { record_id: "a b" }, headers });
  assertEquals(bad.status, 400);
  const limited = await call(handler, "certificate-url", { method: "GET", query: { record_id: "x" }, headers });
  assertEquals(limited.status, 429);
});

// The PDF prints the holder name: without an active public_registry consent only the holder and staff get it.
Deno.test("without registry consent the PDF is refused to anonymous and other callers", async () => {
  const d = await localDeps();
  const handler = makeHandler(d);
  const rec = await certifiedRecord(d, { registryConsent: false });
  const anon = await call(handler, "certificate-url", { method: "GET", query: { record_id: rec.recordId }, headers: ip() });
  assertEquals(anon.status, 403);
  assertEquals(anon.body.error, "FORBIDDEN");
  const other = await createTestUser(d);
  const byOther = await call(handler, "certificate-url", {
    method: "GET", query: { record_id: rec.recordId }, headers: ip(), jwt: other.jwt,
  });
  assertEquals(byOther.status, 403);
  assertEquals(byOther.body.error, "FORBIDDEN");
});

Deno.test("without registry consent the holder and staff still get the PDF", async () => {
  const d = await localDeps();
  const handler = makeHandler(d);
  const rec = await certifiedRecord(d, { registryConsent: false });
  const own = await call(handler, "certificate-url", {
    method: "GET", query: { record_id: rec.recordId }, headers: ip(), jwt: rec.applicant.jwt,
  });
  assertEquals(own.status, 200);
  assertEquals(own.body.certificate_number, rec.certificateNumber);
  const admin = await superAdmin(d);
  const byStaff = await call(handler, "certificate-url", {
    method: "GET", query: { record_id: rec.recordId }, headers: ip(), jwt: admin.jwt,
  });
  assertEquals(byStaff.status, 200);
});

Deno.test("with registry consent anyone gets the PDF; a withdrawal closes it again", async () => {
  const d = await localDeps();
  const handler = makeHandler(d);
  const rec = await certifiedRecord(d, { registryConsent: true });
  const other = await createTestUser(d);
  const byOther = await call(handler, "certificate-url", {
    method: "GET", query: { record_id: rec.recordId }, headers: ip(), jwt: other.jwt,
  });
  assertEquals(byOther.status, 200);
  await withdrawConsent(d, rec.applicant.id);
  const anon = await call(handler, "certificate-url", { method: "GET", query: { record_id: rec.recordId }, headers: ip() });
  assertEquals(anon.status, 403);
});
