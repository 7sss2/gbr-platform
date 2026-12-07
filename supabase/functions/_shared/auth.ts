import { type Db, serviceClient } from "./clients.ts";
import type { BaseDeps } from "./env.ts";
import { fromDbError, HttpError } from "./http.ts";

export async function requireUser(
  d: BaseDeps,
  req: Request,
): Promise<{ id: string; email: string | null; jwt: string }> {
  const header = req.headers.get("Authorization") ?? "";
  const [scheme, jwt] = header.split(" ");
  if (scheme !== "Bearer" || !jwt) throw new HttpError(401, "UNAUTHENTICATED");
  const { data, error } = await serviceClient(d).auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, "UNAUTHENTICATED");
  return { id: data.user.id, email: data.user.email ?? null, jwt };
}

// Service-role writes bypass the database consent gate, so handlers that write on an applicant's
// behalf check the caller's current pd_processing consent first (spec 5.1).
export async function requireConsent(db: Db, userId: string): Promise<void> {
  const { data, error } = await db.rpc("has_current_consent", { p_uid: userId });
  if (error) throw fromDbError(error);
  if (data !== true) throw new HttpError(403, "CONSENT_REQUIRED");
}
