import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types.ts";
import type { BaseDeps } from "./env.ts";

export type Db = SupabaseClient<Database>;

const noSession = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

export function serviceClient(d: BaseDeps): Db {
  return createClient<Database>(d.supabaseUrl, d.serviceKey, { auth: noSession });
}

export function userClient(d: BaseDeps, req: Request): Db {
  return createClient<Database>(d.supabaseUrl, d.anonKey, {
    auth: noSession,
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
}
