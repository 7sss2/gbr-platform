import { PDFDocument, type PDFFont, type PDFPage, rgb as pdfColor } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import QRCode from "qrcode";
import { decodeBase64, encodeBase64 } from "@std/encoding";
import { brand } from "./brand.ts";

export interface CertificateData {
  certificateNumber: string;
  recordId: string;
  holderName: string;
  title: string;
  result: string;
  recordDate: string;
  location: string;
  category: string;
  issuedAt: string;
  verifyUrl: string;
}

export interface CertificateAssets {
  regular: Uint8Array;
  bold: Uint8Array;
  logo: Uint8Array; // PNG
}

const fromHex = (hex: string) =>
  pdfColor(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);

const NAVY = fromHex(brand.colors.navy);
const GREY = fromHex(brand.colors.muted);
const LOGO_RATIO = 794 / 1050; // width / height of the logo artwork

export function canonicalPayload(d: CertificateData): string {
  return JSON.stringify({
    certificate_number: d.certificateNumber,
    record_id: d.recordId,
    holder_name: d.holderName,
    title: d.title,
    result: d.result,
    record_date: d.recordDate,
    location: d.location,
    category: d.category,
    issued_at: d.issuedAt,
  });
}

// Casts to BufferSource: Deno 2.9 rejects ArrayBufferLike where BufferSource is expected.
export async function signPayload(payload: string, pkcs8Base64: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    decodeBase64(pkcs8Base64) as BufferSource,
    { name: "Ed25519" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(payload) as BufferSource);
  return encodeBase64(new Uint8Array(sig));
}

export async function verifyPayload(payload: string, signatureBase64: string, spkiBase64: string): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "spki",
    decodeBase64(spkiBase64) as BufferSource,
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  return await crypto.subtle.verify(
    "Ed25519",
    key,
    decodeBase64(signatureBase64) as BufferSource,
    new TextEncoder().encode(payload) as BufferSource,
  );
}

export async function generateKeyPair(): Promise<{ privateKey: string; publicKey: string }> {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const priv = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const pub = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  return { privateKey: encodeBase64(priv), publicKey: encodeBase64(pub) };
}

export async function loadCertificateAssets(): Promise<CertificateAssets> {
  const file = (name: string) => Deno.readFile(new URL(`./certificate-assets/${name}`, import.meta.url));
  const [regular, bold, logo] = await Promise.all([file("Montserrat-Regular.ttf"), file("Montserrat-Bold.ttf"), file("logo.png")]);
  return { regular, bold, logo };
}

const PAGE_W = 842;
const MAX_W = 720;
const FOOTER_W = PAGE_W - 60 - 110 - 20 - 60; // left margin 60 up to 20pt before the QR code

