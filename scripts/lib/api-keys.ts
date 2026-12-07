export interface ApiKey {
  name?: string;
  type?: string;
  api_key?: string;
}

/**
 * The key the database sends to the hosted notify/retention functions (Vault `service_role_key`).
 * Hosted functions compare it with SUPABASE_SERVICE_ROLE_KEY, which is the new secret key once a project
 * has one; the legacy service_role JWT is only used by projects without the new keys.
 */
export function vaultServiceKey(keys: ApiKey[]): string {
  const key = keys.find((k) => k.type === "secret")?.api_key ??
    keys.find((k) => k.name === "service_role")?.api_key;
  if (!key) throw new Error("no secret or legacy service_role API key: check Dashboard → Settings → API Keys");
  return key;
}
