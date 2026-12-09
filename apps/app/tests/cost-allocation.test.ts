import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openXlsxWorkbook } from "@openwork/workbook";

import { allocateCostsTool } from "../src/finance/operations/allocation";

// Nothing here is customs- or country-specific: one shared container's freight is split between two purchase orders by
// their weight, spread over lines by weight; insurance is a fixed pool; duty is per product group; a sum head adds
// duty and a surcharge; VAT is shown per group but not costed.

const request = {
  title: "Container 7 allocation",
  basis: { field: "weightKg" },
  heads: [
    { id: "duty", label: "Duty", from: "group", costed: false },
    { id: "surcharge", label: "Surcharge", from: "group", costed: false },
    { id: "taxes", label: "Duty and surcharge", from: "sum", of: ["duty", "surcharge"] },
    { id: "vat", label: "VAT (reclaimed)", from: "group", costed: false, inLines: false },
    { id: "freight", label: "Freight", from: "pool" },
    { id: "insurance", label: "Insurance", from: "pool" },
  ],
  columns: { line: [{ field: "sku", label: "SKU" }, { field: "weightKg", label: "Weight kg" }], group: [{ field: "name", label: "Product" }] },
  sources: [{ id: "C7", label: "Container 7", amounts: { weightKg: 1000, freight: 2000 } }],
  documents: [
    {
      name: "PO-1",
      info: [["Order", "PO-1"]],
      shares: [{ source: "C7", of: "weightKg", amount: 600 }],
      pools: [
        { head: "freight", parts: [{ label: "Container freight", source: "C7", head: "freight" }] },
        { head: "insurance", parts: [{ label: "Policy", amount: 30 }] },
      ],
      groups: [{ key: "chairs", label: "Chairs", quantity: 30, fields: { name: "Chair" }, amounts: { duty: 120, surcharge: 30, vat: 400 } }],
      lines: [
        { group: "chairs", quantity: 10, unitPrice: 20, fields: { sku: "CH-RED", weightKg: 200 } },
        { group: "chairs", quantity: 20, unitPrice: 20, fields: { sku: "CH-BLU", weightKg: 400 } },
      ],
      checks: [{ label: "Duty and surcharge = customs entry", actual: { sum: "taxes" }, expected: 150, tolerance: 0.01 }],
    },
    {
      name: "PO-2",
      shares: [{ source: "C7", of: "weightKg", amount: 500 }],
      pools: [{ head: "freight", parts: [{ label: "Container freight", source: "C7", head: "freight" }] }],
      groups: [{ key: "desks", label: "Desks", amounts: { duty: 50, surcharge: 0, vat: 100 } }],
      lines: [{ group: "desks", quantity: 5, unitPrice: 100, fields: { sku: "DK-1", weightKg: 500 } }],
    },
  ],
};

