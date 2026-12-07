import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { makeHandler } from "../record-manage/handler.ts";
import { PDFDocument } from "pdf-lib";
import { serviceClient } from "../_shared/clients.ts";
import { call, certifiedRecord, createTestUser, localDeps, makeStaff, signInAal2, superAdmin } from "./helpers.ts";

async function setup() {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  const svc = serviceClient(d);
  const { data: row, error } = await svc.from("records").select("id").eq("record_id", rec.recordId).single();
  if (error) throw error;
  const admin = await superAdmin(d);
  const deps = { ...d, signingKey: rec.keys.privateKey, linkBase: "https://gbr.example" };
  return { d, svc, rec, recordPk: row.id as string, admin, deps, handler: makeHandler(deps) };
}

type S = Awaited<ReturnType<typeof setup>>;
const send = (s: S, body: Record<string, unknown>, jwt = s.admin.jwt, handler = s.handler) =>
  call(handler, "record-manage", { jwt, body });
const update = (s: S, changes: Record<string, unknown>, jwt?: string, handler?: S["handler"]) =>
  send(s, { action: "update", record: s.recordPk, changes, reason: "Typo in the holder name" }, jwt, handler);

async function currentCertificate(s: S) {
  const { data, error } = await s.svc.from("certificates").select("id, certificate_number, pdf_path, signature, issued_at")
    .eq("record_pk", s.recordPk).is("revoked_at", null).single();
  if (error) throw error;
  return data;
}

Deno.test("only a super admin with MFA manages records", async () => {
  const s = await setup();
  const plain = await createTestUser(s.d);
  const plainJwt = await signInAal2(s.d, plain.email, plain.password);
  assertEquals((await update(s, { holder_name: "New Name" }, plainJwt)).status, 403);
  const noMfa = await createTestUser(s.d);
  await makeStaff(s.d, noMfa.id, "super_admin");
  assertEquals((await update(s, { holder_name: "New Name" }, noMfa.jwt)).status, 403);
});

Deno.test("bad ids, short reasons (an emoji is one character) and unknown records are refused", async () => {
  const s = await setup();
  assertEquals((await send(s, { action: "update", record: "x", changes: {}, reason: "Typo in the name" })).status, 400);
  assertEquals((await send(s, { action: "update", record: s.recordPk, changes: { holder_name: "A B" }, reason: "ok 👍" })).status, 400);
  assertEquals((await send(s, { action: "explode", record: s.recordPk })).status, 400);
  const missing = await send(s, { action: "cancel", record: crypto.randomUUID(), reason: "Fraud found" });
  assertEquals(missing.status, 404);
  assertEquals(missing.body.error, "RECORD_NOT_FOUND");
});

Deno.test("a correction issues a new signed certificate and revokes the old one", async () => {
  const s = await setup();
  const r = await update(s, { holder_name: "Corrected Holder" });
  assertEquals(r.status, 200);
  assertEquals(r.body.pdf, "ok");
  assertEquals(r.body.previous_certificate_number, s.rec.certificateNumber);
  assertNotEquals(r.body.certificate_number, s.rec.certificateNumber);
  const cert = await currentCertificate(s);
  assertEquals(cert.certificate_number, r.body.certificate_number);
  assert(cert.pdf_path && cert.signature, "PDF stored and signed");
  const file = await s.svc.storage.from("certificates").download(cert.pdf_path);
  assert(!file.error, "PDF downloads");
  const doc = await PDFDocument.load(new Uint8Array(await file.data!.arrayBuffer()));
  assert((doc.getKeywords() ?? "").includes(`gbr-signature:${cert.signature}`), "the PDF carries its signature");
  const { data: old } = await s.svc.from("certificates").select("revoke_reason").eq("certificate_number", s.rec.certificateNumber).single();
  assertEquals(old?.revoke_reason, "reissued");
  const { data: rec } = await s.svc.from("records").select("holder_name, status").eq("id", s.recordPk).single();
  assertEquals(rec?.holder_name, "Corrected Holder");
  assertEquals(rec?.status, "updated");
});

Deno.test("a correction without a real change is NO_CHANGES", async () => {
  const s = await setup();
  const { data: rec } = await s.svc.from("records").select("holder_name").eq("id", s.recordPk).single();
  const r = await update(s, { holder_name: rec!.holder_name });
  assertEquals(r.status, 409);
  assertEquals(r.body.error, "NO_CHANGES");
});

Deno.test("a failed PDF keeps the correction; regenerate builds it without another certificate", async () => {
  const s = await setup();
  const broken = makeHandler({ ...s.deps, loadAssets: () => Promise.reject(new Error("fonts missing")) });
  const r = await update(s, { holder_name: "Broken Pdf" }, undefined, broken);
  assertEquals(r.status, 200);
  assertEquals(r.body.pdf, "failed");
  const before = await currentCertificate(s);
  assertEquals(before.pdf_path, null);
  const { count: logged } = await s.svc.from("audit_log").select("id", { count: "exact", head: true })
    .eq("action", "certificate_pdf_failed").eq("entity_id", before.id);
  assertEquals(logged, 1);
  const again = await send(s, { action: "regenerate", record: s.recordPk });
  assertEquals(again.status, 200);
  const after = await currentCertificate(s);
  assertEquals(after.id, before.id);
  assert(after.pdf_path);
  const { count } = await s.svc.from("certificates").select("id", { count: "exact", head: true }).eq("record_pk", s.recordPk);
  assertEquals(count, 2);
});

