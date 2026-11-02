import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { runFlow, type FlowDefinition } from "../src/finance/flows";
import { createFinanceToolRegistry } from "../src/finance/tools";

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
});
