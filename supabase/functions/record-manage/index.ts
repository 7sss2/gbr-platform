import { baseDepsFromEnv, requireEnv } from "../_shared/env.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  signingKey: requireEnv("CERT_SIGNING_KEY"),
  linkBase: requireEnv("APP_LINK_BASE"),
  certLinkBase: Deno.env.get("CERT_LINK_BASE") ?? "",
}));