async function run(input: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-allocate-"));
  try {
    const path = join(dir, "allocation.xlsx");
    const out = await allocateCostsTool.run({ path, ...input }) as any;
    const workbook = await openXlsxWorkbook(new Uint8Array(readFileSync(path)));
    const formulas: string[] = [];
    for (const sheet of workbook.sheets) for (const cell of (await workbook.readSheet(sheet)).cells) if (cell.formula) formulas.push(`${sheet.name}!${cell.reference}=${cell.formula}`);
    return { out, formulas, sheets: workbook.sheets.map((sheet) => sheet.name) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("costing.allocate", () => {
  test("splits a shared source by share, spreads pools and group amounts by a weight basis, sums heads, runs checks", async () => {
    const { out, formulas, sheets } = await run(request);
    expect(sheets).toEqual(["Checks", "PO-1", "PO-2"]);
    const [po1, po2] = out.documents;
    // PO-1 takes 600 of 1,000 kg: 60% of 2,000 freight = 1,200; split 200:400 kg.
    expect(po1.shares).toEqual({ C7: 0.6 });
    expect(po1.pools).toEqual({ freight: 1200, insurance: 30 });
    expect(po1.lines.map((line: any) => [line.fields.sku, line.purchaseValue, line.basis, line.amounts.freight, line.amounts.insurance, line.amounts.taxes, line.totalCost, line.unitCost])).toEqual([
      ["CH-RED", 200, 200, 400, 10, 50, 660, 66],
      ["CH-BLU", 400, 400, 800, 20, 100, 1320, 66],
    ]);
    expect(po1.totals).toEqual({ quantity: 30, purchaseValue: 600, amounts: { duty: 120, surcharge: 30, taxes: 150, vat: 400, freight: 1200, insurance: 30 }, totalCost: 1980 });
    expect(po2.totals.totalCost).toBe(500 + 1000 + 50);
    // The container is over-allocated: 600 + 500 kg of 1,000.
    expect(out.sources).toEqual([{ id: "C7", heads: {
      weightKg: { total: 1000, allocatedBefore: 0, thisWorkbook: 1100, remaining: -100 },
      freight: { total: 2000, allocatedBefore: 0, thisWorkbook: 2200, remaining: -200 },
    } }]);
    expect(out.checks).toEqual([{ document: "PO-1", label: "Duty and surcharge = customs entry", actual: 150, expected: 150, status: "OK" }]);
    expect(out.issues.map((issue: any) => issue.message)).toEqual([
      "Container 7, weightKg: 1,100.00 allocated, more than its total of 1,000.00.",
      "Container 7, Freight: 2,200.00 allocated, more than its total of 2,000.00.",
    ]);
    // Live formulas: the share, the pool part, the spread by the basis column, the sum head and the Checks links.
    expect(formulas.some((formula) => /^PO-1!E(\d+)=C\1\*D\1$/.test(formula))).toBe(true);
    expect(formulas.some((formula) => /^PO-1!D\d+=IF\(C\d+=0,0,E\d+\/C\d+\)$/.test(formula))).toBe(true);
    expect(formulas.filter((formula) => formula.startsWith("Checks!") && formula.includes("'PO-1'!")).length).toBeGreaterThan(0);
  });

  test("amounts show with thousands separators and two decimals, shares as percentages, quantities as entered", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-allocate-"));
    try {
      const path = join(dir, "allocation.xlsx");
      await allocateCostsTool.run({ path, ...request });
      const workbook = await openXlsxWorkbook(new Uint8Array(readFileSync(path)));
      const cellsOf = async (name: string) => (await workbook.readSheet(workbook.sheets.find((sheet) => sheet.name === name)!)).cells;
      const po1 = await cellsOf("PO-1");
      const formatAt = (formula: RegExp) => po1.find((cell) => cell.formula && formula.test(cell.formula))?.numberFormat;
      expect(formatAt(/^IF\(C\d+=0,0,E\d+\/C\d+\)$/)).toBe("0.0000%"); // the share
      expect(formatAt(/^C\d+\*D\d+$/)).toBe("#,##0.00"); // a pool part
      expect(formatAt(/^SUM\(E\d+:E\d+\)$/)).toBe("#,##0.00"); // a pool total
      const header = po1.find((cell) => cell.displayedValue === "Quantity")!;
      const below = (offset: number, column = header.column) => po1.find((cell) => cell.row === header.row + offset && cell.column === column);
      expect(below(1)?.numberFormat).toBeUndefined(); // quantity
      const total = po1.find((cell) => cell.row === header.row && cell.displayedValue === "Total cost")!;
      expect(below(1, total.column)?.numberFormat).toBe("#,##0.00");
      expect(below(1, total.column + 1)?.numberFormat).toBe("#,##0.00"); // cost per unit
      const checks = await cellsOf("Checks");
      const remaining = checks.find((cell) => cell.formula && /^C\d+-D\d+-E\d+$/.test(cell.formula));
      expect(remaining?.numberFormat).toBe("#,##0.00");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("quantity basis, lines outside any group, and a missing figure to check against", async () => {
    const { out } = await run({
      basis: "quantity",
      heads: [{ id: "handling", label: "Handling", from: "pool" }, { id: "duty", label: "Duty", from: "group" }],
      documents: [{
        name: "Shipment",
        pools: [{ head: "handling", parts: [{ label: "Handling", amount: 90 }] }],
        groups: [{ key: "g", amounts: { duty: 10 } }],
        lines: [{ group: "g", quantity: 1 }, { quantity: 2 }, { group: "nope", quantity: 6 }],
        checks: [{ label: "Handling invoice", expected: 90 }],
      }],
    });
    const lines = out.documents[0].lines;
    expect(lines.map((line: any) => [line.amounts.handling, line.amounts.duty])).toEqual([[10, 10], [20, 0], [60, 0]]);
    expect(out.checks[0].status).toBe("MISSING");
    expect(out.issues.map((issue: any) => issue.message)).toEqual(["A line points at group nope, which is not in the document; it carries no group amounts."]);
  });

  test("a document name that cannot be a sheet name is refused with the reason, not renamed behind the Checks formulas", async () => {
    const rename = (name: string) => ({ ...request, documents: [{ ...request.documents[1]!, name }] });
    await expect(run(rename("2026/09-X"))).rejects.toThrow('contains "/"');
    await expect(run(rename("A".repeat(32)))).rejects.toThrow("32 characters and a sheet name holds 31");
    await expect(run(rename("Checks"))).rejects.toThrow("reserves");
    await expect(run(rename("'quoted"))).rejects.toThrow("apostrophe");
    await expect(run(rename(" padded"))).rejects.toThrow("leading, trailing or repeated spaces");
    // A name that is fine as written still works, and the Checks sheet points at exactly that sheet.
    const { sheets, formulas } = await run(rename("PO 2026-09 X"));
    expect(sheets).toContain("PO 2026-09 X");
    expect(formulas.some((formula) => formula.startsWith("Checks!") && formula.includes("'PO 2026-09 X'!"))).toBe(true);
  });

  test("cost that has no basis to be spread over is reported as not allocated, never shown as zero", async () => {
    // Weights of zero: the freight pool and the group duty have nothing to be spread by.
    const zeroBasis = {
      ...request,
      documents: [{
        name: "PO-Z",
        pools: [{ head: "insurance", parts: [{ label: "Policy", amount: 30 }] }],
        groups: [{ key: "chairs", label: "Chairs", amounts: { duty: 120, surcharge: 0, vat: 0 } }],
        lines: [{ group: "chairs", quantity: 10, unitPrice: 20, fields: { sku: "CH-RED", weightKg: 0 } }],
      }],
      sources: [],
    };
    const { out } = await run(zeroBasis);
    const messages = out.issues.map((issue: any) => issue.message);
    expect(messages.some((message: string) => /Insurance: .*30\.00.* none of it is allocated/.test(message))).toBe(true);
    expect(messages.some((message: string) => /Chairs: .*120\.00 of Duty .* none of it is allocated/.test(message))).toBe(true);
  });

  test("a line with no unit price under a value basis, and a negative basis, are reported", async () => {
    const valueBasis = {
      ...request,
      basis: "value",
      sources: [],
      documents: [{
        name: "PO-V",
        pools: [{ head: "insurance", parts: [{ label: "Policy", amount: 30 }] }],
        groups: [],
        lines: [{ quantity: 10, fields: { sku: "A" } }, { quantity: 5, unitPrice: -4, fields: { sku: "B" } }],
      }],
    };
    const { out } = await run(valueBasis);
    const messages = out.issues.map((issue: any) => issue.message);
    expect(messages.some((message: string) => message.includes("has no unit price"))).toBe(true);
    expect(messages.some((message: string) => message.includes("negative basis"))).toBe(true);
  });

  test("lines that add to more than a cent away from the total once rounded are reported, with the gap", async () => {
    const even = (count: number) => ({
      basis: "quantity",
      heads: [{ id: "handling", label: "Handling", from: "pool" }],
      sources: [],
      documents: [{
        name: "Shipment",
        pools: [{ head: "handling", parts: [{ label: "Handling", amount: 100 }] }],
        groups: [],
        lines: Array.from({ length: count }, () => ({ quantity: 1 })),
      }],
    });
    // 100 over 7 lines: 14.2857 each shows as 14.29, and seven of those add to 100.03.
    const seven = (await run(even(7))).out.issues.map((issue: any) => issue.message);
    expect(seven.some((message: string) => /Handling: the lines, each rounded to the cent, add up to 100\.03, which is 0\.03 more than the total of 100\.00/.test(message))).toBe(true);
    // 100 over 3 lines is a cent out at most, which is not reported.
    expect((await run(even(3))).out.issues).toEqual([]);
  });

  test("a request whose bases are all in order raises none of these issues", async () => {
    const { out } = await run(request);
    expect(out.issues.filter((issue: any) => /none of it is allocated|no unit price|negative basis/.test(issue.message))).toEqual([]);
  });

  test("refuses requests that cannot be allocated as written", async () => {
    await expect(run({ ...request, heads: [...request.heads, { id: "duty", label: "x", from: "group" }] })).rejects.toThrow("Head duty is listed twice.");
    await expect(run({ ...request, heads: [{ id: "vat", label: "VAT", from: "group", inLines: false }] })).rejects.toThrow(/cannot be costed/);
    await expect(run({ ...request, heads: [{ id: "t", label: "T", from: "sum", of: ["missing"] }] })).rejects.toThrow(/unknown head missing/);
    await expect(run({ ...request, documents: [{ ...request.documents[1]!, pools: [{ head: "duty", parts: [] }] }] })).rejects.toThrow(/not a pool head/);
  });
});

describe("costing.allocate: cost treatment per document, and cost carried forward", () => {
  const clone = () => JSON.parse(JSON.stringify(request)) as any;

  test("a document can cost a tax the others recover (a sample bill with no input credit)", async () => {
    const plain = await run(clone());
    const input = clone();
    input.documents[1].costed = { vat: true };
    const { out, formulas } = await run(input);
    const [po1, po2] = out.documents;
    // PO-1 is untouched; PO-2 now carries its 100 of VAT in its cost.
    expect(po1.totals.totalCost).toBe(plain.out.documents[0].totals.totalCost);
    expect(po2.totals.totalCost).toBe(plain.out.documents[1].totals.totalCost + 100);
    expect(po2.lines[0].amounts.vat).toBe(100);
    // VAT gets a line column on PO-2 (it is shown per group only elsewhere), and the column is in PO-2's line total.
    const vatColumns = (cells: string[]) => cells.filter((cell) => cell.startsWith("PO-2!") && cell.includes("SUM(")).length;
    expect(vatColumns(formulas)).toBeGreaterThan(vatColumns(plain.formulas));
  });

  test("the sheet says which heads a document costs differently", async () => {
    const input = clone();
    input.documents[1].costed = { vat: true };
    input.documents[0].costed = { freight: false };
    const dir = mkdtempSync(join(tmpdir(), "yoraito-allocate-"));
    try {
      const path = join(dir, "allocation.xlsx");
      const out = await allocateCostsTool.run({ path, ...input }) as any;
      const workbook = await openXlsxWorkbook(new Uint8Array(readFileSync(path)));
      const text = async (name: string) => (await workbook.readSheet(workbook.sheets.find((sheet) => sheet.name === name)!)).cells.map((cell) => cell.displayedValue ?? cell.rawValue ?? "").join(" | ");
      expect(await text("PO-2")).toContain("Costed on this document only: VAT (reclaimed)");
      expect(await text("PO-1")).toContain("Not costed on this document: Freight");
      expect(out.documents[0].totals.totalCost).toBe(1980 - 1200);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a document's costing is checked: known heads only, and never a sum together with its part", async () => {
    const unknown = clone();
    unknown.documents[0].costed = { gst: true };
    await expect(run(unknown)).rejects.toThrow("costed names gst, which is not a head");
    const twice = clone();
    twice.documents[0].costed = { duty: true, taxes: true };
    await expect(run(twice)).rejects.toThrow("would be counted twice");
  });

  test("the Checks sheet carries forward the source cost not yet allocated, and where it is held", async () => {
    const input = clone();
    input.carriedForwardIn = "Prepaid expenses";
    input.sources[0].allocatedBefore = { freight: 100, weightKg: 50 };
    input.documents[1].shares[0].amount = 300;           // PO-1 takes 600 kg, PO-2 300 kg of 1,000
    const { out, formulas } = await run(input);
    // Freight: 2,000, 100 taken by an earlier period; this workbook takes 60% + 30% = 1,800; 100 stays.
    expect(out.carriedForward).toEqual({
      heldIn: "Prepaid expenses",
      heads: { freight: { opening: 1900, thisWorkbook: 1800, closing: 100 } },
      total: { opening: 1900, thisWorkbook: 1800, closing: 100 },
    });
    // The share basis (kg) is not cost, so it is not carried forward.
    expect(out.carriedForward.heads.weightKg).toBeUndefined();
    expect(formulas.some((cell) => cell.startsWith("Checks!") && cell.includes("SUM("))).toBe(true);
  });

  test("without sources nothing is carried forward", async () => {
    const input = clone();
    delete input.sources;
    for (const doc of input.documents) {
      delete doc.shares;
      doc.pools = [{ head: "insurance", parts: [{ label: "Policy", amount: 10 }] }];
    }
    const { out } = await run(input);
    expect(out.carriedForward).toBeUndefined();
  });
});

describe("costing.allocate: total cost as the sum of its parts, and a basis per document", () => {
  const clone = () => JSON.parse(JSON.stringify(request)) as any;

  test("the Checks sheet builds each document's total cost from its parts and ties it to the sheet", async () => {
    const { out, formulas } = await run(clone());
    expect(out.costBuildUp).toEqual([
      { document: "PO-1", purchaseValue: 600, heads: { taxes: 150, freight: 1200, insurance: 30 }, totalCost: 1980, status: "OK" },
      { document: "PO-2", purchaseValue: 500, heads: { taxes: 50, freight: 1000, insurance: 0 }, totalCost: 1550, status: "OK" },
    ]);
    for (const doc of out.costBuildUp) expect(doc.totalCost).toBe(out.documents.find((entry: any) => entry.name === doc.document).totals.totalCost);
    const checks = formulas.filter((cell) => cell.startsWith("Checks!"));
    // Parts point at the document sheets' totals; the total is the row's sum; the status compares it with the sheet.
    expect(checks.some((cell) => cell.includes("'PO-1'!$"))).toBe(true);
    expect(checks.some((cell) => /=SUM\(B\d+:E\d+\)$/.test(cell))).toBe(true);
    expect(checks.some((cell) => cell.includes("IF(ABS(F") && cell.includes("-G"))).toBe(true);
  });

  test("a head costed on one document only is a part of that document's total and empty for the others", async () => {
    const input = clone();
    input.documents[1].costed = { vat: true };
    const { out } = await run(input);
    expect(out.costBuildUp[0].heads.vat).toBeUndefined();
    expect(out.costBuildUp[1]).toEqual({ document: "PO-2", purchaseValue: 500, heads: { taxes: 50, vat: 100, freight: 1000, insurance: 0 }, totalCost: 1650, status: "OK" });
  });

  test("free goods are spread by quantity when the document says so", async () => {
    const sample = {
      name: "SAMPLE-1",
      pools: [{ head: "insurance", parts: [{ label: "Policy", amount: 80 }] }],
      lines: [
        { quantity: 40, unitPrice: 0, fields: { sku: "S-1" } },
        { quantity: 40, unitPrice: 0, fields: { sku: "S-2" } },
      ],
    };
    const byValue = clone();
    byValue.basis = "value";
    byValue.documents.push(sample);
    const before = await run(byValue);
    const free = before.out.documents.find((doc: any) => doc.name === "SAMPLE-1");
    expect(free.totals.totalCost).toBe(0);
    expect(before.out.issues.some((entry: any) => entry.document === "SAMPLE-1" && entry.message.includes("none of it is allocated"))).toBe(true);

    const byQuantity = clone();
    byQuantity.basis = "value";
    byQuantity.documents.push({ ...sample, basis: "quantity" });
    const dir = mkdtempSync(join(tmpdir(), "yoraito-allocate-"));
    try {
      const path = join(dir, "allocation.xlsx");
      const out = await allocateCostsTool.run({ path, ...byQuantity }) as any;
      const doc = out.documents.find((entry: any) => entry.name === "SAMPLE-1");
      expect(doc.lines.map((line: any) => line.amounts.insurance)).toEqual([40, 40]);
      expect(doc.totals.totalCost).toBe(80);
      expect(out.issues.some((entry: any) => entry.document === "SAMPLE-1")).toBe(false);
      // The other documents keep the request's basis.
      expect(out.documents.find((entry: any) => entry.name === "PO-1").lines[0].basis).toBe(200);
      const workbook = await openXlsxWorkbook(new Uint8Array(readFileSync(path)));
      const cells = (await workbook.readSheet(workbook.sheets.find((sheet) => sheet.name === "SAMPLE-1")!)).cells;
      expect(cells.some((cell) => (cell.displayedValue ?? cell.rawValue) === "Spread on this document by quantity")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // A shipment priced only for customs: the entry gives one assessable value and one import tax for the whole shipment,
  // spread over the lines by value; duty is a rate per item (from a product list) on the line's assessable value, and a
  // levy is one rate for every line. The broker's duty invoice is checked against the duty and tax costed, with a
  // late-filing penalty on it named rather than left as an unexplained difference.
  const rated = {
    title: "Shipment 12",
    basis: "value",
    heads: [
      { id: "assessable", label: "Assessable value", from: "pool", costed: false },
      { id: "duty", label: "Duty", from: "rate", of: ["assessable"], rate: { field: "dutyRate" }, costed: false },
      { id: "levy", label: "Levy", from: "rate", of: ["assessable"], rate: 0.05, costed: false },
      { id: "tax", label: "Import tax", from: "pool", costed: false },
      { id: "customs", label: "Customs charges", from: "sum", of: ["duty", "levy", "tax"] },
      { id: "freight", label: "Freight", from: "pool" },
    ],
    columns: { line: [{ field: "sku", label: "SKU" }], perUnit: ["customs", "freight"] },
    documents: [{
      name: "SHIP-12",
      pools: [
        { head: "assessable", parts: [{ label: "Entry", amount: 10_000 }] },
        { head: "tax", parts: [{ label: "Entry", amount: 1_000 }] },
        { head: "freight", parts: [{ label: "Air waybill", amount: 300 }] },
      ],
      lines: [
        { quantity: 10, unitPrice: 0.01, fields: { sku: "A-1", dutyRate: 0.1 } },
        { quantity: 30, unitPrice: 0.01, fields: { sku: "B-1", dutyRate: 0.075 } },
      ],
      checks: [
        { label: "Broker duty invoice", actual: { sum: ["customs"] }, expected: 2_412.5, tolerance: 1, explained: [{ label: "Penalty", amount: 50 }] },
        { label: "Invoices posted = charges costed", actual: { sum: ["customs", "freight"] }, expected: 2_662.5, tolerance: 0.01 },
      ],
    }],
  };

  test("rate heads: a rate per line or one rate, times another head on the line, in live formulas", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-allocate-"));
    try {
      const path = join(dir, "allocation.xlsx");
      const out = await allocateCostsTool.run({ path, ...rated }) as any;
      const doc = out.documents[0];
      // Assessable 10,000 by value 0.1 : 0.3 -> 2,500 and 7,500; duty 10% and 7.5%; levy 5%; tax 250 and 750.
      expect(doc.lines.map((line: any) => [line.fields.sku, line.amounts.assessable, line.amounts.duty, line.amounts.levy, line.amounts.tax, line.amounts.customs, line.amounts.freight, line.totalCost]))
        .toEqual([["A-1", 2500, 250, 125, 250, 625, 75, 700.1], ["B-1", 7500, 562.5, 375, 750, 1687.5, 225, 1912.8]]);
      expect(doc.totals.amounts.customs).toBe(2312.5);
      // The invoice is 100 more than the duty costed: 50 is the named penalty, so 50 is still unexplained.
      expect(out.checks).toEqual([
        { document: "SHIP-12", label: "Broker duty invoice", actual: 2312.5, expected: 2412.5, explained: 50, status: "CHECK" },
        { document: "SHIP-12", label: "Invoices posted = charges costed", actual: 2612.5, expected: 2662.5, status: "CHECK" },
      ]);
      expect(out.issues.map((issue: any) => issue.message)).toContain("Broker duty invoice: 2,312.50 plus 50.00 explained (Penalty 50.00) against 2,412.50.");

      const workbook = await openXlsxWorkbook(new Uint8Array(readFileSync(path)));
      const cells = (await workbook.readSheet(workbook.sheets.find((sheet) => sheet.name === "SHIP-12")!)).cells;
      const header = cells.find((cell) => cell.displayedValue === "Duty rate")!;
      const colOf = (label: string) => cells.find((cell) => cell.row === header.row && cell.displayedValue === label)!.column;
      const at = (label: string, offset = 1) => cells.find((cell) => cell.row === header.row + offset && cell.column === colOf(label));
      const letter = (column: number) => String.fromCharCode(64 + column);
      const r = header.row + 1;
      expect(at("Duty rate")).toMatchObject({ rawValue: "0.1", numberFormat: "0.00%" });
      expect(at("Duty")?.formula).toBe(`${letter(colOf("Duty rate"))}${r}*${letter(colOf("Assessable value"))}${r}`);
      expect(at("Levy")?.formula).toBe(`0.05*${letter(colOf("Assessable value"))}${r}`);
      expect(at("Customs charges per unit")).toMatchObject({ formula: `IF(${letter(colOf("Quantity"))}${r}=0,0,${letter(colOf("Customs charges"))}${r}/${letter(colOf("Quantity"))}${r})`, rawValue: "62.5" });
      expect(at("Freight per unit")?.rawValue).toBe("7.5");

      const checks = (await workbook.readSheet(workbook.sheets.find((sheet) => sheet.name === "Checks")!)).cells;
      const invoice = checks.find((cell) => cell.displayedValue === "Broker duty invoice")!.row;
      const cell = (column: string, row: number) => checks.find((entry) => entry.reference === `${column}${row}`);
      expect(cell("E", invoice)?.formula).toBe(`IF(ABS(C${invoice}+F${invoice}-D${invoice})<=1,"OK","CHECK")`);
      expect(cell("F", invoice)?.rawValue).toBe("50");
      expect(cell("G", invoice)?.displayedValue).toBe("Penalty 50.00");
      const posted = checks.find((entry) => entry.displayedValue === "Invoices posted = charges costed")!.row;
      expect(cell("C", posted)?.formula).toMatch(/^'SHIP-12'!\$[A-Z]+\$\d+\+'SHIP-12'!\$[A-Z]+\$\d+$/);
      expect(cell("E", posted)?.formula).toBe(`IF(ABS(C${posted}-D${posted})<=0.01,"OK","CHECK")`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a named difference that accounts for the gap passes the check", async () => {
    const request = JSON.parse(JSON.stringify(rated));
    request.documents[0].checks = [{ label: "Broker duty invoice", actual: { sum: "customs" }, expected: 2_412.5, tolerance: 1, explained: [{ label: "Penalty", amount: 100 }] }];
    const { out } = await run(request);
    expect(out.checks).toEqual([{ document: "SHIP-12", label: "Broker duty invoice", actual: 2312.5, expected: 2412.5, explained: 100, status: "OK" }]);
  });

  test("a line without its rate carries none of that head, and says so", async () => {
    const request = JSON.parse(JSON.stringify(rated));
    delete request.documents[0].lines[1].fields.dutyRate;
    const { out } = await run(request);
    expect(out.documents[0].lines[1].amounts.duty).toBe(0);
    expect(out.issues.map((issue: any) => issue.message)).toContain("Duty: 1 line has no number in dutyRate, the rate, so it carries none of it.");
  });

  test("refuses a rate head without its head or rate, a rate on another kind of head, and heads that depend on each other", async () => {
    const heads = (extra: object[]) => ({ ...rated, heads: [...rated.heads, ...extra] });
    await expect(run(heads([{ id: "x", label: "X", from: "rate", rate: 0.1, costed: false }]))).rejects.toThrow(/Rate head x needs "of"/);
    await expect(run(heads([{ id: "x", label: "X", from: "rate", of: ["assessable"], costed: false }]))).rejects.toThrow(/Rate head x needs "rate"/);
    await expect(run(heads([{ id: "x", label: "X", from: "rate", of: ["nope"], rate: 1, costed: false }]))).rejects.toThrow(/applies to unknown head nope/);
    await expect(run(heads([{ id: "x", label: "X", from: "pool", rate: 0.1 }]))).rejects.toThrow(/has a rate but is not a rate head/);
    await expect(run(heads([
      { id: "a", label: "A", from: "rate", of: ["b"], rate: 1, costed: false },
      { id: "b", label: "B", from: "sum", of: ["a"], costed: false },
    ]))).rejects.toThrow(/depend on each other in a circle/);
    await expect(run({ ...rated, columns: { perUnit: ["nope"] } })).rejects.toThrow(/columns.perUnit names nope/);
  });

  test("total cost by document does not flag a sum that only lands on the other side of a half cent", async () => {
    // Added line by line and head by head, these totals are 96.94499... and 96.94500...; rounded separately they were a cent apart.
    const { out } = await run({
      heads: [{ id: "a", label: "A", from: "pool" }, { id: "b", label: "B", from: "pool" }],
      documents: [{
        name: "D",
        pools: [{ head: "a", parts: [{ label: "a", amount: 74.345 }] }, { head: "b", parts: [{ label: "b", amount: 22.6 }] }],
        lines: [{ quantity: 1, unitPrice: 0.1 }, { quantity: 2, unitPrice: 0.1 }, { quantity: 4, unitPrice: 0.1 }],
      }],
    });
    expect(out.costBuildUp[0].status).toBe("OK");
    expect(out.issues.some((issue: any) => issue.message.includes("is not the sum of its parts"))).toBe(false);
  });
});

