import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildZip, utf8Bytes } from "@openwork/workbook";

import { documentExtractTool } from "../src/finance/operations";

type Extracted = {
  text: string;
  parts?: string[];
  warnings?: string[];
  pages?: { count: number; charsPerPage: number[]; withoutText: number[]; littleTextOverGraphics: number[] };
};

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const para = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const cell = (text: string) => `<w:tc>${para(text)}</w:tc>`;
const row = (...cells: string[]) => `<w:tr>${cells.map(cell).join("")}</w:tr>`;
const part = (name: string, root: string, inner: string) => ({ name, data: utf8Bytes(`<?xml version="1.0"?><w:${root} ${W}>${inner}</w:${root}>`) });

async function inTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-extract-"));
  try { return await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function docx(dir: string, body: string, extra: Array<{ name: string; data: Uint8Array }> = []): Promise<string> {
  const bytes = await buildZip([
    { name: "[Content_Types].xml", data: utf8Bytes('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    part("word/document.xml", "document", `<w:body>${body}</w:body>`),
    ...extra,
  ]);
  const path = join(dir, "file.docx");
  writeFileSync(path, bytes);
  return path;
}

describe("Word: the whole document, not only the body", () => {
  test("headers, footers, footnotes and comments are read and labelled, with the body unchanged", async () => {
    await inTempDir(async (dir) => {
      const path = await docx(dir, para("Step 1: reconcile the bank accounts."), [
        part("word/header1.xml", "hdr", para("Document No: SOP-FIN-007   Effective: 2026-01-01")),
        part("word/footer1.xml", "ftr", para("Confidential - page footer")),
        part("word/footnotes.xml", "footnotes", para("Footnote: see policy 4.2")),
        part("word/comments.xml", "comments", para("Reviewer: check the threshold")),
      ]);
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.text).toContain("[Header]\nDocument No: SOP-FIN-007   Effective: 2026-01-01");
      expect(result.text).toContain("Step 1: reconcile the bank accounts.");
      expect(result.text).toContain("[Footer]\nConfidential - page footer");
      expect(result.text).toContain("[Footnotes]\nFootnote: see policy 4.2");
      expect(result.text).toContain("[Comments]\nReviewer: check the threshold");
      expect(result.text.startsWith("[Header]")).toBe(true);
      expect(result.parts).toEqual(["header", "footer", "footnotes", "comments"]);
    });
  });

  test("the same header repeated for first, even and odd pages appears once", async () => {
    await inTempDir(async (dir) => {
      const path = await docx(dir, para("Body"), [
        part("word/header1.xml", "hdr", para("SOP-FIN-007")),
        part("word/header2.xml", "hdr", para("SOP-FIN-007")),
        part("word/header3.xml", "hdr", para("SOP-FIN-007 (first page)")),
      ]);
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.text.match(/SOP-FIN-007\n/g)?.length ?? 0).toBe(1);
      expect(result.text).toContain("SOP-FIN-007 (first page)");
    });
  });

  test("a table row is one line with its cells separated, and entities are decoded once", async () => {
    await inTempDir(async (dir) => {
      const table = `<w:tbl>${row("Revision", "Date", "Approved by")}${row("2", "2026-01-10", "Ops &amp; Finance")}</w:tbl>`;
      const path = await docx(dir, para("Before") + table + para("After"));
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.text).toBe("Before\nRevision | Date | Approved by\n2 | 2026-01-10 | Ops & Finance\nAfter");
    });
  });

  test("a document with only a body reads exactly as before: no labels, no parts, no warnings", async () => {
    await inTempDir(async (dir) => {
      const path = await docx(dir, para("One") + para("Two"));
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.text).toBe("One\nTwo");
      expect(result.parts).toBeUndefined();
      expect(result.warnings).toBeUndefined();
    });
  });

  test("images are counted and the reader says their content is not read", async () => {
    await inTempDir(async (dir) => {
      const path = await docx(dir, para("Signed below"), [
        { name: "word/media/image1.png", data: new Uint8Array([1, 2, 3]) },
        { name: "word/media/image2.png", data: new Uint8Array([4, 5, 6]) },
      ]);
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.warnings?.join(" ")).toContain("2 images");
      expect(result.warnings?.join(" ")).toContain("not read");
    });
  });

  test("a cut at maxChars is reported", async () => {
    await inTempDir(async (dir) => {
      const path = await docx(dir, para("abcdefghij"));
      const result = await documentExtractTool.run({ path, maxChars: 4 }) as Extracted;
      expect(result.text).toBe("abcd");
      expect(result.warnings?.join(" ")).toContain("4 of 10");
    });
  });
});

