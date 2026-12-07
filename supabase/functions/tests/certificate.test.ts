import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import {
  buildCertificatePdf,
  canonicalPayload,
  detailLines,
  fitLines,
  type CertificateData,
  generateKeyPair,
  loadCertificateAssets,
  signPayload,
  verifyPayload,
} from "../_shared/certificate.ts";

const data: CertificateData = {
  certificateNumber: "GBR-C-2026-0000001",
  recordId: "GBR-WR-2026-KZ-000001",
  holderName: "Айгерим Нурланова",
  title: "Больше всего отжиманий за один час",
  result: "2806 push-ups",
  recordDate: "2026-09-01",
  location: "Barys Arena, Astana, KZ",
  category: "Sport & Fitness",
  issuedAt: "2026-10-04",
  verifyUrl: "https://gbr.example/r/GBR-WR-2026-KZ-000001",
};

Deno.test("canonical payload has a fixed key order and excludes the URL", () => {
  const p = canonicalPayload(data);
  assertEquals(Object.keys(JSON.parse(p)), [
    "certificate_number",
    "record_id",
    "holder_name",
    "title",
    "result",
    "record_date",
    "location",
    "category",
    "issued_at",
  ]);
  assert(!p.includes("https://"));
});

Deno.test("signature verifies and detects tampering", async () => {
  const keys = await generateKeyPair();
  const payload = canonicalPayload(data);
  const sig = await signPayload(payload, keys.privateKey);
  assert(await verifyPayload(payload, sig, keys.publicKey));
  assert(!(await verifyPayload(canonicalPayload({ ...data, result: "2807 push-ups" }), sig, keys.publicKey)));
});

Deno.test("PDF renders Cyrillic text and carries the signature", async () => {
  const bytes = await buildCertificatePdf(data, await loadCertificateAssets(), "c2lnbmF0dXJl");
  assertEquals(new TextDecoder().decode(bytes.slice(0, 4)), "%PDF");
  const doc = await PDFDocument.load(bytes);
  assertEquals(doc.getPageCount(), 1);
  const { width, height } = doc.getPage(0).getSize();
  assert(width > height, "landscape");
  assert((doc.getKeywords() ?? "").includes("gbr-signature:c2lnbmF0dXJl"));
});

async function realFont() {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  return await doc.embedFont((await loadCertificateAssets()).bold, { subset: true });
}

Deno.test("fitLines leaves short text unchanged", async () => {
  const f = await realFont();
  assertEquals(fitLines("Hello", f, 20, 720, 2), { lines: ["Hello"], size: 20 });
});

Deno.test("fitLines wraps, then shrinks, then truncates; every line fits", async () => {
  const f = await realFont();
  const long = "Очень длинное название рекорда ".repeat(8);
  const wrapped = fitLines(long, f, 20, 720, 2);
  assert(wrapped.lines.length >= 1 && wrapped.lines.length <= 2);
  const huge = fitLines("Очень длинное название рекорда ".repeat(40), f, 20, 720, 2);
  assertEquals(huge.lines.length, 2);
  assert(huge.lines[1].endsWith("…"));
  const noSpaces = fitLines("Ы".repeat(300), f, 20, 720, 1);
  assertEquals(noSpaces.lines.length, 1);
  for (const r of [wrapped, huge, noSpaces]) {
    for (const line of r.lines) assert(f.widthOfTextAtSize(line, r.size) <= 720, line);
  }
  const mid = fitLines("слово ".repeat(40), f, 20, 720, 3);
  assert(mid.lines.length > 1 && mid.lines.length <= 3);
});

Deno.test("very long titles still fit", async () => {
  const f = await realFont();
  const title = "Очень длинное название рекорда ".repeat(8);
  const r = fitLines(title, f, 20, 720, 2);
  for (const line of r.lines) assert(f.widthOfTextAtSize(line, r.size) <= 720);
  const bytes = await buildCertificatePdf({ ...data, title, holderName: "Ы".repeat(200) }, await loadCertificateAssets(), "x");
  assertEquals((await PDFDocument.load(bytes)).getPageCount(), 1);
});

Deno.test("brand assets: Montserrat with Cyrillic and a PNG logo", async () => {
  const a = await loadCertificateAssets();
  for (const bytes of [a.regular, a.bold]) {
    const font = fontkit.create(bytes);
    assertEquals(font.familyName, "Montserrat");
    for (const ch of "ЫЁжQ") assert(font.hasGlyphForCodePoint(ch.codePointAt(0)!), ch);
  }
  assertEquals([...a.logo.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

Deno.test("PDF embeds Montserrat and the logo image", async () => {
  const doc = await PDFDocument.load(await buildCertificatePdf(data, await loadCertificateAssets(), "x"));
  const fonts: string[] = [];
  let images = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFRawStream ? obj.dict : obj instanceof PDFDict ? obj : null;
    if (!dict) continue;
    if (dict.get(PDFName.of("Type"))?.toString() === "/FontDescriptor") fonts.push(String(dict.get(PDFName.of("FontName"))));
    if (dict.get(PDFName.of("Subtype"))?.toString() === "/Image") images++;
  }
  assertEquals(fonts.length, 2);
  for (const f of fonts) assert(f.includes("Montserrat"), f);
  assert(images >= 2, "logo and QR code"); // a PNG with alpha also adds an SMask image
  assertStringIncludes(doc.getTitle() ?? "", "Global Best of Records");
});

Deno.test("fitLines wraps a long title onto two lines before shrinking it", async () => {
  const f = await realFont();
  const title = "Самое большое количество отжиманий на кулаках за один час без остановки в условиях высокогорья";
  assert(f.widthOfTextAtSize(title, 20) > 720 && f.widthOfTextAtSize(title, 20) < 1400, "needs two lines at 20pt");
  const r = fitLines(title, f, 20, 720, 2);
  assertEquals(r.size, 20);
  assertEquals(r.lines.length, 2);
  assertEquals(r.lines.join(" "), title);
  for (const line of r.lines) assert(f.widthOfTextAtSize(line, r.size) <= 720, line);
});

Deno.test("detail lines show the result when there is one", () => {
  const lines = detailLines(data, 0);
  assertEquals(lines.map((l) => [l.text, l.y]), [
    ["Result: 2806 push-ups", 272],
    ["2026-09-01 · Barys Arena, Astana, KZ", 252],
    ["Category: Sport & Fitness", 234],
  ]);
});

Deno.test("detail lines leave out an empty result and move up into its place", () => {
  const lines = detailLines({ ...data, result: "" }, 18);
  assertEquals(lines.map((l) => [l.text, l.y]), [
    ["2026-09-01 · Barys Arena, Astana, KZ", 254],
    ["Category: Sport & Fitness", 236],
  ]);
});

Deno.test("detail lines skip the separator when the date or place is missing", () => {
  assertEquals(detailLines({ ...data, recordDate: "" }, 0)[1].text, "Barys Arena, Astana, KZ");
  assertEquals(detailLines({ ...data, location: "" }, 0)[1].text, "2026-09-01");
});

Deno.test("fitLines with one line still shrinks", async () => {
  const f = await realFont();
  const r = fitLines("Айгерим Нурланова Айгеримовна-Длиннофамильная", f, 28, 400, 1);
  assertEquals(r.lines.length, 1);
  assert(r.size < 28 && f.widthOfTextAtSize(r.lines[0], r.size) <= 400);
});
