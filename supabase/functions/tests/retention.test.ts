import { assert, assertEquals } from "@std/assert";
import { type DueFile, makeHandler, type RetentionCounts, type RetentionDeps } from "../retention/handler.ts";
import { serviceClient } from "../_shared/clients.ts";
import { call, createTestUser, localDeps, underReviewApplication } from "./helpers.ts";

const COUNTS: RetentionCounts = { drafts: 1, rejected: 2, ips: 3, notifications: 4, requests: 5, skipped: 0 };

// Fake database and Storage: `objects` is the bucket, the handler's calls are recorded.
function fakeDeps(opts: { due?: DueFile[]; objects?: string[]; failRemoveOnChunk?: number; failListFor?: string } = {}) {
  const objects = new Set(opts.objects ?? (opts.due ?? []).flatMap((r) => (r.path ? [r.path] : [])));
  const removed: string[][] = [];
  const applied: string[][] = [];
  const deps: RetentionDeps = {
    supabaseUrl: "http://127.0.0.1:1",
    anonKey: "anon",
    serviceKey: "service-key",
    dueFiles: () => Promise.resolve(opts.due ?? []),
    listObjects: (appId: string) => {
      if (appId === opts.failListFor) return Promise.reject(new Error("list failed"));
      return Promise.resolve([...objects].filter((p) => p.startsWith(`${appId}/`)));
    },
    removeObjects: (paths: string[]) => {
      removed.push(paths);
      if (opts.failRemoveOnChunk !== undefined && removed.length - 1 === opts.failRemoveOnChunk) {
        return Promise.resolve({ error: { message: "storage down" } });
      }
      for (const p of paths) objects.delete(p);
      return Promise.resolve({ error: null });
    },
    apply: (ids: string[]) => {
      applied.push(ids);
      return Promise.resolve(COUNTS);
    },
  };
  return { deps, objects, removed, applied };
}

// Runs fn with console.error captured (the handler logs a failed cleanup).
async function capturingErrors<T>(fn: () => Promise<T>): Promise<{ result: T; logged: unknown[][] }> {
  const logged: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => logged.push(args);
  try {
    return { result: await fn(), logged };
  } finally {
    console.error = original;
  }
}

// n version paths spread over applications app-0 .. app-(apps-1)
function dueRows(n: number, apps = 3): DueFile[] {
  return Array.from({ length: n }, (_, i) => ({ application_id: `app-${i % apps}`, path: `app-${i % apps}/file/${i}.jpg` }));
}

Deno.test("removes the listed objects in chunks of 100, then applies exactly the listed ids", async () => {
  const f = fakeDeps({ due: [...dueRows(250), { application_id: "app-empty", path: null }] });
  const r = await call(makeHandler(f.deps), "retention", { jwt: "service-key" });
  assertEquals(r.status, 200);
  assertEquals(r.body, COUNTS);
  assertEquals(f.removed.map((c) => c.length), [100, 100, 50]);
  assertEquals(f.objects.size, 0);
  assertEquals(f.applied, [["app-0", "app-1", "app-2", "app-empty"]]);
});

Deno.test("an unreferenced object under an application's prefix is removed too", async () => {
  const f = fakeDeps({
    due: [{ application_id: "app-1", path: "app-1/f1/v1.jpg" }, { application_id: "app-2", path: null }],
    objects: ["app-1/f1/v1.jpg", "app-1/f2/never-finalised.jpg", "app-2/f3/never-finalised.jpg", "app-3/f4/other.jpg"],
  });
  const r = await call(makeHandler(f.deps), "retention", { jwt: "service-key" });
  assertEquals(r.status, 200);
  assertEquals([...f.objects], ["app-3/f4/other.jpg"]);
  assertEquals(f.removed.flat().sort(), ["app-1/f1/v1.jpg", "app-1/f2/never-finalised.jpg", "app-2/f3/never-finalised.jpg"]);
});

Deno.test("nothing due: nothing removed, applies once with no ids", async () => {
  const f = fakeDeps();
  const r = await call(makeHandler(f.deps), "retention", { jwt: "service-key" });
  assertEquals(r.status, 200);
  assertEquals(f.removed.length, 0);
  assertEquals(f.applied, [[]]);
});

Deno.test("a failed removal returns 500 and does not apply", async () => {
  const f = fakeDeps({ due: dueRows(150), failRemoveOnChunk: 1 });
  const { result: r, logged } = await capturingErrors(() => call(makeHandler(f.deps), "retention", { jwt: "service-key" }));
  assertEquals(r.status, 500);
  assertEquals(r.body.error, "STORAGE_CLEANUP_FAILED");
  assertEquals(logged.length, 1);
  assertEquals(f.applied.length, 0);
});

