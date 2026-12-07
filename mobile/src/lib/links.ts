/** Public base for QR codes and shared links; the Expo Go URL during local development. */
export const LINK_BASE = (process.env.EXPO_PUBLIC_LINK_BASE || 'https://gbr.example').replace(/\/+$/, '');

export const recordUrl = (recordId: string) => `${LINK_BASE}/r/${encodeURIComponent(recordId)}`;

/** Record id from a scanned certificate QR (…/r/{id}); null when the payload is plain text. */
export function parseScanned(data: string): string | null {
  const m = /\/r\/([^/?#\s]+)/.exec(data.trim());
  return m ? decodeURIComponent(m[1]) : null;
}

/** Staff portal origin; hosts the public privacy policy page. */
export const PORTAL_URL = (process.env.EXPO_PUBLIC_PORTAL_URL || 'https://portal.gbr.example').replace(/\/+$/, '');

export const privacyUrl = () => `${PORTAL_URL}/privacy`;

/** Where a policy_versions url points; null hides the link (no published version). The seeded placeholder
 *  url is `<PORTAL>/privacy`. */
export function policyHref(url: string | null | undefined): string | null {
  const u = url?.trim();
  if (!u) return null;
  return u.startsWith('<PORTAL>') ? `${PORTAL_URL}${u.slice('<PORTAL>'.length)}` : u;
}
