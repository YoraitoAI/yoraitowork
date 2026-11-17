import { describe, expect, test } from "bun:test";
import {
  buildZip,
  listZipEntries,
  openXlsxWorkbook,
  readZipEntryData,
  sheetGridRows,
  utf8Bytes,
  writeXlsxWorkbook,
  type ZipFileInput,
} from "@openwork/workbook";

// Real month-end files run past any fixed cell count: a month of Elite Research orders is ~130,000 cells written,
// and the Quantum gateway export (7,292 rows x 76 columns) ~554,000 cells read. The package has no cell cap; the
// zip byte limits bound memory (see workbook-zip-limits.test.ts).
describe("workbook cell counts", () => {
  const ROWS = 3_000;
  const COLUMNS = 100; // 300,000 cells: past the old 50,000 write cap and the old 250,000 read cap

  test("a 300,000-cell workbook is written and read back in full", async () => {
    const rows = Array.from({ length: ROWS }, (_, r) => Array.from({ length: COLUMNS }, (_, c) => r * COLUMNS + c));
    const written = await writeXlsxWorkbook([{ name: "Orders", rows }]);
    expect(written.sheets).toEqual([{ name: "Orders", rows: ROWS, columns: COLUMNS }]);

    const workbook = await openXlsxWorkbook(written.bytes);
    const sheet = await workbook.readSheet(workbook.sheets[0]!);
    expect(sheet.cells.length).toBe(ROWS * COLUMNS);
    expect(sheet.omittedCells).toBe(0);
    expect(sheet.lastRow).toBe(ROWS);

    const grid = sheetGridRows(sheet);
    expect(grid.length).toBe(ROWS);
    expect(grid[ROWS - 1]![COLUMNS - 1]).toBe(String(ROWS * COLUMNS - 1));
  }, 120_000);

  test("a caller can still cap what it reads and shows", async () => {
    const rows = Array.from({ length: 100 }, (_, r) => Array.from({ length: 10 }, (_, c) => r * 10 + c));
    const workbook = await openXlsxWorkbook((await writeXlsxWorkbook([{ name: "Small", rows }])).bytes);
    const capped = await workbook.readSheet(workbook.sheets[0]!, { cellLimit: 250 });
    expect(capped.cells.length).toBe(250);
    expect(capped.omittedCells).toBe(750);
    const full = await workbook.readSheet(workbook.sheets[0]!);
    expect(() => sheetGridRows(full, { maxCells: 500 })).toThrow("too large to show as an editable grid");
  });

  test("strings past the old 200,000 shared-string cap are read, not dropped", async () => {
    const COUNT = 200_005;
    const base = await writeXlsxWorkbook([{ name: "Codes", rows: [["placeholder"]] }]);
    const strings = Array.from({ length: COUNT }, (_, i) => `<si><t>code-${i}</t></si>`).join("");
    const sharedStrings = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${COUNT}" uniqueCount="${COUNT}">${strings}</sst>`;
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>${COUNT - 1}</v></c></row></sheetData></worksheet>`;
    const parts: ZipFileInput[] = [];
    for (const entry of listZipEntries(base.bytes)) {
      if (entry.name === "xl/sharedStrings.xml") continue;
      parts.push({ name: entry.name, data: entry.name === "xl/worksheets/sheet1.xml" ? utf8Bytes(sheet) : await readZipEntryData(base.bytes, entry) });
    }
    parts.push({ name: "xl/sharedStrings.xml", data: utf8Bytes(sharedStrings) });

    const workbook = await openXlsxWorkbook(await buildZip(parts));
    expect(workbook.sharedStringCount).toBe(COUNT);
    const read = await workbook.readSheet(workbook.sheets[0]!);
    expect(read.cells.map((cell) => cell.displayedValue)).toEqual(["code-0", `code-${COUNT - 1}`]);
  }, 120_000);
});
