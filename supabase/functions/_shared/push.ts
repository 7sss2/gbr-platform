export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data: { request_id: string };
}

export interface PushTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

export interface Pusher {
  // one ticket per message, in the same order
  send(messages: PushMessage[]): Promise<PushTicket[]>;
}

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_BATCH_SIZE = 100; // Expo accepts at most 100 messages per request

export function expoPusher(fetchFn: typeof fetch = fetch): Pusher {
  return {
    async send(messages) {
      const tickets: PushTicket[] = [];
      for (let i = 0; i < messages.length; i += EXPO_BATCH_SIZE) {
        const batch = messages.slice(i, i + EXPO_BATCH_SIZE);
        const res = await fetchFn(EXPO_PUSH_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(batch),
        });
        if (!res.ok) throw new Error(`Expo ${res.status}: ${await res.text()}`);
        const body = await res.json() as { data?: unknown };
        if (!Array.isArray(body.data) || body.data.length !== batch.length) throw new Error("Expo: unexpected response");
        tickets.push(...body.data as PushTicket[]);
      }
      return tickets;
    },
  };
}
