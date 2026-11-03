import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dataSnapshotTool } from "../src/finance/operations/data-snapshot";
import { dataParquetTool } from "../src/finance/operations/data-parquet";
import { queryDuckdbTool } from "../src/finance/operations/duckdb-query";
import { dataContractTool } from "../src/finance/operations/data-contract";
import { dataInspectTool, dataSnapshotListTool } from "../src/finance/operations/data-snapshot";
import { dataIngestTool } from "../src/finance/operations/data-ingest";
import { dataRecordsTool } from "../src/finance/operations/data-records";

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
      const rows = await queryDuckdbTool.run({ snapshotId: "sep", sql: "select id, amount from orders order by id" }) as {
        rows: Array<Record<string, unknown>>; columns: string[];
        lineage: { method: string; row: { granularity: string; sourceRows?: Array<{ table: string; rowNumber: number }> }; columns: Array<{ result: string; sources: Array<{ table: string; column: string }> }> };
      };
      expect(rows.rows).toEqual([{ id: 1, amount: 100 }, { id: 2, amount: 200 }]);
      expect(rows.columns).toEqual(["id", "amount"]);
      expect(rows.lineage.method).toBe("row_number");
      expect(rows.lineage.row.granularity).toBe("row");
      expect(rows.lineage.row.sourceRows).toEqual([
        { table: "orders", parquetFile: "orders.parquet", rowNumber: 0 },
        { table: "orders", parquetFile: "orders.parquet", rowNumber: 1 },
      ]);
      expect(rows.lineage.columns).toEqual([
        { result: "id", sources: [{ table: "orders", column: "id" }] },
        { result: "amount", sources: [{ table: "orders", column: "amount" }] },
      ]);
      const aggregate = await queryDuckdbTool.run({ snapshotId: "sep", sql: "select sum(amount) as total from orders" }) as {
        lineage: { method: string; row: { granularity: string }; columns: Array<{ result: string; sources: Array<{ table: string; column: string }> }> };
      };
      expect(aggregate.lineage.method).toBe("table_scan");
      expect(aggregate.lineage.row.granularity).toBe("table");
      expect(aggregate.lineage.columns).toEqual([{ result: "total", sources: [{ table: "orders", column: "amount" }] }]);
      const contract = await dataContractTool.run({ snapshotId: "sep", table: "orders", columns: [{ name: "id", type: "BIGINT" }, { name: "name", type: "VARCHAR" }, { name: "amount", type: "BIGINT" }] }) as { rows: number; parquetHash: string };
      expect(contract.rows).toBe(2);
      expect(contract.parquetHash).toHaveLength(64);
      const inspected = await dataInspectTool.run({ snapshotId: "sep" }) as { parquet: Array<{ table: string; file: string }> };
      expect(inspected.parquet).toEqual([{ table: "orders", file: "orders.parquet", bytes: expect.any(Number) }]);
      const snapshots = await dataSnapshotListTool.run({}) as { snapshots: Array<{ snapshotId: string; files: number; parquetTables: number }> };
      expect(snapshots.snapshots).toContainEqual({ snapshotId: "sep", entity: "Reference", period: "2026-09", createdAt: expect.any(String), files: 1, parquetTables: 1 });
      const second = join(dir, "payroll.csv");
      writeFileSync(second, "employee,amount\nA,50\nB,60\n");
      const ingest = await dataIngestTool.run({ snapshotId: "batched", entity: "Reference", period: "2026-09", sources: [{ path: source, table: "orders" }, { path: second, table: "payroll" }] }) as { snapshotId: string; parquet: Array<{ table: string; rows: number }> };
      expect(ingest.snapshotId).toBe("batched");
      expect(ingest.parquet).toMatchObject([{ table: "orders", rows: 2 }, { table: "payroll", rows: 2 }]);
      const records = await dataRecordsTool.run({ snapshotId: "connector", entity: "Reference", period: "2026-09", tables: [{ table: "invoices", records: [{ id: "inv_1", amount: 100 }, { id: "inv_2", amount: 250 }] }] }) as { snapshotId: string; parquet: Array<{ table: string; rows: number }> };
      expect(records.snapshotId).toBe("connector");
      expect(records.parquet).toMatchObject([{ table: "invoices", rows: 2 }]);
      const connectorQuery = await queryDuckdbTool.run({ snapshotId: "connector", sql: "select sum(amount) as total from invoices" }) as { rows: Array<{ total: number }> };
      expect(connectorQuery.rows[0]?.total).toBe(350);
      await expect(dataContractTool.run({ snapshotId: "sep", table: "orders", columns: [{ name: "id" }, { name: "missing" }] })).rejects.toThrow("Schema contract failed");
      await expect(dataContractTool.run({ snapshotId: "sep", table: "orders", columns: [{ name: "id", type: "VARCHAR" }] })).rejects.toThrow("Schema contract failed");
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
