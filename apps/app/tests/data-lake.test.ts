import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dataSnapshotTool } from "../src/finance/operations/data-snapshot";
import { dataParquetTool } from "../src/finance/operations/data-parquet";
import { queryDuckdbTool } from "../src/finance/operations/duckdb-query";

const saved = process.env.YORAITO_DATA_DIR;
afterEach(() => { if (saved === undefined) delete process.env.YORAITO_DATA_DIR; else process.env.YORAITO_DATA_DIR = saved; });

describe("local Parquet/DuckDB data lake", () => {
  test("snapshots a CSV, converts to Parquet, and queries it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-lake-"));
    process.env.YORAITO_DATA_DIR = join(dir, "data");
    try {
      const source = join(dir, "orders.csv");
      writeFileSync(source, "id,name,amount\n1,Acme,100\n2,Beta,200\n");
      const snapshot = await dataSnapshotTool.run({ snapshotId: "sep", entity: "Reference", period: "2026-09", sourceFiles: [{ path: source, label: "Orders" }] }) as { snapshotId: string };
      expect(snapshot.snapshotId).toBe("sep");
      const parquet = await dataParquetTool.run({ snapshotId: "sep", file: "01-orders.csv", table: "orders" }) as { rows: number; parquetHash: string };
      expect(parquet.rows).toBe(2);
      expect(parquet.parquetHash).toHaveLength(64);
      const result = await queryDuckdbTool.run({ snapshotId: "sep", sql: "select sum(amount) as total from orders" }) as { rows: Array<{ total: number }>; queryHash: string };
      expect(result.rows[0]?.total).toBe(300);
      expect(result.queryHash).toHaveLength(64);
      expect(readFileSync(join(dir, "data", "snapshots", "sep", "manifest.json"), "utf8")).toContain("Orders");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("converts an XLSX snapshot to Parquet", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-lake-"));
    process.env.YORAITO_DATA_DIR = join(dir, "data");
    try {
      const { writeXlsxWorkbook } = await import("@openwork/workbook");
      const workbook = await writeXlsxWorkbook([{ name: "Orders", rows: [["id", "amount"], [1, 100], [2, 200]] }]);
      const source = join(dir, "orders.xlsx");
      writeFileSync(source, workbook.bytes);
      await dataSnapshotTool.run({ snapshotId: "xlsx", sourceFiles: [{ path: source }] });
      const parquet = await dataParquetTool.run({ snapshotId: "xlsx", file: "01-orders.xlsx", table: "orders" }) as { rows: number };
      expect(parquet.rows).toBe(2);
      const result = await queryDuckdbTool.run({ snapshotId: "xlsx", sql: "select sum(amount) as total from orders" }) as { rows: Array<{ total: number }> };
      expect(result.rows[0]?.total).toBe(300);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
