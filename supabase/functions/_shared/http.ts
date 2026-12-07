export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, stripe-signature",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Exact RAISE messages from the Plan 1 SQL functions -> HTTP status
const DB_ERRORS: Record<string, number> = {
  APPLICATION_NOT_FOUND: 404,
  EVIDENCE_NOT_FOUND: 404,
  PAYMENT_NOT_FOUND: 404,
  RECORD_NOT_FOUND: 404,
  NO_CHANGES: 409,
  RECORD_CANCELLED: 409,
  FORBIDDEN: 403,
  CONSENT_REQUIRED: 403,
  USER_NOT_FOUND: 404,
  BAD_REQUEST: 400,
  COUNTRY_REQUIRED: 400,
  TRANSITION_NOT_ALLOWED: 409,
  EVIDENCE_LOCKED: 409,
  INVALID_PAYMENT_TRANSITION: 409,
  ALREADY_REFUNDED: 409,
  REFUND_NOT_ALLOWED: 409,
  RECORD_NOT_APPROVED: 409,
  INVITE_INVALID: 410,
  EVIDENCE_PATH_INVALID: 422,
  NOT_AN_EXPERT: 422,
  HOLDER_NAME_REQUIRED: 422,
  APPLICANT_NAME_REQUIRED: 422,
  INVALID_ID_FORMAT: 500,
};

export function fromDbError(err: { code?: string; message?: string } | null): HttpError {
  const message = err?.message ?? "";
  if (Object.hasOwn(DB_ERRORS, message)) return new HttpError(DB_ERRORS[message], message);
  if (err?.code === "42501") return new HttpError(403, "FORBIDDEN");
  if (err?.code === "23505") return new HttpError(409, "CONFLICT");
  console.error("Unmapped database error", err?.code, message);
  return new HttpError(500, "INTERNAL", "Unexpected error");
}

export function handle(fn: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code, message: e.message }, e.status);
      console.error(e);
      return json({ error: "INTERNAL", message: "Unexpected error" }, 500);
    }
  };
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "BAD_JSON");
  }
}

export function requireMethod(req: Request, ...methods: string[]): void {
  if (!methods.includes(req.method)) throw new HttpError(405, "METHOD_NOT_ALLOWED");
}

function isIpv4(v: string): boolean {
  const parts = v.split(".");
  return parts.length === 4 &&
    parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
}

export function isIpAddress(v: string): boolean {
  if (isIpv4(v)) return true;
  if (!/^[0-9a-fA-F:.]+$/.test(v) || !v.includes(":")) return false;
  const halves = v.split("::");
  if (halves.length > 2) return false;
  const parse = (h: string): string[] | null => (h === "" ? [] : h.split(":"));
  const head = parse(halves[0])!;
  const tail = halves.length === 2 ? parse(halves[1])! : [];
  const groups = [...head, ...tail];
  let count = 0;
  for (let k = 0; k < groups.length; k++) {
    const g = groups[k];
    if (k === groups.length - 1 && g.includes(".")) {
      if (!isIpv4(g)) return false;
      count += 2;
    } else if (/^[0-9a-fA-F]{1,4}$/.test(g)) count += 1;
    else return false;
  }
  return halves.length === 2 ? count <= 7 : count === 8;
}

// Platform-set headers first (cf-connecting-ip, x-real-ip), then the first x-forwarded-for entry.
// Anything that is not a valid IPv4/IPv6 address is dropped (it would break inet parameters).
export function clientIp(req: Request): string | null {
  const raw = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-real-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0];
  const value = raw?.trim();
  return value && isIpAddress(value) ? value : null;
}

export function requestId(req: Request): string {
  return req.headers.get("x-request-id") ?? crypto.randomUUID();
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
