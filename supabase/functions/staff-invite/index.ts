import { baseDepsFromEnv, requireEnv } from "../_shared/env.ts";
import { mailerFromEnv } from "../_shared/mailer.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  mailer: mailerFromEnv(),
  portalUrl: requireEnv("PORTAL_URL").replace(/\/+$/, ""),
}));
