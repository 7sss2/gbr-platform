import { serviceClient } from "../_shared/clients.ts";
import type { BaseDeps } from "../_shared/env.ts";
import { clientIp, fromDbError, handle, HttpError, json, requireMethod } from "../_shared/http.ts";
import { enforceRateLimit } from "../_shared/ratelimit.ts";
import type { Database } from "../_shared/database.types.ts";

type PublicRecord = Database["public"]["Functions"]["search_public_records"]["Returns"][number];

export interface VerifyDeps extends BaseDeps {
  rateLimit?: number; // requests per IP per hour, default 60
}

function toResult(r: PublicRecord) {
  return {
    record_id: r.record_id,
    title: r.public_title,
    holder_name: r.holder_name,
    country_code: r.country_code,
    category_slug: r.category_slug,
    category_name: r.category_name,
    record_date: r.record_date,
    location: r.location,
    result: r.result,
    status: r.status,
    status_changed_at: r.status_changed_at,
    cancelled_at: r.status === "cancelled" ? r.status_changed_at : null,
    registered_at: r.registered_at,
    certificate_number: r.certificate_number,
    // the query matched this certificate number; revoked = it was replaced or the record cancelled
    matched_certificate: r.matched_certificate ?? null,
    matched_revoked: r.matched_revoked ?? false,
  };
}

export function makeHandler(deps: VerifyDeps) {
  return handle(async (req) => {
    requireMethod(req, "GET");
    const svc = serviceClient(deps);
    await enforceRateLimit(svc, `verify:${clientIp(req) ?? "unknown"}`, deps.rateLimit ?? 60, 3600);

    const raw = new URL(req.url).searchParams.get("q")?.trim() ?? "";
    if (raw.length === 0 || raw.length > 100) throw new HttpError(400, "BAD_QUERY");
    // a bare number of up to five digits is a legacy IRWR number: 7 and 00007 both mean IRWR-00007
    const q = /^\d{1,5}$/.test(raw) ? `IRWR-${raw.padStart(5, "0")}` : raw;

    const { data, error } = await svc.rpc("search_public_records", { p_query: q });
    if (error) throw fromDbError(error);
    const rows = (data ?? []) as PublicRecord[];
    if (rows.length === 0) throw new HttpError(404, "RECORD_NOT_FOUND");
    return json({ results: rows.map(toResult) });
  });
}
