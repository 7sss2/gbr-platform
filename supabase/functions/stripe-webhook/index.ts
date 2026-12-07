import { baseDepsFromEnv, requireEnv } from "../_shared/env.ts";
import { realStripe } from "../_shared/stripe.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler({
  ...baseDepsFromEnv(),
  stripe: realStripe(requireEnv("STRIPE_SECRET_KEY"), requireEnv("STRIPE_WEBHOOK_SECRET")),
}));
