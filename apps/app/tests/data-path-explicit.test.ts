import { describe, expect, test } from "bun:test";
import { parseDelimited as neutralParseDelimited, splitDelimited } from "../src/finance/data/delimited";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeXlsxWorkbook } from "@openwork/workbook";

import { validateFlowDefinition, validateNewFlow } from "../src/finance/flows/runner";
import { dataParquetTool } from "../src/finance/operations/data-parquet";
import { dataSnapshotTool } from "../src/finance/operations/data-snapshot";
import { queryDuckdbTool } from "../src/finance/operations/duckdb-query";
import { tableReadTool } from "../src/finance/operations/table";

type Cell = string | number;
type ReadResult = { headers: string[]; rows: Array<Record<string, unknown>>; source: { sheet?: string; sheets?: string[]; headerRow: number; skippedRows: number } };

// Workbooks of different shapes, all invented: a title above the headings, several sheets, headings that are
// numbers, and totals under the data. None of them is read by guessing.
async function workbook(dir: string): Promise<string> {
  const { bytes } = await writeXlsxWorkbook([
    { name: "Cover", rows: [["Quarterly pack"], ["Prepared by finance"]] },
    { name: "Ledger", rows: [["Example Co ledger"], [], ["Date", "Account", "Amount"], ["2026-01-05", "Rent", 1200], ["2026-01-06", "Fuel", 80], ["Total", "", 1280]] },
    { name: "Years", rows: [[2024, 2025], [10, 20]] },
  ]);
  const path = join(dir, "pack.xlsx");
  writeFileSync(path, bytes);
  return path;
}

