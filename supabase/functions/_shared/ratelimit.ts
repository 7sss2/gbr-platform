import type { Db } from "./clients.ts";
import { HttpError } from "./http.ts";

export async function enforceRateLimit(db: Db, key: string, limit: number, windowSeconds: number): Promise<void> {
  const { data, error } = await db.rpc("hit_rate_limit", {
    p_key: key,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new HttpError(500, "INTERNAL", error.message);
  if (data !== true) throw new HttpError(429, "RATE_LIMITED");
}
