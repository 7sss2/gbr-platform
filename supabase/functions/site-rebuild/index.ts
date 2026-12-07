import { baseDepsFromEnv } from "../_shared/env.ts";
import { makeHandler } from "./handler.ts";

// Unset values are a normal state (local, staging without a site): the handler answers 503.
Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  siteRepo: Deno.env.get("SITE_GITHUB_REPO") ?? "",
  dispatchToken: Deno.env.get("SITE_DISPATCH_TOKEN") ?? "",
}));
