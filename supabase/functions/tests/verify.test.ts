import { assert, assertEquals } from "@std/assert";
import { makeHandler } from "../verify/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, certifiedRecord, createTestUser, localDeps, randomIp } from "./helpers.ts";

const ip = () => ({ "x-forwarded-for": randomIp() });

Deno.test("finds a record by Record ID (any case) and by certificate number", async () => {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  const handler = makeHandler(d);

  const byId = await call(handler, "verify", { method: "GET", query: { q: rec.recordId.toLowerCase() }, headers: ip() });
  assertEquals(byId.status, 200);
  const results = byId.body.results as Record<string, unknown>[];
  assertEquals(results.length, 1);
  assertEquals(results[0].record_id, rec.recordId);
  assertEquals(results[0].certificate_number, rec.certificateNumber);
  assertEquals(results[0].status, "verified");
  assertEquals(results[0].cancelled_at, null);
  assertEquals((results[0].title as Record<string, string>).en, "Most push-ups in one hour");

  const byCert = await call(handler, "verify", { method: "GET", query: { q: rec.certificateNumber }, headers: ip() });
  assertEquals((byCert.body.results as Record<string, unknown>[])[0].record_id, rec.recordId);
});

Deno.test("finds a record by part of the holder name", async () => {
  const d = await localDeps();
  const marker = `Holder${crypto.randomUUID().slice(0, 8)}`;
  const rec = await certifiedRecord(d, { fullName: `${marker} Testov` });
  const r = await call(makeHandler(d), "verify", { method: "GET", query: { q: marker.toLowerCase() }, headers: ip() });
  assertEquals(r.status, 200);
  assertEquals((r.body.results as Record<string, unknown>[]).map((x) => x.record_id), [rec.recordId]);
});

Deno.test("holder name is null without public registry consent, and the name search finds nothing", async () => {
  const d = await localDeps();
  const marker = `Hidden${crypto.randomUUID().slice(0, 8)}`;
  const rec = await certifiedRecord(d, { fullName: `${marker} Testov`, registryConsent: false });
  const byName = await call(makeHandler(d), "verify", { method: "GET", query: { q: marker.toLowerCase() }, headers: ip() });
  assertEquals(byName.status, 404);
  const byId = await call(makeHandler(d), "verify", { method: "GET", query: { q: rec.recordId }, headers: ip() });
  assertEquals(byId.status, 200);
  assertEquals((byId.body.results as Record<string, unknown>[])[0].holder_name, null);
});

Deno.test("cancelled records are reported with the cancellation date", async () => {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  await serviceClient(d).from("records").update({ status: "cancelled", status_reason: "test" }).eq("record_id", rec.recordId);
  const r = await call(makeHandler(d), "verify", { method: "GET", query: { q: rec.recordId }, headers: ip() });
  const result = (r.body.results as Record<string, unknown>[])[0];
  assertEquals(result.status, "cancelled");
  assert(typeof result.cancelled_at === "string");
});

Deno.test("no match is RECORD_NOT_FOUND, unpublished records are invisible", async () => {
  const d = await localDeps();
  const handler = makeHandler(d);
  const none = await call(handler, "verify", { method: "GET", query: { q: "GBR-WR-1999-XX-000000" }, headers: ip() });
  assertEquals(none.status, 404);
  assertEquals(none.body.error, "RECORD_NOT_FOUND");

  const rec = await certifiedRecord(d);
  await serviceClient(d).from("records").update({ published: false }).eq("record_id", rec.recordId);
  const hidden = await call(handler, "verify", { method: "GET", query: { q: rec.recordId }, headers: ip() });
  assertEquals(hidden.status, 404);
});

Deno.test("empty or oversized query is 400, rate limit is 429", async () => {
  const d = await localDeps();
  const handler = makeHandler({ ...d, rateLimit: 2 });
  const headers = ip();
  assertEquals((await call(handler, "verify", { method: "GET", query: { q: " " }, headers })).status, 400);
  assertEquals((await call(handler, "verify", { method: "GET", query: { q: "x".repeat(101) }, headers })).status, 400);
  assertEquals((await call(handler, "verify", { method: "GET", query: { q: "abc" }, headers })).status, 429);
});

Deno.test("an old certificate number finds the record and says it is revoked", async () => {
  const d = await localDeps();
  const rec = await certifiedRecord(d);
  const svc = serviceClient(d);
  const { data: row } = await svc.from("records").select("id").eq("record_id", rec.recordId).single();
  const admin = await createTestUser(d);
  const { data: upd, error } = await svc.rpc("record_update", {
    p_record: row!.id, p_changes: { holder_name: "Fixed Holder" }, p_reason: "Typo in the name", p_actor: admin.id,
  });
  if (error) throw error;
  const r = await call(makeHandler(d), "verify", { method: "GET", query: { q: rec.certificateNumber }, headers: ip() });
  assertEquals(r.status, 200);
  const res = (r.body.results as Record<string, unknown>[])[0];
  assertEquals(res.matched_certificate, rec.certificateNumber);
  assertEquals(res.matched_revoked, true);
  assertEquals(res.certificate_number, (upd as { certificate_number: string }[])[0].certificate_number);
});

Deno.test("a short number finds the IRWR record, a long one is not padded", async () => {
  const d = await localDeps();
  const svc = serviceClient(d);
  const handler = makeHandler(d);
  const owner = await createTestUser(d);
  // records cannot be deleted (immutable): leave them hidden, or as they were found
  const restore: { rid: string; published: boolean }[] = [];
  try {
  for (const n of [1, 7]) {
    const rid = `IRWR-${String(n).padStart(5, "0")}`;
    const { data: have } = await svc.from("records").select("id, published").eq("record_id", rid).maybeSingle();
    if (have) {
      restore.push({ rid, published: have.published });
      const u = await svc.from("records").update({ published: true }).eq("record_id", rid);
      if (u.error) throw u.error;
      continue;
    }
    const app = crypto.randomUUID();
    const a = await svc.from("applications").insert({ id: app, applicant_id: owner.id, status: "approved", title: rid, holder_name: "Legacy Holder" });
    if (a.error) throw a.error;
    const r = await svc.from("records").insert({ record_id: rid, application_id: app, public_title: { en: rid }, holder_name: "Legacy Holder" });
    if (r.error) throw r.error;
    restore.push({ rid, published: false });
  }
  const ids = async (q: string) => {
    const r = await call(handler, "verify", { method: "GET", query: { q }, headers: ip() });
    return r.status === 200 ? (r.body.results as Record<string, unknown>[]).map((x) => x.record_id) : r.status;
  };
  assertEquals(await ids("00001"), ["IRWR-00001"]);
  assertEquals(await ids("7"), ["IRWR-00007"]);
  assertEquals(await ids("000001"), 404);
  } finally {
    for (const { rid, published } of restore) {
      const u = await svc.from("records").update({ published }).eq("record_id", rid);
      if (u.error) throw u.error;
    }
  }
});
