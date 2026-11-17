import { describe, expect, test } from "bun:test";
import { deflateRawSync } from "node:zlib";
import {
  MAX_COMPRESSED_BYTES,
  MAX_ENTRY_UNCOMPRESSED_BYTES,
  MAX_TOTAL_UNCOMPRESSED_BYTES,
  listZipEntries,
  openXlsxWorkbook,
  readZipEntryData,
  utf8Bytes,
  writeXlsxWorkbook,
  buildZip,
  type ZipFileInput,
} from "@openwork/workbook";

type RawEntry = { name: string; compressed: Uint8Array; method: number; declaredSize: number };

/** Hand-built ZIP so a test can put any value in the size fields. */
function rawZip(entries: RawEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const n = new TextEncoder().encode(entry.name);
    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, entry.method, true);
    lv.setUint32(18, entry.compressed.byteLength, true);
    lv.setUint32(22, entry.declaredSize, true);
    lv.setUint16(26, n.byteLength, true);
    chunks.push(local, n, entry.compressed);
    const c = new Uint8Array(46);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, entry.method, true);
    cv.setUint32(20, entry.compressed.byteLength, true);
    cv.setUint32(24, entry.declaredSize, true);
    cv.setUint16(28, n.byteLength, true);
    cv.setUint32(42, offset, true);
    central.push(c, n);
    offset += local.byteLength + n.byteLength + entry.compressed.byteLength;
  }
  const centralSize = central.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((sum, chunk) => sum + chunk.byteLength, 0));
  let at = 0;
  for (const chunk of all) { out.set(chunk, at); at += chunk.byteLength; }
  return out;
}

