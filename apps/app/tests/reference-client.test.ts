import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { runFlow, type FlowDefinition } from "../src/finance/flows";
import { createFinanceToolRegistry } from "../src/finance/tools";
import { dataSnapshotTool } from "../src/finance/operations/data-snapshot";
import { dataParquetTool } from "../src/finance/operations/data-parquet";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const root = join(import.meta.dir, "..", "test-support", "reference-client");

describe("reference client", () => {
  test("runs the same flow for two months with different inputs", async () => {
    const registry = createFinanceToolRegistry();
    const flow: FlowDefinition = {
      schemaVersion: 1, id: "reference-revenue", name: "Reference revenue", version: 1, createdAt: "2026-11-02T00:00:00.000Z",
      inputSlots: [{ name: "ordersPath", label: "Orders CSV", required: true }],
      steps: [
        { id: "read", op: "table.read", input: { path: "{{inputs.ordersPath}}", headerRow: 0 } },
        { id: "mapped", op: "table.map", needs: ["read"], input: { table: "{{steps.read}}", mapping: { "Order ID": "order_id", Subtotal: "subtotal", "Delivery Status": "status" } } },
        { id: "deduped", op: "table.dedupe", needs: ["mapped"], input: { table: "{{steps.mapped}}", key: "order_id" } },
        { id: "total", op: "table.group", needs: ["deduped"], input: { table: "{{steps.deduped.table}}", by: [], aggregates: [{ column: "subtotal", op: "sum", as: "revenue" }] } },
      ],
    };
    const september = await runFlow(flow, { ordersPath: join(root, "orders-2026-09.csv") }, { tools: registry, randomId: () => "sep" });
    const october = await runFlow(flow, { ordersPath: join(root, "orders-2026-10.csv") }, { tools: registry, randomId: () => "oct" });
    expect(september.status).toBe("ok");
    expect(october.status).toBe("ok");
    expect(september.manifest?.outputs.total).toMatchObject({ rows: [{ revenue: 300 }] });
    expect(october.manifest?.outputs.total).toMatchObject({ rows: [{ revenue: 450 }] });
    expect(september.manifest?.flowHash).toBe(october.manifest?.flowHash);
  });

  test("runs the same flow against September and October Parquet snapshots", async () => {
    const saved = process.env.YORAITO_DATA_DIR;
    const dir = mkdtempSync(join(tmpdir(), "yoraito-reference-lake-"));
    process.env.YORAITO_DATA_DIR = join(dir, "data");
    try {
      const snapshot = async (id: string, file: string) => {
        await dataSnapshotTool.run({ snapshotId: id, entity: "Reference", period: id, sourceFiles: [{ path: join(root, file) }] });
        await dataParquetTool.run({ snapshotId: id, file: `01-${file}`, table: "orders" });
      };
      await snapshot("sep", "orders-2026-09.csv");
      await snapshot("oct", "orders-2026-10.csv");
      const registry = createFinanceToolRegistry();
      const flow: FlowDefinition = {
        schemaVersion: 1, id: "reference-duckdb", name: "Reference DuckDB", version: 1, createdAt: "2026-11-02T00:00:00.000Z",
        inputSlots: [{ name: "snapshotId", label: "Snapshot", required: true }],
        steps: [{ id: "query", op: "query.duckdb", input: { snapshotId: "{{inputs.snapshotId}}", sql: "select sum(\"Subtotal\") as revenue from (select distinct \"Order ID\", \"Subtotal\" from orders)" } }],
      };
      const september = await runFlow(flow, { snapshotId: "sep" }, { tools: registry, randomId: () => "lake-sep" });
      const october = await runFlow(flow, { snapshotId: "oct" }, { tools: registry, randomId: () => "lake-oct" });
      const sepResult = (september.manifest?.steps[0]?.output as { rows?: unknown }) ?? {};
      const octResult = (october.manifest?.steps[0]?.output as { rows?: unknown }) ?? {};
      expect(september.status, september.error).toBe("ok");
      expect(sepResult).toMatchObject({ rows: [{ revenue: 300 }] });
      expect(octResult).toMatchObject({ rows: [{ revenue: 450 }] });
      expect(september.manifest?.flowHash).toBe(october.manifest?.flowHash);
      expect(september.manifest?.dataEvidence?.[0]).toMatchObject({
        snapshotId: "sep",
        rowLineage: { method: "table_scan", granularity: "table", sourceRowCount: 0, sourceTables: [{ table: "orders", rows: 3 }] },
        columnLineage: [{ result: "revenue", sources: [{ table: "orders", column: "Subtotal" }] }],
      });
    } finally {
      if (saved === undefined) delete process.env.YORAITO_DATA_DIR; else process.env.YORAITO_DATA_DIR = saved;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("stops a flow when the snapshot schema drifts", async () => {
    const saved = process.env.YORAITO_DATA_DIR;
    const dir = mkdtempSync(join(tmpdir(), "yoraito-reference-drift-"));
    process.env.YORAITO_DATA_DIR = join(dir, "data");
    try {
      const source = join(dir, "orders-2026-11.csv");
      writeFileSync(source, "id,amount,new_column\n1,100,x\n2,200,y\n");
      await dataSnapshotTool.run({ snapshotId: "nov", entity: "Reference", period: "2026-11", sourceFiles: [{ path: source }] });
      await dataParquetTool.run({ snapshotId: "nov", file: "01-orders-2026-11.csv", table: "orders" });
      const registry = createFinanceToolRegistry();
      const flow: FlowDefinition = {
        schemaVersion: 1, id: "reference-contract", name: "Reference contract", version: 1, createdAt: "2026-11-02T00:00:00.000Z",
        inputSlots: [{ name: "snapshotId", label: "Snapshot", required: true }],
        steps: [
          { id: "contract", op: "data.contract", input: { snapshotId: "{{inputs.snapshotId}}", table: "orders", columns: [{ name: "id", type: "BIGINT" }, { name: "amount", type: "BIGINT" }] } },
          { id: "query", op: "query.duckdb", needs: ["contract"], input: { snapshotId: "{{inputs.snapshotId}}", sql: "select sum(amount) as revenue from orders" } },
        ],
      };
      const result = await runFlow(flow, { snapshotId: "nov" }, { tools: registry, randomId: () => "drift" });
      expect(result.status).toBe("failed");
      expect(result.error).toContain("Schema contract failed");
      expect(result.error).toContain("new_column");
    } finally {
      if (saved === undefined) delete process.env.YORAITO_DATA_DIR; else process.env.YORAITO_DATA_DIR = saved;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
