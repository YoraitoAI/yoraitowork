import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { allocateCostsTool } from "../src/finance/operations/allocation";
import { buildStockVouchers, stockVouchersTool } from "../src/finance/operations/stock-vouchers";
import { createFinanceToolRegistry } from "../src/finance/tools";

// One shipment's costs are held in prepaid until goods are released. A release takes a quarter of the shipment by
// value, plus its own broker fee billed separately; its lines are stock items in batches. The names and numbers are
// made up.

const request = {
  title: "Release 1",
  heads: [
    { id: "broker", label: "Broker", from: "pool" },
    { id: "freight", label: "Freight", from: "pool" },
    { id: "handling", label: "Handling", from: "pool" },
  ],
  columns: { line: [{ field: "item", label: "Item" }, { field: "batch", label: "Batch" }] },
  sources: [{ id: "S4", label: "Shipment 4", amounts: { value: 4000, broker: 400, freight: 2000, handling: 800 } }],
  documents: [{
    name: "Release-1",
    shares: [{ source: "S4", of: "value", amount: 1000 }],
    pools: [
      { head: "broker", parts: [{ label: "Release fee", amount: 300 }, { label: "Shipment broker", source: "S4", head: "broker" }] },
      { head: "freight", parts: [{ label: "Shipment freight", source: "S4", head: "freight" }] },
      { head: "handling", parts: [{ label: "Shipment handling", source: "S4", head: "handling" }] },
    ],
    lines: [
      { quantity: 10, unitPrice: 30, fields: { item: "Widget A", batch: "L1" } },
      { quantity: 20, unitPrice: 30, fields: { item: "Widget A", batch: "L2" } },
      { quantity: 5, unitPrice: 20, fields: { item: "Widget B", batch: "L9" } },
    ],
  }],
};

