import { decodeBase32 } from "@std/encoding/base32";

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) — what authenticator apps and Supabase Auth use. */
export async function totp(secret: string, now = Date.now()): Promise<string> {
  const clean = secret.replace(/\s/g, "").toUpperCase();
  const padded = clean.padEnd(Math.ceil(clean.length / 8) * 8, "=");
  const key = await crypto.subtle.importKey("raw", decodeBase32(padded), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new ArrayBuffer(8);
  new DataView(msg).setBigUint64(0, BigInt(Math.floor(now / 1000 / 30)));
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[h.length - 1] & 15;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}
