import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dataIngestTool } from "../src/finance/operations/data-ingest";
import { dataParquetTool, pickSheet, selectHeaderRow } from "../src/finance/operations/data-parquet";
import { dataSnapshotTool } from "../src/finance/operations/data-snapshot";
import { queryDuckdbTool } from "../src/finance/operations/duckdb-query";
import { tableReadTool } from "../src/finance/operations/table";

type Parquet = { rows: number; columns: Array<{ name: string }>; sheet?: string; skippedSheets?: string[] };

// A workbook shaped like real accountant files: a title row above the headers,
// and several sheets. All values are invented.
async function writeFixture(dir: string): Promise<string> {
  const { writeXlsxWorkbook } = await import("@openwork/workbook");
  const workbook = await writeXlsxWorkbook([
    { name: "Summary", rows: [["Month-End Close Dashboard"], [], ["task", "owner", "status"], ["Bank rec", "Ana", "done"], ["Accruals", "Raj", "open"]] },
    { name: "Orders", rows: [["id", "amount"], [1, 100], [2, 200], [3, 300]] },
    { name: "Notes", rows: [["note"], ["remember to post"]] },
  ]);
  const source = join(dir, "close.xlsx");
  writeFileSync(source, workbook.bytes);
  return source;
}

async function withLake<T>(run: (dir: string, source: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-xlsx-"));
  process.env.YORAITO_DATA_DIR = join(dir, "data");
  try { return await run(dir, await writeFixture(dir)); } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("data.parquet Excel options", () => {
  test("default is unchanged (first sheet, row 1 as header) but names the sheets it skipped", async () => {
    await withLake(async (_dir, source) => {
      await dataSnapshotTool.run({ snapshotId: "a", sourceFiles: [{ path: source }] });
      const result = await dataParquetTool.run({ snapshotId: "a", file: "01-close.xlsx", table: "t" }) as Parquet;
      expect(result.sheet).toBe("Summary");
      expect(result.skippedSheets).toEqual(["Orders", "Notes"]);
      // Row 1 is the title, so the title becomes the only named column: the old behaviour.
      expect(result.columns[0]?.name).toBe("Month-End Close Dashboard");
    });
  });

  test("reads a sheet by name or by position", async () => {
    await withLake(async (_dir, source) => {
      await dataSnapshotTool.run({ snapshotId: "b", sourceFiles: [{ path: source }] });
      const byName = await dataParquetTool.run({ snapshotId: "b", file: "01-close.xlsx", table: "orders", sheet: "Orders" }) as Parquet;
      const byIndex = await dataParquetTool.run({ snapshotId: "b", file: "01-close.xlsx", table: "orders_ix", sheet: 1 }) as Parquet;
      expect(byName.rows).toBe(3);
      expect(byIndex.rows).toBe(3);
      expect(byName.columns.map((c) => c.name)).toEqual(["id", "amount"]);
      expect(byName.skippedSheets).toEqual(["Summary", "Notes"]);
      const total = await queryDuckdbTool.run({ snapshotId: "b", sql: "select sum(amount) as total from orders" }) as { rows: Array<{ total: number }> };
      expect(total.rows[0]?.total).toBe(600);
    });
  });

  test("an unknown sheet fails and lists the available ones", async () => {
    await withLake(async (_dir, source) => {
      await dataSnapshotTool.run({ snapshotId: "c", sourceFiles: [{ path: source }] });
      await expect(dataParquetTool.run({ snapshotId: "c", file: "01-close.xlsx", table: "t", sheet: "Missing" })).rejects.toThrow("Available sheets: Summary, Orders, Notes");
      await expect(dataParquetTool.run({ snapshotId: "c", file: "01-close.xlsx", table: "t", sheet: 9 })).rejects.toThrow("not found");
    });
  });

  test("headerRow 'auto' and an explicit row both skip the title rows", async () => {
    await withLake(async (_dir, source) => {
      await dataSnapshotTool.run({ snapshotId: "d", sourceFiles: [{ path: source }] });
      const auto = await dataParquetTool.run({ snapshotId: "d", file: "01-close.xlsx", table: "auto_t", headerRow: "auto" }) as Parquet;
      const explicit = await dataParquetTool.run({ snapshotId: "d", file: "01-close.xlsx", table: "explicit_t", headerRow: 3 }) as Parquet;
      for (const result of [auto, explicit]) {
        expect(result.columns.map((c) => c.name)).toEqual(["task", "owner", "status"]);
        expect(result.rows).toBe(2);
      }
    });
  });
});

describe("data.ingest with several sheets of one workbook", () => {
  test("loads each listed sheet as its own table", async () => {
    await withLake(async (_dir, source) => {
      const result = await dataIngestTool.run({
        snapshotId: "multi",
        sources: [
          { path: source, sheet: "Summary", headerRow: "auto", table: "tasks" },
          { path: source, sheet: "Orders", table: "orders" },
        ],
      }) as { parquet: Array<{ table: string; rows: number; sheet?: string }> };
      expect(result.parquet.map((p) => [p.table, p.rows, p.sheet])).toEqual([["tasks", 2, "Summary"], ["orders", 3, "Orders"]]);
      const joined = await queryDuckdbTool.run({ snapshotId: "multi", sql: "select (select count(*) from tasks) as t, (select sum(amount) from orders) as o" }) as { rows: Array<{ t: number; o: number }> };
      expect(Number(joined.rows[0]?.t)).toBe(2);
      expect(Number(joined.rows[0]?.o)).toBe(600);
    });
  });
});

describe("pickSheet and selectHeaderRow", () => {
  const sheets = [{ name: "A" }, { name: "B" }];
  test("pickSheet", () => {
    expect(pickSheet(sheets).name).toBe("A");
    expect(pickSheet(sheets, "B").name).toBe("B");
    expect(pickSheet(sheets, 1).name).toBe("B");
    expect(() => pickSheet([], undefined)).toThrow("no sheets");
  });

  test("selectHeaderRow", () => {
    const grid = [["Title"], [], ["a", "b", "c"], ["1", "2", "3"]];
    expect(selectHeaderRow(grid)).toBe(0);
    expect(selectHeaderRow(grid, 3)).toBe(2);
    expect(selectHeaderRow(grid, "auto")).toBe(2);
    expect(() => selectHeaderRow(grid, 9)).toThrow("past the end");
  });

  test("auto does not pick a numeric row and falls back to row 1", () => {
    expect(selectHeaderRow([["1", "2"], ["3", "4"]], "auto")).toBe(0);
    expect(selectHeaderRow([], "auto")).toBe(0);
  });
});

describe("data.parquet CSV with a preamble above the headings", () => {
  // Shaped like a bank export: account details first, then the heading row. All values are invented.
  const csv = [
    "ACCOUNT DETAILS,,,", "Account Name:,Example Co,Branch:,Main",
    ...Array.from({ length: 40 }, (_, i) => `Detail ${i}:,x,,`),
    "Posted On,Narrative,Paid Out,Paid In",
    "07/09/2026,SUPPLIER,\"1,500.00\",",
    "08/09/2026,CUSTOMER,,\"2,000.00\"",
  ].join(String.fromCharCode(10));

  async function ingest(headerRow?: number | "auto") {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-csv-"));
    process.env.YORAITO_DATA_DIR = join(dir, "data");
    try {
      const source = join(dir, "statement.csv");
      writeFileSync(source, csv);
      await dataSnapshotTool.run({ snapshotId: "s", sourceFiles: [{ path: source }] });
      return await dataParquetTool.run({ snapshotId: "s", file: "01-statement.csv", table: "t", ...(headerRow === undefined ? {} : { headerRow }) }) as Parquet;
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  test("auto finds the real heading row, however far down it is", async () => {
    const result = await ingest("auto");
    expect(result.columns.map((column) => column.name)).toEqual(["Posted On", "Narrative", "Paid Out", "Paid In"]);
    expect(result.rows).toBe(2);
  });

  test("a 1-based row number is honoured", async () => {
    const result = await ingest(43);
    expect(result.columns[0]?.name).toBe("Posted On");
    expect(result.rows).toBe(2);
  });

  test("with no option the file is read exactly as before", async () => {
    const result = await ingest();
    expect(result.columns[0]?.name).not.toBe("Posted On");
  });
});

describe("table.read headerRow auto", () => {
  const NL = String.fromCharCode(10);
  const content = ["STATEMENT,,,", "Account:,Example Co,Branch:,Main", ...Array.from({ length: 6 }, (_, i) => `Detail ${i}:,x,,`), "Posted On,Narrative,Paid Out,Paid In", "07/09/2026,SUPPLIER,1500,", "08/09/2026,CUSTOMER,,2000"].join(NL);

  test("auto skips the lines above the headings", async () => {
    const table = await tableReadTool.run({ content, format: "csv", headerRow: "auto" }) as { headers: string[]; rows: Array<Record<string, unknown>> };
    expect(table.headers).toEqual(["Posted On", "Narrative", "Paid Out", "Paid In"]);
    expect(table.rows).toHaveLength(2);
  });

  test("with no option the first line is the header, as before", async () => {
    const table = await tableReadTool.run({ content, format: "csv" }) as { headers: string[] };
    expect(table.headers[0]).toBe("STATEMENT");
  });
});

describe("pickSheet and hidden sheets", () => {
  const sheets = [{ name: "Scratch", hidden: true }, { name: "Report", hidden: false }, { name: "Other" }];
  test("with nothing named, the first visible sheet is read, not a hidden one", () => {
    expect(pickSheet(sheets).name).toBe("Report");
  });
  test("a hidden sheet can still be read when it is named or numbered", () => {
    expect(pickSheet(sheets, "Scratch").name).toBe("Scratch");
    expect(pickSheet(sheets, 0).name).toBe("Scratch");
  });
  test("when every sheet is hidden the first one is read rather than failing", () => {
    expect(pickSheet([{ name: "A", hidden: true }, { name: "B", hidden: true }]).name).toBe("A");
  });
  test("a workbook with no hidden sheets behaves as before", () => {
    expect(pickSheet([{ name: "A" }, { name: "B" }]).name).toBe("A");
  });
});