async function allocate(input: Record<string, unknown> = request) {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-stock-"));
  try {
    return await allocateCostsTool.run({ path: join(dir, "allocation.xlsx"), ...input }) as any;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const voucher = { type: "Journal", date: "2026-11-30", narration: "{posting} on stock, {document}", reference: "{document}" };

describe("costing.stock_vouchers", () => {
  test("the allocation lists each pool's parts, fixed amounts and source shares", async () => {
    const allocation = await allocate();
    expect(allocation.documents[0].poolParts.broker).toEqual([
      { label: "Release fee", amount: 300 },
      { label: "Shipment broker", amount: 100, source: "S4", head: "broker" },
    ]);
  });

  test("one journal per posting, split over items and batches as the allocation split it", async () => {
    const allocation = await allocate();
    const out = buildStockVouchers({
      allocation, item: { field: "item" }, batch: { field: "batch" }, godown: { name: "Main store" }, voucher,
      postings: [
        { label: "Broker from prepaid", heads: ["broker"], parts: "sources", debit: "Broker cost on stock", credit: "Prepaid broker" },
        { label: "Broker fee", heads: ["broker"], parts: "fixed", debit: "Broker cost on stock", credit: "Broker" },
        { label: "Freight and handling", heads: ["freight", "handling"], debit: "Freight on stock", credit: "Prepaid freight" },
      ],
    });
    expect(out.issues).toEqual([]);
    expect(out.totals).toEqual({ "Broker from prepaid": 100, "Broker fee": 300, "Freight and handling": 700 });
    const freight = out.vouchers.find((entry) => entry.posting === "Freight and handling")!;
    expect(freight.idempotencyKey).toBe("stock-cost:Release-1:Freight and handling:2026-11-30");
    expect(freight.voucher).toEqual({
      date: "2026-11-30", voucherType: "Journal", narration: "Freight and handling on stock, Release-1", reference: "Release-1",
      lines: [
        { ledger: "Freight on stock", amount: -700, isDeemedPositive: true, items: [
          { item: "Widget A", amount: 630, batches: [{ batch: "L1", amount: 210, godown: "Main store" }, { batch: "L2", amount: 420, godown: "Main store" }] },
          { item: "Widget B", amount: 70, batches: [{ batch: "L9", amount: 70, godown: "Main store" }] },
        ] },
        { ledger: "Prepaid freight", amount: 700, isDeemedPositive: false },
      ],
    });
    // The two broker vouchers together carry the allocation's broker cost on every batch.
    const broker = out.vouchers.filter((entry) => entry.posting.startsWith("Broker"));
    const onL1 = broker.map((entry) => entry.voucher.lines[0]!.items![0]!.batches![0]!.amount);
    expect(onL1).toEqual([30, 90]);
    expect(allocation.documents[0].lines[0].amounts.broker).toBe(120);
  });

  test("the rounding difference goes to the largest batch, so the batches add up to the document's total", async () => {
    const thirds = JSON.parse(JSON.stringify(request));
    thirds.documents[0].pools = [{ head: "freight", parts: [{ label: "Freight", amount: 100 }] }];
    thirds.documents[0].shares = [];
    delete thirds.sources;
    thirds.documents[0].lines = [
      { quantity: 1, unitPrice: 10, fields: { item: "Widget A", batch: "L1" } },
      { quantity: 1, unitPrice: 10, fields: { item: "Widget A", batch: "L2" } },
      { quantity: 1, unitPrice: 10, fields: { item: "Widget A", batch: "L3" } },
    ];
    const out = buildStockVouchers({ allocation: await allocate(thirds), item: { field: "item" }, batch: { field: "batch" }, voucher,
      postings: [{ heads: ["freight"], debit: "Freight on stock", credit: "Freight payable" }] });
    const batches = out.vouchers[0]!.voucher.lines[0]!.items![0]!.batches!;
    expect(out.vouchers[0]!.amount).toBe(100);
    expect(batches.map((batch) => batch.amount).reduce((sum, amount) => sum + amount, 0)).toBeCloseTo(100, 10);
    expect(batches.map((batch) => batch.amount).sort()).toEqual([33.33, 33.33, 33.34]);
  });

  test("a voucher is not built when a line has no item or batch, a head is unknown, or parts are asked of a head that is not a pool", async () => {
    const missing = JSON.parse(JSON.stringify(request));
    missing.documents[0].lines[2].fields = { item: "Widget B" };
    const allocation = await allocate(missing);
    const out = buildStockVouchers({ allocation, item: { field: "item" }, batch: { field: "batch" }, voucher,
      postings: [
        { label: "Freight", heads: ["freight"], debit: "Freight on stock", credit: "Prepaid freight" },
        { label: "Duty", heads: ["duty"], debit: "Duty on stock", credit: "Duty payable" },
      ] });
    expect(out.vouchers).toEqual([]);
    expect(out.issues.map((issue) => issue.message)).toEqual([
      "No voucher: line 3 (Widget B) has no batch, the batch.",
      "duty is not a head of this allocation, so nothing of it was posted.",
    ]);
    // Without a batch field, items are posted by item only.
    const byItem = buildStockVouchers({ allocation, item: { field: "item" }, voucher, postings: [{ heads: ["freight"], debit: "Freight on stock", credit: "Prepaid freight" }] });
    expect(byItem.vouchers[0]!.voucher.lines[0]!.items).toEqual([{ item: "Widget A", amount: 450 }, { item: "Widget B", amount: 50 }]);
    // Parts of a head that is not a pool cannot be chosen.
    const sum = JSON.parse(JSON.stringify(request));
    sum.heads.push({ id: "all", label: "All costs", from: "sum", of: ["freight", "handling"], costed: false });
    const parts = buildStockVouchers({ allocation: await allocate(sum), item: { field: "item" }, voucher, postings: [{ heads: ["all"], parts: "sources", debit: "D", credit: "C" }] });
    expect(parts.issues[0]!.message).toBe("No voucher: all is not a pool on this document, so its parts cannot be chosen.");
  });

  test("postings need their own labels, and only the documents asked for are built", async () => {
    const allocation = await allocate();
    expect(() => buildStockVouchers({ allocation, item: { field: "item" }, voucher, postings: [
      { heads: ["freight"], debit: "A", credit: "B" }, { heads: ["freight"], debit: "C", credit: "D" }] })).toThrow("same label");
    const out = buildStockVouchers({ allocation, item: { field: "item" }, voucher, documents: ["Release-9"], postings: [{ heads: ["freight"], debit: "A", credit: "B" }] });
    expect(out.vouchers).toEqual([]);
    expect(out.issues).toEqual([{ document: "Release-9", message: "Not in the allocation, so no voucher was built for it." }]);
  });

  test("is a read-only operation in the registry, and its vouchers are what connector.tally.write takes", async () => {
    expect(stockVouchersTool.sideEffect).toBe("read");
    const registry = createFinanceToolRegistry();
    const out = await registry.call("costing.stock_vouchers", {
      allocation: await allocate(), item: { field: "item" }, batch: { field: "batch" }, voucher,
      postings: [{ heads: ["handling"], debit: "Freight on stock", credit: "Prepaid freight" }],
    }) as any;
    expect(out.vouchers[0].amount).toBe(200);
  });
});