Deno.test("a cancelled record cannot be cancelled, corrected or regenerated", async () => {
  const s = await setup();
  const r = await send(s, { action: "cancel", record: s.recordPk, reason: "Fraud found in the video" });
  assertEquals(r.status, 200);
  assertEquals(r.body.status, "cancelled");
  for (const body of [
    { action: "cancel", record: s.recordPk, reason: "Fraud found again" },
    { action: "update", record: s.recordPk, changes: { holder_name: "X Y" }, reason: "Typo in the name" },
    { action: "regenerate", record: s.recordPk },
  ]) {
    const res = await send(s, body);
    assertEquals(res.status, 409, JSON.stringify(body));
    assertEquals(res.body.error, "RECORD_CANCELLED");
  }
});

Deno.test("invalid record-manage requests count against the rate limit", async () => {
  const s = await setup();
  let last = 0;
  for (let i = 0; i < 31; i++) last = (await send(s, { action: "update", record: "x" })).status;
  assertEquals(last, 429);
});

const createInput = { title: { en: "Most steps in a day" }, holder_name: "Test Holder", country_code: "KZ", category_id: "20000000-0000-0000-0000-000000000001" };

Deno.test("create makes a record with a signed certificate PDF", async () => {
  const s = await setup();
  const r = await send(s, { action: "create", input: createInput });
  assertEquals(r.status, 200);
  assert(/^GBR-WR-\d{4}-KZ-\d{6}$/.test(r.body.record_id as string));
  assertEquals(r.body.pdf, "ok");
  const { data: rec } = await s.svc.from("records").select("id, published").eq("record_id", r.body.record_id as string).single();
  assertEquals(rec?.published, true);
  const { data: cert } = await s.svc.from("certificates").select("pdf_path, signature, certificate_number")
    .eq("record_pk", rec!.id).is("revoked_at", null).single();
  assert(cert?.pdf_path && cert.signature);
  assertEquals(cert.certificate_number, r.body.certificate_number);
});

Deno.test("create, set_published and set_presentation need a super admin with MFA", async () => {
  const s = await setup();
  const plain = await createTestUser(s.d);
  const plainJwt = await signInAal2(s.d, plain.email, plain.password);
  const bodies = [
    { action: "create", input: createInput },
    { action: "set_published", record: s.recordPk, published: false, reason: "Hidden for now" },
    { action: "set_presentation", record: s.recordPk, changes: { photo_path: "a.jpg" }, reason: "Better photo" },
  ];
  for (const body of bodies) {
    assertEquals((await send(s, body, plainJwt)).status, 403, body.action);
  }
});

Deno.test("create refuses unknown fields and a missing input", async () => {
  const s = await setup();
  assertEquals((await send(s, { action: "create", input: { ...createInput, color: "red" } })).status, 400);
  assertEquals((await send(s, { action: "create" })).status, 400);
});

Deno.test("set_published hides a record and keeps its certificate", async () => {
  const s = await setup();
  const before = await currentCertificate(s);
  assertEquals((await send(s, { action: "set_published", record: s.recordPk, published: false, reason: "ok" })).status, 400);
  assertEquals((await send(s, { action: "set_published", record: s.recordPk, published: "no", reason: "Hidden for now" })).status, 400);
  const r = await send(s, { action: "set_published", record: s.recordPk, published: false, reason: "Hidden for now" });
  assertEquals(r.status, 200);
  const { count } = await s.svc.from("public_records").select("id", { count: "exact", head: true }).eq("id", s.recordPk);
  assertEquals(count, 0);
  assertEquals((await currentCertificate(s)).id, before.id);
  const again = await send(s, { action: "set_published", record: s.recordPk, published: false, reason: "Hidden again" });
  assertEquals(again.status, 409);
  assertEquals(again.body.error, "NO_CHANGES");
});

Deno.test("set_presentation changes the presentation without a new certificate", async () => {
  const s = await setup();
  const before = await currentCertificate(s);
  const history = async () =>
    (await s.svc.from("record_history").select("id", { count: "exact", head: true }).eq("record_pk", s.recordPk)).count;
  const historyBefore = await history();
  const bad = await send(s, { action: "set_presentation", record: s.recordPk, changes: { holder_name: "X Y" }, reason: "Better photo" });
  assertEquals(bad.status, 400);
  const r = await send(s, { action: "set_presentation", record: s.recordPk, changes: { photo_path: "p/new.jpg", date_text: "2026" }, reason: "Better photo" });
  assertEquals(r.status, 200);
  const { data: rec } = await s.svc.from("records").select("photo_path, date_text, status").eq("id", s.recordPk).single();
  assertEquals(rec?.photo_path, "p/new.jpg");
  assertEquals(rec?.date_text, "2026");
  assertEquals((await currentCertificate(s)).id, before.id);
  assertEquals(await history(), (historyBefore ?? 0) + 1);
});
