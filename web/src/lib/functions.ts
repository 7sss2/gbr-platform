import { supabase } from './supabase';

export class FunctionError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

interface CallOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  query?: Record<string, string>;
  auth?: boolean;
}

/** Calls a Supabase Edge Function and turns `{ error, message }` bodies into FunctionError. */
export async function callFunction<T>(name: string, opts: CallOptions = {}): Promise<T> {
  const base = import.meta.env.VITE_SUPABASE_URL.replace(/\/+$/, '');
  const params = new URLSearchParams(opts.query ?? {}).toString();
  const url = `${base}/functions/v1/${name}${params ? `?${params}` : ''}`;
  const headers: Record<string, string> = { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.auth !== false) {
    const { data } = await supabase.auth.getSession();
    if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  }
  let res: Response;
  try {
    res = await fetch(url, { method: opts.method ?? 'POST', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  } catch (e) {
    throw new FunctionError(0, 'NETWORK', e instanceof Error ? e.message : String(e));
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  if (!res.ok) {
    const code = typeof json.error === 'string' ? json.error : `HTTP_${res.status}`;
    throw new FunctionError(res.status, code, typeof json.message === 'string' ? json.message : text, json);
  }
  return json as T;
}
