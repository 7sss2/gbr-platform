import { assertEquals, assertRejects } from "@std/assert";
import { expoPusher, type PushMessage } from "../_shared/push.ts";

const msg = (to: string): PushMessage => ({ to, title: "T", body: "B", data: { request_id: "r1" } });

Deno.test("expoPusher posts the messages to Expo and returns the tickets in order", async () => {
  const calls: { url: string; body: unknown }[] = [];
  const fetchFn = (input: Request | URL | string, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return Promise.resolve(new Response(JSON.stringify({ data: [{ status: "ok", id: "1" }, { status: "error", message: "x", details: { error: "DeviceNotRegistered" } }] })));
  };
  const tickets = await expoPusher(fetchFn as typeof fetch).send([msg("a"), msg("b")]);
  assertEquals(calls.length, 1);
  assertEquals(calls[0].url, "https://exp.host/--/api/v2/push/send");
  assertEquals((calls[0].body as PushMessage[]).map((m) => m.to), ["a", "b"]);
  assertEquals(tickets.map((t) => t.status), ["ok", "error"]);
  assertEquals(tickets[1].details?.error, "DeviceNotRegistered");
});

Deno.test("expoPusher splits more than 100 messages into several requests", async () => {
  let n = 0;
  const fetchFn = (_: unknown, init?: RequestInit) => {
    const size = (JSON.parse(String(init?.body)) as unknown[]).length;
    n++;
    return Promise.resolve(new Response(JSON.stringify({ data: Array.from({ length: size }, () => ({ status: "ok" })) })));
  };
  const tickets = await expoPusher(fetchFn as typeof fetch).send(Array.from({ length: 150 }, (_, i) => msg(`t${i}`)));
  assertEquals(n, 2);
  assertEquals(tickets.length, 150);
});

Deno.test("expoPusher sends nothing for an empty list and throws on an HTTP or shape error", async () => {
  let called = false;
  const ok = (() => {
    called = true;
    return Promise.resolve(new Response("{}"));
  }) as typeof fetch;
  assertEquals(await expoPusher(ok).send([]), []);
  assertEquals(called, false);
  await assertRejects(() => expoPusher((() => Promise.resolve(new Response("down", { status: 503 }))) as typeof fetch).send([msg("a")]));
  await assertRejects(() => expoPusher(ok).send([msg("a")]));
});
