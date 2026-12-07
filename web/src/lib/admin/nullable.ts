/** Generated RPC types mark every argument non-null; Postgres accepts null for these. */
export const nullable = <T,>(v: T | null): T => v as T;
