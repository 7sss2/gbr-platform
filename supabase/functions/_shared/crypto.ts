import { crypto as stdCrypto } from "@std/crypto";
import { encodeBase64Url, encodeHex } from "@std/encoding";

export function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return encodeBase64Url(bytes);
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = (typeof data === "string" ? new TextEncoder().encode(data) : data) as Uint8Array<ArrayBuffer>;
  return encodeHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

// Streams the input: memory stays flat regardless of file size.
export async function sha256HexStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  return encodeHex(new Uint8Array(await stdCrypto.subtle.digest("SHA-256", stream as ReadableStream<Uint8Array<ArrayBuffer>>)));
}

// Constant-time string comparison for shared secrets.
export function timingSafeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
