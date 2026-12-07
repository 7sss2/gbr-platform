/** Page numbers beyond this would overflow the RPC offset; nobody pages this far by hand. */
export const MAX_PAGE = 100000;

/** Filters accept only ISO dates; anything else (a hand-edited URL) is dropped instead of failing the page. */
export function isIsoDate(v: string): boolean {
  // the round trip refuses dates that do not exist, such as 2026-02-30
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
}

export function clampPage(raw: string | null): number {
  const page = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1;
}
