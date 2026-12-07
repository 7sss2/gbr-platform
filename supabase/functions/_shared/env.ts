export interface BaseDeps {
  supabaseUrl: string;
  anonKey: string;
  serviceKey: string;
}

export function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing env ${name}`);
  return value;
}

export function baseDepsFromEnv(): BaseDeps {
  return {
    supabaseUrl: requireEnv("SUPABASE_URL"),
    anonKey: requireEnv("SUPABASE_ANON_KEY"),
    serviceKey: requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
  };
}