describe("workbook zip limits", () => {
  test("files up to 25 MiB are accepted, with room for a sheet ten times that size once inflated", () => {
    expect(MAX_COMPRESSED_BYTES).toBe(25 * 1024 * 1024);
    // Client exports compress about 10:1, so a file at the compressed limit must still fit the inflated caps.
    expect(MAX_ENTRY_UNCOMPRESSED_BYTES).toBeGreaterThanOrEqual(10 * MAX_COMPRESSED_BYTES);
    expect(MAX_TOTAL_UNCOMPRESSED_BYTES).toBeGreaterThan(MAX_ENTRY_UNCOMPRESSED_BYTES);
  });

  test("a workbook between the old 12 MiB limit and 25 MiB opens", async () => {
    // Random bytes don't compress, so an embedded 20 MiB file keeps the workbook at about 20 MiB on disk.
    const small = await writeXlsxWorkbook([{ name: "Orders", rows: [["Order", "Amount"], ["A-1", 10]] }]);
    const media = new Uint8Array(20 * 1024 * 1024);
    for (let at = 0; at < media.byteLength; at += 65_536) crypto.getRandomValues(media.subarray(at, at + 65_536));
    const parts: ZipFileInput[] = [{ name: "xl/media/attachment.bin", data: media }];
    for (const entry of listZipEntries(small.bytes)) parts.push({ name: entry.name, data: await readZipEntryData(small.bytes, entry) });
    const bytes = await buildZip(parts);
    expect(bytes.byteLength).toBeGreaterThan(12 * 1024 * 1024);
    expect(bytes.byteLength).toBeLessThanOrEqual(MAX_COMPRESSED_BYTES);
    const workbook = await openXlsxWorkbook(bytes);
    const sheet = await workbook.readSheet(workbook.sheets[0]!);
    expect(sheet.cells.map((cell) => cell.displayedValue)).toEqual(["Order", "Amount", "A-1", "10"]);
  }, 120_000);

  test("a file over the compressed limit is rejected before it is read", () => {
    expect(() => listZipEntries(new Uint8Array(30 * 1024 * 1024))).toThrow("The file is 30 MB; the compressed byte limit is 25 MB.");
  });

  test("a 60,000-row sheet (well past the old 2 MiB entry cap) round-trips", async () => {
    // Write a small workbook and swap in a hand-built 60,000-row sheet part.
    const small = await writeXlsxWorkbook([{ name: "Statement", rows: [["Date", "Reference", "Description", "Debit", "Credit", "Balance"]] }]);
    const rowXml: string[] = [];
    for (let i = 0; i < 60_000; i += 1) {
      const r = i + 1;
      const text = (col: string, value: string) => `<c r="${col}${r}" t="inlineStr"><is><t>${value}</t></is></c>`;
      rowXml.push(`<row r="${r}">${text("A", `2025-01-${String((i % 28) + 1).padStart(2, "0")}`)}${text("B", `TXN-${i}-${(i * 7919) % 100003}`)}${text("C", `Gateway settlement batch ${i} merchant ${(i * 31) % 977}`)}<c r="D${r}"><v>${(i * 1.37).toFixed(2)}</v></c><c r="E${r}"><v>${(i * 0.91).toFixed(2)}</v></c><c r="F${r}"><v>${(i * 2.5).toFixed(2)}</v></c></row>`);
    }
    const bigSheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:F60000"/><sheetData>${rowXml.join("")}</sheetData></worksheet>`;
    const parts: ZipFileInput[] = [];
    for (const entry of listZipEntries(small.bytes)) {
      parts.push({ name: entry.name, data: entry.name === "xl/worksheets/sheet1.xml" ? utf8Bytes(bigSheet) : await readZipEntryData(small.bytes, entry) });
    }
    const written = { bytes: await buildZip(parts) };
    const sheetEntry = listZipEntries(written.bytes).find((entry) => entry.name === "xl/worksheets/sheet1.xml");
    expect(sheetEntry).toBeDefined();
    expect(sheetEntry?.uncompressedSize).toBeGreaterThan(2 * 1024 * 1024);
    const workbook = await openXlsxWorkbook(written.bytes);
    const info = workbook.sheets[0];
    expect(info?.name).toBe("Statement");
    if (!info) throw new Error("sheet missing");
    const sheet = await workbook.readSheet(info, { cellLimit: 1_000_000 });
    expect(sheet.lastRow).toBe(60_000);
    expect(sheet.omittedCells).toBe(0);
  }, 120_000);

  test("an entry that declares more than the per-entry cap is rejected", () => {
    const zip = rawZip([{ name: "big.xml", compressed: deflateRawSync(new Uint8Array(1024)), method: 8, declaredSize: MAX_ENTRY_UNCOMPRESSED_BYTES + 1 }]);
    expect(() => listZipEntries(zip)).toThrow("per-entry uncompressed limit");
  });

  test("a header that lies about the inflated size cannot exceed its declared size", async () => {
    // 30 MiB of zeros deflates to ~30 KB; declare a size that passes the ratio check.
    const compressed = new Uint8Array(deflateRawSync(new Uint8Array(30 * 1024 * 1024)));
    const declaredSize = Math.min(compressed.byteLength * 100, MAX_ENTRY_UNCOMPRESSED_BYTES);
    const zip = rawZip([{ name: "bomb.xml", compressed, method: 8, declaredSize }]);
    const [entry] = listZipEntries(zip);
    expect(entry).toBeDefined();
    if (!entry) throw new Error("entry missing");
    await expect(readZipEntryData(zip, entry)).rejects.toThrow("inflated beyond its declared size");
  });

  test("an archive whose declared total exceeds the total cap is rejected", () => {
    // Each part declares the per-entry maximum with enough compressed bytes to pass the 100:1 ratio check, so only
    // the total cap can reject the archive. The listing reads sizes only; nothing is inflated.
    const compressed = new Uint8Array(Math.ceil(MAX_ENTRY_UNCOMPRESSED_BYTES / 100));
    const parts = Math.floor(MAX_TOTAL_UNCOMPRESSED_BYTES / MAX_ENTRY_UNCOMPRESSED_BYTES) + 1;
    const entries: RawEntry[] = [];
    for (let i = 0; i < parts; i += 1) entries.push({ name: `p${i}.xml`, compressed, method: 8, declaredSize: MAX_ENTRY_UNCOMPRESSED_BYTES });
    expect(() => listZipEntries(rawZip(entries))).toThrow("total uncompressed limit");
  });

  test("ZIP64 markers are still rejected", () => {
    const zip = rawZip([{ name: "a.xml", compressed: new Uint8Array(0), method: 0, declaredSize: 0 }]);
    new DataView(zip.buffer).setUint32(zip.byteLength - 22 + 16, 0xffffffff, true);
    expect(() => listZipEntries(zip)).toThrow("ZIP64 archives are not supported");
  });
});