/** Greedy word wrap at one size; words wider than a line are split by characters. */
function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const w = (t: string) => font.widthOfTextAtSize(t, size);
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const cand = cur ? `${cur} ${word}` : word;
    if (w(cand) <= maxWidth) {
      cur = cand;
      continue;
    }
    if (cur) lines.push(cur);
    let rest = word;
    while (w(rest) > maxWidth) {
      let n = rest.length;
      while (n > 1 && w(rest.slice(0, n)) > maxWidth) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    cur = rest;
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * Fits text into maxWidth using the largest size (down to minSize) at which it wraps into maxLines;
 * at minSize the remainder is truncated with an ellipsis. With maxLines = 1 this just shrinks.
 */
export function fitLines(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  maxLines: number,
  minSize = 10,
): { lines: string[]; size: number } {
  const floor = Math.min(minSize, size);
  for (let s = size; s > floor; s -= 1) {
    if (font.widthOfTextAtSize(text, s) > maxLines * maxWidth) continue; // cannot fit, skip the wrap
    const lines = wrap(text, font, s, maxWidth);
    if (lines.length <= maxLines) return { lines, size: s };
  }
  const lines = wrap(text, font, floor, maxWidth);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    let last = lines[maxLines - 1];
    while (last.length > 0 && font.widthOfTextAtSize(`${last}…`, floor) > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return { lines, size: floor };
}

/** Draws fitted text centered; returns vertical space consumed by extra lines. */
function centered(
  page: PDFPage,
  text: string,
  y: number,
  font: PDFFont,
  size: number,
  color = NAVY,
  maxLines = 1,
): number {
  const fit = fitLines(text, font, size, MAX_W, maxLines);
  const lh = fit.size * 1.25;
  fit.lines.forEach((line, i) => {
    const lw = font.widthOfTextAtSize(line, fit.size);
    page.drawText(line, { x: (page.getWidth() - lw) / 2, y: y - i * lh, size: fit.size, font, color });
  });
  return (fit.lines.length - 1) * lh;
}

/** Lines under the title; a record without a result (imported IRWR records) leaves that line out and the rest move up. */
export function detailLines(d: CertificateData, extra: number): { text: string; y: number; size: number; color: typeof NAVY }[] {
  const top = 272 - extra;
  const rest = [
    { text: [d.recordDate, d.location].filter(Boolean).join(" · "), size: 11, color: GREY },
    { text: `Category: ${d.category}`, size: 11, color: GREY },
  ];
  if (!d.result) return rest.map((l, i) => ({ ...l, y: top - i * 18 }));
  return [
    { text: `Result: ${d.result}`, y: top, size: 13, color: NAVY },
    ...rest.map((l, i) => ({ ...l, y: top - 20 - i * 18 })),
  ];
}

function left(page: PDFPage, text: string, y: number, font: PDFFont, size: number, color = NAVY) {
  const fit = fitLines(text, font, size, FOOTER_W, 1, 7);
  page.drawText(fit.lines[0], { x: 60, y, size: fit.size, font, color });
}

export async function buildCertificatePdf(
  d: CertificateData,
  assets: CertificateAssets,
  signature: string,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(assets.regular, { subset: true });
  const bold = await doc.embedFont(assets.bold, { subset: true });
  const logo = await doc.embedPng(assets.logo);
  const page = doc.addPage([842, 595]);

  page.drawRectangle({ x: 18, y: 18, width: 806, height: 559, borderColor: NAVY, borderWidth: 4 });
  page.drawRectangle({ x: 28, y: 28, width: 786, height: 539, borderColor: NAVY, borderWidth: 0.8 });

  // The logo artwork already carries the product name.
  const logoH = 96;
  const logoW = Math.round(logoH * LOGO_RATIO);
  page.drawImage(logo, { x: (PAGE_W - logoW) / 2, y: 458, width: logoW, height: logoH });
  centered(page, "CERTIFICATE OF WORLD RECORD", 420, bold, 22);
  centered(page, d.holderName, 372, bold, 28);
  centered(page, "has officially set the record", 346, regular, 12, GREY);
  const extra = centered(page, d.title, 306, bold, 20, NAVY, 2);
  for (const l of detailLines(d, extra)) centered(page, l.text, l.y, regular, l.size, l.color);

  left(page, `Record ID: ${d.recordId}`, 120, bold, 11);
  left(page, `Certificate No: ${d.certificateNumber}`, 102, regular, 11);
  left(page, `Issued: ${d.issuedAt}`, 84, regular, 11);
  left(page, `Digital signature (Ed25519): ${signature.slice(0, 32)}…`, 52, regular, 7, GREY);

  const dataUrl: string = await QRCode.toDataURL(d.verifyUrl, { margin: 1, width: 300, errorCorrectionLevel: "M" });
  const qr = await doc.embedPng(decodeBase64(dataUrl.split(",")[1]));
  page.drawImage(qr, { x: 842 - 60 - 110, y: 70, width: 110, height: 110 });
  page.drawText("Scan to verify", { x: 842 - 60 - 110, y: 58, size: 8, font: regular, color: GREY });

  doc.setTitle(`${brand.name} Certificate ${d.certificateNumber}`);
  doc.setSubject(canonicalPayload(d));
  doc.setKeywords([`gbr-signature:${signature}`, d.recordId]);
  doc.setProducer("GBR Digital Record Platform");
  return await doc.save();
}
