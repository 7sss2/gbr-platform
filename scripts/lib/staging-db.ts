/** Connection URL for one-off SQL against the hosted staging database (Vault setup in the bootstrap). */

/** `raw`: pooler URL without password (supabase/.temp/pooler-url or Dashboard → Connect). TLS is always required. */
export function stagingDbUrl(raw: string, ref: string, password: string): string {
  const u = new URL(raw.trim());
  if (!u.username.includes(ref)) throw new Error(`database URL user ${u.username} is not for project ${ref}`);
  u.password = encodeURIComponent(password);
  u.searchParams.set("sslmode", "require");
  return u.toString();
}