/** A small valid PDF: a string is a page of text, null is a page with a drawing and no text (like a scan). */
function pdf(pages: Array<string | null>): Buffer {
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const contents = pages.map((page) => {
    const stream = page === null ? "0.2 0.4 0.8 rg 100 400 300 200 re f" : `BT /F1 20 Tf 72 700 Td (${page.replace(/[\\()]/g, (char) => `\\${char}`)}) Tj ET`;
    return add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  });
  const pagesObject = objects.length + 1 + contents.length;
  const pageObjects = contents.map((content) => add(`<< /Type /Page /Parent ${pagesObject} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  add(`<< /Type /Pages /Kids [${pageObjects.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjects.length} >>`);
  const catalog = add(`<< /Type /Catalog /Pages ${pagesObject} 0 R >>`);
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => { offsets.push(Buffer.byteLength(out, "latin1")); out += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

describe("PDF: pages with no text are reported, not dropped silently", () => {
  test("a scanned page in the middle is named, counted and warned about", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "policy.pdf");
      writeFileSync(path, pdf(["Expense policy page one. Limit per claim is 500.", null, "Expense policy page three. Approval needed above 500."]));
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.pages?.count).toBe(3);
      expect(result.pages?.withoutText).toEqual([2]);
      expect(result.pages?.charsPerPage[1]).toBe(0);
      expect(result.pages?.charsPerPage[0]).toBeGreaterThan(10);
      expect(result.warnings?.join(" ")).toContain("Page 2 has no text layer");
      expect(result.warnings?.join(" ")).toContain("does not do OCR");
      expect(result.text).toContain("page one");
      expect(result.text).toContain("page three");
    });
  });

  test("a PDF whose pages all have text has no warning", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "ok.pdf");
      writeFileSync(path, pdf(["First page text", "Second page text"]));
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.pages).toMatchObject({ count: 2, withoutText: [] });
      expect(result.warnings).toBeUndefined();
    });
  });
});

/**
 * A PDF of five pages: a scan (a page-size image) with a short reference typed on top, a page of text, a short page of text, a page
 * of outlined text (vector paths) with a short note, and a scan with no text at all.
 */
async function scanWithNotes(path: string, note: string): Promise<void> {
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const { PNG } = await import("pngjs");
  const scan = new PNG({ width: 60, height: 80 });
  scan.data.fill(200);
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const image = await document.embedPng(PNG.sync.write(scan));
  const first = document.addPage([612, 792]);
  first.drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  first.drawText(note, { x: 400, y: 700, size: 14, font });
  document.addPage([612, 792]).drawText("Freight invoice. ".repeat(20), { x: 30, y: 700, size: 10, font, maxWidth: 550 });
  document.addPage([612, 792]).drawText("Short page", { x: 30, y: 700, size: 12, font });
  // Text turned into outlines: hundreds of small vector paths, and a short note in real text.
  const outlined = document.addPage([612, 792]);
  for (let index = 0; index < 300; index += 1) outlined.drawRectangle({ x: 20 + (index % 30) * 18, y: 600 - Math.floor(index / 30) * 20, width: 8, height: 12 });
  outlined.drawText("(1,025.31)", { x: 400, y: 700, size: 14, font });
  const imageOnly = document.addPage([612, 792]);
  imageOnly.drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  writeFileSync(path, await document.save());
}

describe("PDF: a scan with a few words typed on top is reported, not taken as read", () => {
  test("image or outlined pages with only a short note are named and warned about; short text pages and pure scans are not mixed up", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "scan-with-note.pdf");
      await scanWithNotes(path, "838000001");
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.pages?.count).toBe(5);
      expect(result.pages?.charsPerPage[0]).toBe(9);
      expect(result.pages?.littleTextOverGraphics).toEqual([1, 4]);
      expect(result.pages?.withoutText).toEqual([5]);
      const warnings = result.warnings?.join(" ") ?? "";
      expect(warnings).toContain("Pages 1, 4 are mostly an image or drawing with only 9, 10 characters of text");
      expect(warnings).toContain("Only that text was read, not what the page shows");
      expect(warnings).toContain("Page 5 has no text layer");
    });
  });

  test("a PDF of text pages has nothing over an image", async () => {
    await inTempDir(async (dir) => {
      const path = join(dir, "ok.pdf");
      writeFileSync(path, pdf(["First page text", "Second page text"]));
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.pages?.littleTextOverGraphics).toEqual([]);
    });
  });
});
