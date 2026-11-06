import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { buildZip, utf8Bytes } from "@openwork/workbook";

import { documentExtractTool, } from "../src/finance/operations";
import { wordXmlToText } from "../src/finance/operations/document";

type Extracted = { text: string; format: string; engine: string; chars: number };

const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (data: Uint8Array) => { let c = 0xffffffff; for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** A minimal zip writer with no size limits, so tests can build archives the strict shared writer refuses (big screenshots, zip bombs). */
function bigZip(files: Array<{ name: string; data: Uint8Array; deflate?: boolean }>): Uint8Array {
  const parts: Uint8Array[] = []; const central: Uint8Array[] = []; let offset = 0;
  for (const file of files) {
    const body = file.deflate ? new Uint8Array(deflateRawSync(file.data)) : file.data;
    const name = new TextEncoder().encode(file.name);
    const local = new DataView(new ArrayBuffer(30)); local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(8, file.deflate ? 8 : 0, true);
    local.setUint32(14, crc32(file.data), true); local.setUint32(18, body.length, true); local.setUint32(22, file.data.length, true); local.setUint16(26, name.length, true);
    const head = new DataView(new ArrayBuffer(46)); head.setUint32(0, 0x02014b50, true); head.setUint16(4, 20, true); head.setUint16(6, 20, true); head.setUint16(10, file.deflate ? 8 : 0, true);
    head.setUint32(16, crc32(file.data), true); head.setUint32(20, body.length, true); head.setUint32(24, file.data.length, true); head.setUint16(28, name.length, true); head.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), name, body); central.push(new Uint8Array(head.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)]; const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0)); let at = 0; for (const c of all) { out.set(c, at); at += c.length; } return out;
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const para = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

async function docx(dir: string, name: string, bodyXml: string, extra: Array<{ name: string; data: Uint8Array }> = []): Promise<string> {
  const bytes = await buildZip([
    { name: "[Content_Types].xml", data: utf8Bytes('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: "word/document.xml", data: utf8Bytes(`<?xml version="1.0"?><w:document ${W}><w:body>${bodyXml}</w:body></w:document>`) },
    ...extra,
  ]);
  const path = join(dir, name);
  writeFileSync(path, bytes);
  return path;
}

async function withDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-docx-"));
  try { return await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("document.extract for Word files", () => {
  test("reads paragraphs in order, one per line", async () => {
    await withDir(async (dir) => {
      const path = await docx(dir, "sop.docx", para("1. Open the bank statement") + para("2. Match each line to the ledger"));
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.format).toBe("docx");
      expect(result.engine).toBe("docx");
      expect(result.text).toBe("1. Open the bank statement\n2. Match each line to the ledger");
    });
  });

  test("decodes entities, tabs and line breaks, and flattens tables", async () => {
    await withDir(async (dir) => {
      const table = "<w:tbl><w:tr><w:tc>" + para("Account") + "</w:tc><w:tc>" + para("Debit") + "</w:tc></w:tr><w:tr><w:tc>" + para("Cash &amp; Bank") + "</w:tc><w:tc>" + para("100") + "</w:tc></w:tr></w:tbl>";
      const body = para("Tom &amp; Jerry &lt;draft&gt; &#65;&#x42;") + "<w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t></w:r></w:p>" + table;
      const text = (await documentExtractTool.run({ path: await docx(dir, "e.docx", body) }) as Extracted).text;
      expect(text).toContain("Tom & Jerry <draft> AB");
      expect(text).toContain("a\tb\nc");
      expect(text).toContain("Cash & Bank");
      expect(text.indexOf("Account")).toBeLessThan(text.indexOf("Cash & Bank"));
    });
  });

  test("a large Word file (screenshots) is accepted because only the text part is read", async () => {
    await withDir(async (dir) => {
      const picture = new Uint8Array(6 * 1024 * 1024).map((_, i) => (i * 2654435761) >>> 24); // 6 MB of noisy bytes, over the 5 MB text limit and the shared reader's 2 MB entry limit
      const path = join(dir, "big.docx");
      writeFileSync(path, bigZip([{ name: "word/document.xml", data: utf8Bytes(`<w:document ${W}><w:body>${para("Step one")}</w:body></w:document>`), deflate: true }, { name: "word/media/image1.png", data: picture }]));
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.text).toBe("Step one");
      expect(result.chars).toBe(8);
    });
  });

  test("a zip without a Word body is rejected with a clear message", async () => {
    await withDir(async (dir) => {
      const bytes = await buildZip([{ name: "hello.txt", data: utf8Bytes("hi") }]);
      const path = join(dir, "not-word.docx");
      writeFileSync(path, bytes);
      await expect(documentExtractTool.run({ path })).rejects.toThrow("no word/document.xml");
    });
  });

  test("a Word body that inflates past the cap is refused (zip-bomb guard)", async () => {
    await withDir(async (dir) => {
      const huge = utf8Bytes(`<w:document ${W}><w:body>${"<w:p><w:r><w:t>a</w:t></w:r></w:p>".repeat(900_000)}</w:body></w:document>`); // ~30 MB of XML
      const path = join(dir, "bomb.docx");
      writeFileSync(path, bigZip([{ name: "word/document.xml", data: huge, deflate: true }]));
      await expect(documentExtractTool.run({ path })).rejects.toThrow(/limit|exceeds/);
    });
  });

  test("a corrupt .docx is rejected, not turned into garbage text", async () => {
    await withDir(async (dir) => {
      const path = join(dir, "corrupt.docx");
      writeFileSync(path, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 1, 2, 3]));
      await expect(documentExtractTool.run({ path })).rejects.toThrow();
    });
  });
});

describe("document.extract refuses binary files as text", () => {
  test("a Word file given the wrong extension is not decoded as text", async () => {
    await withDir(async (dir) => {
      const real = await docx(dir, "real.docx", para("hello"));
      const wrong = join(dir, "real.dat");
      writeFileSync(wrong, await (await import("node:fs/promises")).readFile(real));
      await expect(documentExtractTool.run({ path: wrong })).rejects.toThrow("binary file");
    });
  });

  test("plain text files still work, including non-ASCII", async () => {
    await withDir(async (dir) => {
      const path = join(dir, "note.txt");
      writeFileSync(path, "Prepaid expense – amortise over 12 months\nline two");
      const result = await documentExtractTool.run({ path }) as Extracted;
      expect(result.format).toBe("text");
      expect(result.text).toContain("amortise over 12 months");
    });
  });
});

describe("wordXmlToText", () => {
  test("collapses runs of blank lines and trims trailing spaces", () => {
    expect(wordXmlToText(`${para("a")}<w:p/>${para("")}${para("")}${para("b")}`)).toBe("a\n\nb");
  });
});