async function inTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-explicit-"));
  process.env.YORAITO_DATA_DIR = join(dir, "data");
  try { return await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("table.read reads the file as it is, and says what it used", () => {
  test("by default: the first sheet, the first row as headings, nothing guessed", async () => {
    await inTempDir(async (dir) => {
      const result = await tableReadTool.run({ path: await workbook(dir) }) as ReadResult;
      expect(result.source).toEqual({ sheet: "Cover", sheets: ["Cover", "Ledger", "Years"], headerRow: 0, skippedRows: 0 });
      expect(result.headers).toEqual(["Quarterly pack"]);
    });
  });

  test("a named sheet and an explicit heading row are honoured", async () => {
    await inTempDir(async (dir) => {
      const result = await tableReadTool.run({ path: await workbook(dir), sheet: "Ledger", headerRow: 2 }) as ReadResult;
      expect(result.headers).toEqual(["Date", "Account", "Amount"]);
      expect(result.source).toMatchObject({ sheet: "Ledger", headerRow: 2, skippedRows: 2 });
      expect(result.rows.map((row) => row.Account)).toEqual(["Rent", "Fuel", ""]);
    });
  });

  test("totals under the data are returned, not silently dropped", async () => {
    await inTempDir(async (dir) => {
      const result = await tableReadTool.run({ path: await workbook(dir), sheet: "Ledger", headerRow: 2 }) as ReadResult;
      expect(result.rows).toHaveLength(3);
      expect(result.rows[2]?.Date).toBe("Total");
    });
  });

  test("headings that are numbers are taken as given when the row is named", async () => {
    await inTempDir(async (dir) => {
      const result = await tableReadTool.run({ path: await workbook(dir), sheet: "Years", headerRow: 0 }) as ReadResult;
      expect(result.headers).toEqual(["2024", "2025"]);
    });
  });

  test("an unknown sheet and a row past the end are clear errors", async () => {
    await inTempDir(async (dir) => {
      const path = await workbook(dir);
      await expect(tableReadTool.run({ path, sheet: "Missing" })).rejects.toThrow("not found");
      await expect(tableReadTool.run({ path, sheet: "Years", headerRow: 9 })).rejects.toThrow("past the end");
    });
  });

  test("a CSV reports the row it used and how many lines it skipped", async () => {
    const content = ["Report", "Account: x", "Date,Amount", "2026-01-01,5"].join(String.fromCharCode(10));
    const result = await tableReadTool.run({ content, format: "csv", headerRow: 2 }) as ReadResult;
    expect(result.headers).toEqual(["Date", "Amount"]);
    expect(result.source).toEqual({ headerRow: 2, skippedRows: 2 });
  });
});

describe("a new flow must name its heading row", () => {
  const lookup = { get: (name: string) => (name === "table.read" ? tableReadTool : undefined) } as Parameters<typeof validateFlowDefinition>[1];
  const flow = (input: Record<string, unknown>) => ({ schemaVersion: 1 as const, id: "f", name: "f", version: 1, createdAt: "2026-01-01T00:00:00Z", inputSlots: [], steps: [{ id: "read", op: "table.read", input }] });

  test("headerRow auto is refused, with a message that says what to do", () => {
    const errors = validateNewFlow(flow({ path: "a.csv", headerRow: "auto" }), lookup);
    expect(errors.join(" ")).toContain('headerRow "auto" is a guess');
  });

  test("it is found inside nested inputs too, such as the sources of an ingest", () => {
    const errors = validateNewFlow(flow({ sources: [{ path: "a.csv", headerRow: "auto" }] }), lookup);
    expect(errors.length).toBeGreaterThan(0);
  });

  test("an explicit row is accepted", () => {
    expect(validateNewFlow(flow({ path: "a.csv", headerRow: 2 }), lookup)).toEqual([]);
  });

  test("a flow that was frozen earlier with auto still runs: run-time validation does not apply the rule", () => {
    expect(validateFlowDefinition(flow({ path: "a.csv", headerRow: "auto" }), lookup)).toEqual([]);
  });
});

describe("query.duckdb never reads a whole large result", () => {
  async function snapshotWithRows(dir: string, count: number) {
    const csv = ["id,amount", ...Array.from({ length: count }, (_, i) => `${i},${i * 2}`)].join(String.fromCharCode(10));
    const source = join(dir, "big.csv");
    writeFileSync(source, csv);
    await dataSnapshotTool.run({ snapshotId: "big", sourceFiles: [{ path: source }] });
    await dataParquetTool.run({ snapshotId: "big", file: "01-big.csv", table: "t" });
  }

  test("the limit is respected and truncation is reported", async () => {
    await inTempDir(async (dir) => {
      await snapshotWithRows(dir, 3000);
      const small = await queryDuckdbTool.run({ snapshotId: "big", sql: "select * from t", limit: 5 }) as { rows: unknown[]; truncated: boolean };
      expect(small.rows).toHaveLength(5);
      expect(small.truncated).toBe(true);
      const all = await queryDuckdbTool.run({ snapshotId: "big", sql: "select * from t", limit: 5000 }) as { rows: unknown[]; truncated: boolean };
      expect(all.rows).toHaveLength(3000);
      expect(all.truncated).toBe(false);
    });
  });

  test("an aggregate still returns its single row", async () => {
    await inTempDir(async (dir) => {
      await snapshotWithRows(dir, 100);
      const result = await queryDuckdbTool.run({ snapshotId: "big", sql: "select count(*) as n from t", limit: 10 }) as { rows: Array<{ n: unknown }>; truncated: boolean };
      expect(result.rows).toHaveLength(1);
      expect(result.truncated).toBe(false);
    });
  });
});

describe("neutral delimited reader", () => {
  test("splits quotes, escaped quotes, CRLF and a BOM, and keeps every line when asked", () => {
    const text = '\uFEFFa,b\r\n"x,1","say ""hi"""\r\n\r\nlast,row';
    expect(splitDelimited(text)).toEqual([["a", "b"], ["x,1", 'say "hi"'], ["last", "row"]]);
    expect(splitDelimited(text, undefined, true)).toHaveLength(4);
  });

  test("the heading row is the one it is told, never one it finds", () => {
    const text = ["Title line", "Period 1", "name,qty", "pen,2"].join("\n");
    expect(neutralParseDelimited(text, ",", 2)).toEqual({ headers: ["name", "qty"], rows: [["pen", "2"]] });
    // Default is the first line: no vocabulary is used to look further down.
    expect(neutralParseDelimited("date,amount\n2026-01-01,5").headers).toEqual(["date", "amount"]);
    expect(neutralParseDelimited("alpha,beta\n1,2").headers).toEqual(["alpha", "beta"]);
  });

  test("an empty input and a heading row past the end are handled, not guessed", () => {
    expect(neutralParseDelimited("")).toEqual({ headers: [], rows: [] });
    expect(neutralParseDelimited("only,header", ",", 9)).toEqual({ headers: ["only", "header"], rows: [] });
  });

  test("the delimiter is the one the first line holds most of", () => {
    expect(splitDelimited("a;b;c\n1;2;3")[1]).toEqual(["1", "2", "3"]);
    expect(splitDelimited("a\tb\n1\t2")[1]).toEqual(["1", "2"]);
  });
});