Deno.test("a failed listing returns 500, removes nothing and does not apply", async () => {
  const f = fakeDeps({ due: dueRows(10), failListFor: "app-1" });
  const { result: r } = await capturingErrors(() => call(makeHandler(f.deps), "retention", { jwt: "service-key" }));
  assertEquals(r.status, 500);
  assertEquals(r.body.error, "STORAGE_CLEANUP_FAILED");
  assertEquals(f.removed.length, 0);
  assertEquals(f.applied.length, 0);
});

Deno.test("requires the service-role bearer", async () => {
  const f = fakeDeps({ due: dueRows(1) });
  const handler = makeHandler(f.deps);
  for (const jwt of [undefined, "anon", "service-key-x"]) {
    const r = await call(handler, "retention", { jwt });
    assertEquals(r.status, 401);
    assertEquals(r.body.error, "UNAUTHENTICATED");
  }
  assertEquals(f.removed.length, 0);
  assertEquals(f.applied.length, 0);
});

Deno.test("POST only", async () => {
  const f = fakeDeps();
  const r = await call(makeHandler(f.deps), "retention", { method: "GET", jwt: "service-key" });
  assertEquals(r.status, 405);
  assertEquals(f.applied.length, 0);
});

// Against the local database: the real RPCs and Storage.
async function oldNotification() {
  const d = await localDeps();
  const svc = serviceClient(d);
  const u = await createTestUser(d);
  const { data, error } = await svc.from("notifications")
    .insert({ user_id: u.id, type: "retention_test", created_at: new Date(Date.now() - 100 * 86_400_000).toISOString() })
    .select("id").single();
  if (error) throw error;
  return { d, svc, u, id: data.id };
}

Deno.test("local: a failed run leaves the rows in place", async () => {
  const { d, svc, id } = await oldNotification();
  const { result: r } = await capturingErrors(() =>
    call(
      makeHandler({
        ...d,
        dueFiles: () => Promise.resolve([{ application_id: crypto.randomUUID(), path: "x/y/z.jpg" }]),
        listObjects: () => Promise.resolve([]),
        removeObjects: () => Promise.resolve({ error: { message: "down" } }),
      }),
      "retention",
      { jwt: d.serviceKey },
    )
  );
  assertEquals(r.status, 500);
  const { count } = await svc.from("notifications").select("id", { count: "exact", head: true }).eq("id", id);
  assertEquals(count, 1);
});

Deno.test("local: a listed case that is open by the time of apply keeps its rows and is counted as skipped", async () => {
  const { d, svc, u } = await oldNotification();
  const appId = await underReviewApplication(d, u); // stands for a case that was appealed after the listing
  const removed: string[] = [];
  const r = await call(
    makeHandler({
      ...d,
      dueFiles: () => Promise.resolve([{ application_id: appId, path: null }]),
      removeObjects: (paths) => {
        removed.push(...paths);
        return Promise.resolve({ error: null });
      },
    }),
    "retention",
    { jwt: d.serviceKey },
  );
  assertEquals(r.status, 200);
  assertEquals(r.body.skipped, 1);
  assertEquals(removed.length, 4, "the real prefix listing finds the case's four objects");
  assert(removed.every((p) => p.startsWith(`${appId}/`)));
  const { count } = await svc.from("evidence_files").select("id", { count: "exact", head: true }).eq("application_id", appId);
  assertEquals(count, 4);
  const { data: run } = await svc.from("audit_log").select("new_value").eq("action", "retention_run")
    .order("id", { ascending: false }).limit(1).single();
  assertEquals((run?.new_value as { skipped_ids: string[] }).skipped_ids, [appId]);
});

Deno.test("local: the real run cleans, audits once, and a second run is a no-op", async () => {
  const { d, svc, id } = await oldNotification();
  const { count: runsBefore } = await svc.from("audit_log").select("id", { count: "exact", head: true }).eq("action", "retention_run");
  const handler = makeHandler(d);

  const r = await call(handler, "retention", { jwt: d.serviceKey });
  assertEquals(r.status, 200);
  assertEquals(Object.keys(r.body).sort(), ["drafts", "ips", "notifications", "rejected", "requests", "skipped"]);
  assert((r.body.notifications as number) >= 1);
  const { count } = await svc.from("notifications").select("id", { count: "exact", head: true }).eq("id", id);
  assertEquals(count, 0);
  const { count: runsAfter } = await svc.from("audit_log").select("id", { count: "exact", head: true }).eq("action", "retention_run");
  assertEquals(runsAfter, (runsBefore ?? 0) + 1);

  const again = await call(handler, "retention", { jwt: d.serviceKey });
  assertEquals(again.status, 200);
  assertEquals(again.body, { drafts: 0, rejected: 0, ips: 0, notifications: 0, requests: 0, skipped: 0 });
});
