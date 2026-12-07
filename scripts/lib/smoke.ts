/** Post-deploy checks of a hosted GBR environment: portal routing and headers, and one Edge Function. */

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface SmokeTarget {
  portalUrl: string;
  supabaseUrl: string;
  anonKey: string;
}

const NOT_A_RECORD = "GBR-SMOKE-NOT-A-RECORD";
const EXPECTED_HEADERS = [["X-Frame-Options", "DENY"], ["Referrer-Policy", "no-referrer"]] as const;

type Got = { ok: true; res: Response; body: string } | { ok: false; error: string };

async function get(fetchFn: FetchFn, url: string, init?: RequestInit): Promise<Got> {
  try {
    const res = await fetchFn(url, init);
    return { ok: true, res, body: await res.text() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

async function portalChecks(t: SmokeTarget, fetchFn: FetchFn): Promise<string[]> {
  const base = trimSlash(t.portalUrl);
  const root = await get(fetchFn, `${base}/`);
  if (!root.ok) return [`portal / request failed: ${root.error}`, "portal checks skipped"];
  if (root.res.status !== 200) return [`portal / returned ${root.res.status}, expected 200`];

  const headers = EXPECTED_HEADERS
    .filter(([name, value]) => root.res.headers.get(name) !== value)
    .map(([name, value]) => `header ${name} is ${root.res.headers.get(name)}, expected ${value}`);

  const deep = await get(fetchFn, `${base}/admin/records`);
  const spa = !deep.ok
    ? [`SPA fallback: /admin/records request failed: ${deep.error}`]
    : deep.res.status !== 200 || deep.body !== root.body
    ? [`SPA fallback: /admin/records returned ${deep.res.status}, expected index.html with 200`]
    : [];
  return [...headers, ...spa];
}

function errorCode(body: string): string {
  try {
    return String((JSON.parse(body) as { error?: unknown }).error ?? "");
  } catch {
    return "non-JSON body";
  }
}

async function verifyCheck(t: SmokeTarget, fetchFn: FetchFn): Promise<string[]> {
  const url = `${trimSlash(t.supabaseUrl)}/functions/v1/verify?q=${NOT_A_RECORD}`;
  const got = await get(fetchFn, url, { headers: { apikey: t.anonKey, Authorization: `Bearer ${t.anonKey}` } });
  if (!got.ok) return [`verify request failed: ${got.error}`];
  const code = errorCode(got.body);
  return got.res.status === 404 && code === "RECORD_NOT_FOUND"
    ? []
    : [`verify returned ${got.res.status} ${code}, expected 404 RECORD_NOT_FOUND`];
}

/** Runs every check; returns the failures (empty = healthy). */
export async function runSmoke(t: SmokeTarget, fetchFn: FetchFn = fetch): Promise<string[]> {
  const [portal, verify] = await Promise.all([portalChecks(t, fetchFn), verifyCheck(t, fetchFn)]);
  return [...portal, ...verify];
}
