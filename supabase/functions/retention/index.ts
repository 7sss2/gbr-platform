import { baseDepsFromEnv } from "../_shared/env.ts";
import { makeHandler } from "./handler.ts";

Deno.serve(makeHandler(baseDepsFromEnv()));
