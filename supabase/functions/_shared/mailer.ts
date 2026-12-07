import { requireEnv } from "./env.ts";

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface Mailer {
  send(m: EmailMessage): Promise<void>;
}

export function resendMailer(apiKey: string, from: string, fetchFn: typeof fetch = fetch): Mailer {
  return {
    async send(m) {
      const res = await fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [m.to], subject: m.subject, html: m.html, text: m.text }),
      });
      if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
    },
  };
}

export function consoleMailer(): Mailer {
  return {
    send(m) {
      console.log(`[mail:dev] to=${m.to} subject=${m.subject}\n${m.text}`);
      return Promise.resolve();
    },
  };
}

export function mailerFromEnv(): Mailer {
  const key = Deno.env.get("RESEND_API_KEY");
  return key ? resendMailer(key, requireEnv("EMAIL_FROM")) : consoleMailer();
}
