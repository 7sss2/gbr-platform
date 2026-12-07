import { baseDepsFromEnv } from "../_shared/env.ts";
import { mailerFromEnv } from "../_shared/mailer.ts";
import { expoPusher } from "../_shared/push.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  mailer: mailerFromEnv(),
  pusher: expoPusher(),
  linkBase: Deno.env.get("APP_LINK_BASE") ?? "",
  portalUrl: Deno.env.get("PORTAL_URL") ?? "",
  inboxEmail: Deno.env.get("REQUESTS_INBOX_EMAIL") ?? "",
}));
