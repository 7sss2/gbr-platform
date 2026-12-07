import type { Db } from "./clients.ts";
import { fromDbError } from "./http.ts";

// Mirrors transition_application on submit: coalesce(organization name, applicant's profile full_name), trimmed.
// Returns null when that would be empty, so callers can refuse before payment instead of at submit.
export async function holderName(
  svc: Db,
  app: { applicant_id: string; organization_id: string | null },
): Promise<string | null> {
  let name: string | null = null;
  if (app.organization_id) {
    const { data, error } = await svc.from("organizations").select("name").eq("id", app.organization_id).maybeSingle();
    if (error) throw fromDbError(error);
    name = data?.name ?? null;
  }
  if (name === null) {
    const { data, error } = await svc.from("profiles").select("full_name").eq("id", app.applicant_id).maybeSingle();
    if (error) throw fromDbError(error);
    name = data?.full_name ?? null;
  }
  const trimmed = name?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}
