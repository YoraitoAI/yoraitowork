import { describe, expect, test } from "bun:test";
import { openXlsxWorkbook, writeXlsxWorkbook } from "@openwork/workbook";

import { parseSpreadsheet, saveSpreadsheet } from "../src/react-app/domains/session/artifacts/artifact-spreadsheet-model";

/** An invented workbook with a formula and a second sheet: the things a save from the grid must not lose. */
async function workbook() {
  const { bytes } = await writeXlsxWorkbook([
    { name: "Data", header: false, rows: [["Item", "Amount"], ["A", 10], ["B", 20], ["Total", { formula: "SUM(B2:B3)" }]] },
    { name: "Notes", header: false, rows: [["keep me"]] },
  ]);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return { kind: "binary" as const, data: copy.buffer as ArrayBuffer };
}

async function read(content: { kind: "binary"; data: ArrayBuffer }, sheet: number) {
  const book = await openXlsxWorkbook(new Uint8Array(content.data));
  return book.readSheet(book.sheets[sheet]!, {});
}

describe("saving the spreadsheet grid", () => {
  test("only the edited cell changes; formulas and other sheets stay", async () => {
    const content = await workbook();
    const baseRows = await parseSpreadsheet({ name: "book.xlsx", content, sheet: 0 });
    const rows = baseRows.map((row) => [...row]);
    rows[1]![0] = "A (renamed)";

    const saved = await saveSpreadsheet({ name: "book.xlsx", content, rows, baseRows, sheetName: "Data" });
    expect(saved.kind).toBe("binary");
    const data = await read(saved as never, 0);
    expect(data.formulaCount).toBe(1);
    const grid = await parseSpreadsheet({ name: "book.xlsx", content: saved, sheet: 0 });
    expect(grid[1]![0]).toBe("A (renamed)");
    expect(grid[1]![1]).toBe("10");
    const notes = await parseSpreadsheet({ name: "book.xlsx", content: saved, sheet: 1 });
    expect(notes[0]![0]).toBe("keep me");
  });

  test("typed text that starts with = is stored as text, never as a formula", async () => {
    const content = await workbook();
    const baseRows = await parseSpreadsheet({ name: "book.xlsx", content, sheet: 0 });
    const rows = baseRows.map((row) => [...row]);
    rows[2]![0] = "=1+1";
    const saved = await saveSpreadsheet({ name: "book.xlsx", content, rows, baseRows, sheetName: "Data" });
    expect((await read(saved as never, 0)).formulaCount).toBe(1);
    expect((await parseSpreadsheet({ name: "book.xlsx", content: saved, sheet: 0 }))[2]![0]).toBe("=1+1");
  });

  test("a row and a column added in the grid are written; no edit returns the same file", async () => {
    const content = await workbook();
    const baseRows = await parseSpreadsheet({ name: "book.xlsx", content, sheet: 0 });
    expect(await saveSpreadsheet({ name: "book.xlsx", content, rows: baseRows, baseRows, sheetName: "Data" })).toBe(content);

    const rows = baseRows.map((row) => [...row, ""]);
    rows[0]![2] = "Note";
    rows.push(["C", "30", ""]);
    const saved = await saveSpreadsheet({ name: "book.xlsx", content, rows, baseRows, sheetName: "Data" });
    const grid = await parseSpreadsheet({ name: "book.xlsx", content: saved, sheet: 0 });
    expect(grid[0]![2]).toBe("Note");
    expect(grid[4]!.slice(0, 2)).toEqual(["C", "30"]);
    expect((await read(saved as never, 0)).formulaCount).toBe(1);
  });

  test("a delimited file is still rewritten as text", async () => {
    const saved = await saveSpreadsheet({ name: "t.csv", content: { kind: "text", data: "a,b\n1,2\n" }, rows: [["a", "b"], ["1", "3"]], baseRows: [["a", "b"], ["1", "2"]] });
    expect(saved).toEqual({ kind: "text", data: "a,b\n1,3\n" });
  });
});
