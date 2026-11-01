import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { artifactWriteTool, checkEqualsTool, tableDedupeTool, tableGroupTool, tableJoinTool, tableMapTool, tableReadTool, workbookWriteTool } from "../src/finance/operations";

describe("generic finance operations", () => {
  test("reads a CSV with a title/blank/header preamble", async () => {
    const csv = [
      "Acme Research",
      "February 2026",
      "",
      "Order ID,Paid At,Payment Method,Subtotal,Delivery Status",
      "1,2026-02-01,quantum,100,delivered",
      "2,2026-02-02,bitcoin,200,undelivered",
      "2,2026-02-02,bitcoin,200,undelivered",
    ].join("\n");
    const table = await tableReadTool.run({ content: csv, headerRow: 3 }) as { headers: string[]; rows: Array<Record<string, unknown>> };
    expect(table.headers).toContain("Order ID");
    expect(table.rows).toHaveLength(3);

    const mapped = await tableMapTool.run({
      table,
      mapping: {
        "Order ID": "order_id",
        "Paid At": "paid_at",
        "Payment Method": "method",
        Subtotal: "subtotal",
        "Delivery Status": "status",
      },
    }) as typeof table;
    const deduped = await tableDedupeTool.run({ table: mapped, key: "order_id" }) as { table: typeof table; removed: number };
    expect(deduped.removed).toBe(1);

    const grouped = await tableGroupTool.run({
      table: deduped.table,
      by: ["method"],
      aggregates: [{ column: "subtotal", op: "sum", as: "revenue" }],
    }) as typeof table;
    expect(grouped.rows).toEqual([
      { method: "quantum", revenue: 100 },
      { method: "bitcoin", revenue: 200 },
    ]);
  });

  test("joins and writes a workbook artifact", async () => {
    const left = {
      headers: ["order_id", "amount"],
      rows: [{ order_id: "1", amount: 100 }, { order_id: "2", amount: 200 }],
    };
    const right = {
      headers: ["order_id", "status"],
      rows: [{ order_id: "1", status: "delivered" }],
    };
    const joined = await tableJoinTool.run({ left, right, leftKey: "order_id", rightKey: "order_id" }) as typeof left;
    expect(joined.rows[0]).toMatchObject({ order_id: "1", amount: 100, right_status: "delivered" });
    expect(joined.rows[1]).toMatchObject({ order_id: "2", amount: 200 });

    const dir = mkdtempSync(join(tmpdir(), "yoraito-workbook-"));
    try {
      const path = join(dir, "revenue.xlsx");
      const written = await workbookWriteTool.run({
        path,
        sheets: [{ name: "Revenue", header: true, rows: [["method", "revenue"], ["quantum", 100]] }],
      }) as { sha256: string; bytes: number; path: string };
      expect(written.sha256).toHaveLength(64);
      expect(readFileSync(path).byteLength).toBe(written.bytes);
      const artifact = await artifactWriteTool.run({ path: join(dir, "receipt.json"), content: "{}" }) as { sha256: string };
      expect(artifact.sha256).toHaveLength(64);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("checks fail closed", async () => {
    await expect(checkEqualsTool.run({ label: "balanced", actual: 100, expected: 101 })).rejects.toThrow(
      "expected 101",
    );
  });
});

import { documentExtractTool } from "../src/finance/operations";

describe("document extraction", () => {
  test("extracts a text artifact with a content hash", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-document-"));
    try {
      const path = join(dir, "note.txt");
      writeFileSync(path, "Acme Research\nFebruary close");
      const result = await documentExtractTool.run({ path }) as { text: string; sha256: string; format: string };
      expect(result.text).toContain("February close");
      expect(result.sha256).toHaveLength(64);
      expect(result.format).toBe("text");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


import { documentExtractTool as pdfTool } from "../src/finance/operations";
import { resolve } from "node:path";

describe("embedded PDF extraction", () => {
  test("reads a PDF through PDFium without an external binary", async () => {
    const path = resolve(import.meta.dir, "../test-fixtures/documents/simple.pdf");
    const result = await pdfTool.run({ path }) as { text: string; engine: string; format: string };
    expect(result.engine).toBe("pdfium");
    expect(result.format).toBe("pdf");
    expect(result.text).toContain("Yoraito PDF fixture");
  });
});

import { decisionApplyTool } from "../src/finance/operations";

describe("decision tables", () => {
  test("applies ordered stored decisions before judgment", async () => {
    const result = await decisionApplyTool.run({
      table: { headers: ["vendor", "amount"], rows: [{ vendor: "Acme", amount: 10 }, { vendor: "New Co", amount: 20 }] },
      decisions: [{ match: { vendor: "acme" }, result: { category: "Known vendor" }, label: "stored" }],
    }) as { table: { rows: Array<Record<string, unknown>> }; matched: number; unmatched: number };
    expect(result.matched).toBe(1);
    expect(result.unmatched).toBe(1);
    expect(result.table.rows[0]).toMatchObject({ category: "Known vendor", _decision: "stored" });
    expect(result.table.rows[1]).toMatchObject({ _decision: null });
  });
});

import { tableReadTool as contractedRead } from "../src/finance/operations";

describe("input contracts", () => {
  test("accepts matching columns and rejects wrong types or missing columns", async () => {
    const contract = { columns: { order_id: "string" as const, amount: "number" as const, paid_at: "date" as const } };
    const table = await contractedRead.run({ content: "order_id,amount,paid_at\nA,100,2026-02-01", contract }) as { rows: unknown[] };
    expect(table.rows).toHaveLength(1);
    await expect(contractedRead.run({ content: "order_id,amount\nA,100", contract })).rejects.toThrow("missing column: paid_at");
    await expect(contractedRead.run({ content: "order_id,amount,paid_at\nA,not-a-number,2026-02-01", contract })).rejects.toThrow("expected amount:number");
  });
});

import { decisionGetTool, decisionListTool, decisionRecordTool, decisionSaveTool } from "../src/finance/operations";

describe("persistent decision tables", () => {
  test("saves, records, versions, and lists decisions", async () => {
    await decisionSaveTool.run({ table: { schemaVersion: 1, id: "vendors", name: "Vendors", version: 1, createdAt: "2026-10-31T00:00:00.000Z", decisions: [] } });
    const recorded = await decisionRecordTool.run({ id: "vendors", actor: "reviewer", decision: { match: { vendor: "Acme" }, result: { category: "Known" }, label: "stored" } }) as { version: number; decisions: unknown[] };
    expect(recorded.version).toBe(2);
    expect(recorded.decisions).toHaveLength(1);
    const got = await decisionGetTool.run({ id: "vendors" }) as { version: number };
    expect(got.version).toBe(2);
    const listed = await decisionListTool.run({}) as Array<{ id: string }>;
    expect(listed.some((table) => table.id === "vendors")).toBe(true);
  });
});

import { decisionApplyTool as applyStoredDecision } from "../src/finance/operations";

describe("decision table binding", () => {
  test("applies a stored table by id without an explicit decisions array", async () => {
    await decisionSaveTool.run({ table: { schemaVersion: 1, id: "stored-vendors", name: "Stored", version: 1, createdAt: "2026-10-31T00:00:00.000Z", decisions: [{ match: { vendor: "Acme" }, result: { category: "Known" }, label: "stored" }] } });
    const result = await applyStoredDecision.run({ table: { headers: ["vendor"], rows: [{ vendor: "Acme" }, { vendor: "Unknown" }] }, tableId: "stored-vendors" }) as { matched: number; unmatched: number };
    expect(result.matched).toBe(1);
    expect(result.unmatched).toBe(1);
  });
});
