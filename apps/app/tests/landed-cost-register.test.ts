import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openXlsxWorkbook } from "@openwork/workbook";

import { landedCostRegisterTool, type BillOfEntry } from "../src/finance/operations";

// Made-up bills: one into-bond bill (assessable value 1,00,000) cleared by two ex-bond bills.

type Item = BillOfEntry["items"][number];
function item(invoiceSerial: number, itemSerial: number, code: string, quantity: number, unitPrice: number, assessableValue: number): Item {
  const bcd = assessableValue * 0.075;
  const healthCess = assessableValue * 0.05;
  const igst = (assessableValue + bcd + healthCess) * 0.05;
  return {
    invoiceSerial, itemSerial, cth: "90192090", description: `${code} Test item`, unitPrice, quantity, unit: "NOS", assessableValue,
    totalDuty: bcd + healthCess + igst, duties: [], bcd, sws: 0, igst, healthCess,
  };
}

function exBond(beNo: string, items: Item[], invoices: Array<[number, string]>): BillOfEntry {
  const sum = (pick: (value: Item) => number) => items.reduce((total, value) => total + pick(value), 0);
  const totals = { assessableValue: sum((value) => value.assessableValue ?? 0), totalDuty: sum((value) => value.totalDuty ?? 0), bcd: sum((value) => value.bcd), sws: 0, igst: sum((value) => value.igst), healthCess: sum((value) => value.healthCess) };
  return {
    beNo, beDate: "05/09/2026", beType: "X", kind: "ex-bond", counts: { invoices: invoices.length, items: items.length },
    summary: { totalAssessableValue: totals.assessableValue, totalDuty: totals.totalDuty, bcd: totals.bcd },
    airwayBill: { hawbNo: "H000001" }, warehouse: { wbeNo: "6000001", wbeDate: "01/08/2026" },
    challans: [{ serial: 1, challanNo: "9000000001", amount: totals.totalDuty }], exchangeRates: [], invoiceList: [],
    invoices: invoices.map(([serial, invoiceNo]) => ({ serial, invoiceNo, items: [] })),
    items, totals,
  };
}

const IN_BOND = { beNo: "6000001", assessableValue: 100_000, cha: 2_000, freight: 5_000, misc: 1_000 };
// Ex-bond A: one item (AV 10,000), two batches. Ex-bond B: two items on two invoices (AV 20,000 and 10,000).
const A = exBond("7000001", [item(1, 3, "SYN-100", 100, 95, 10_000)], [[1, "INV-1"]]);
const B = exBond("7000002", [item(1, 4, "SYN-200", 50, 180, 20_000), item(2, 1, "SYN-200", 50, 90, 10_000)], [[1, "INV-1"], [2, "INV-2"]]);

async function run(input: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-landed-"));
  try {
    const path = join(dir, "register.xlsx");
    const out = await landedCostRegisterTool.run({ path, ...input }) as any;
    const workbook = await openXlsxWorkbook(new Uint8Array(readFileSync(path)));
    const cells = new Map<string, { formula?: string; rawValue?: string; displayedValue?: string }>();
    for (const sheet of workbook.sheets) for (const cell of (await workbook.readSheet(sheet)).cells) cells.set(`${sheet.name}!${cell.reference}`, cell);
    return { out, cells, sheetNames: workbook.sheets.map((sheet) => sheet.name) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Cells = Map<string, { formula?: string; rawValue?: string; displayedValue?: string }>;
/** The row whose first cells read `labels` (column A, then B ...). */
function rowOf(cells: Cells, sheet: string, ...labels: string[]): number {
  for (let row = 1; row < 500; row += 1) {
    if (labels.every((label, index) => cells.get(`${sheet}!${String.fromCharCode(65 + index)}${row}`)?.displayedValue === label)) return row;
  }
  throw new Error(`No row ${labels.join(" / ")} on ${sheet}`);
}
/** The column letter of a header on `row` (A to Z). */
function columnOf(cells: Cells, sheet: string, row: number, label: string): string {
  for (let index = 0; index < 26; index += 1) {
    const letter = String.fromCharCode(65 + index);
    if (cells.get(`${sheet}!${letter}${row}`)?.displayedValue === label) return letter;
  }
  throw new Error(`No column ${label} on ${sheet} row ${row}`);
}

describe("costing.ex_bond_register", () => {
  test("shares in-bond costs by assessable value, spreads them over batches by purchase cost, and takes duty per item from the bill", async () => {
    const { out, cells, sheetNames } = await run({
      inBonds: [IN_BOND],
      exBonds: [
        { billOfEntry: A, chaFee: 3750, dutyInvoiceAmount: A.summary.totalDuty, lines: [
          { invoiceSerial: 1, itemSerial: 3, batch: "B1", quantity: 40, po: "PO-1" },
          { invoiceSerial: 1, itemSerial: 3, batch: "B2", quantity: 60, po: "PO-1" },
        ] },
        { billOfEntry: B, chaFee: 3750, dutyInvoiceAmount: B.summary.totalDuty, lines: [
          // By item code: the code is on both invoices, so the invoice number picks the item.
          { itemCode: "SYN-200", invoiceNo: "INV-1", batch: "B3", quantity: 50 },
          { itemCode: "syn-200", invoiceNo: "INV-2", batch: "B3", quantity: 50, po: "PO-2" },
        ] },
      ],
    });
    expect(out.issues).toEqual([]);
    expect(sheetNames).toEqual(["Checks", "7000001", "7000002"]);

    // Ex-bond A: share 10%; broker 200 + 3,750 fee, freight 500, misc 100, spread 40:60; duty 750 + 500 split 40:60.
    const [a, b] = out.exBonds;
    expect(a.share).toBeCloseTo(0.1, 12);
    expect(a.lines[0]).toMatchObject({ batch: "B1", purchaseCost: 3800, assessableValue: 4000, duty: 500, cha: 1580, freight: 200, misc: 40, totalCost: 6120, unitCost: 153 });
    expect(a.lines[1]).toMatchObject({ batch: "B2", purchaseCost: 5700, assessableValue: 6000, duty: 750, cha: 2370, freight: 300, misc: 60, totalCost: 9180, unitCost: 153 });
    expect(a.totals).toEqual({ purchaseCost: 9500, assessableValue: 10000, duty: 1250, cha: 3950, freight: 500, misc: 100, totalCost: 15300 });

    // Ex-bond B: share 30%; each item keeps its own assessable value and duty; ex-bond costs spread 9,000:4,500.
    expect(b.lines.map((line: any) => [line.invoiceSerial, line.itemSerial, line.assessableValue, line.duty])).toEqual([[1, 4, 20000, 2500], [2, 1, 10000, 1250]]);
    expect(b.totals.cha).toBeCloseTo(600 + 3750, 9);
    expect(b.lines[0].freight).toBeCloseTo(1500 * 2 / 3, 2);

    // In-bond: 40% of each cost used by this workbook, 60% left.
    expect(out.inBonds).toEqual([{
      beNo: "6000001",
      total: { assessableValue: 100000, cha: 2000, freight: 5000, misc: 1000 },
      allocatedBefore: { assessableValue: 0, cha: 0, freight: 0, misc: 0 },
      thisWorkbook: { assessableValue: 40000, cha: 800, freight: 2000, misc: 400 },
      remaining: { assessableValue: 60000, cha: 1200, freight: 3000, misc: 600 },
    }]);

    // The sheet is live formulas with the numbers cached; cells are found by their labels.
    const share = rowOf(cells, "7000001", "Share of In-bond 6000001 (assessableValue)");
    expect(cells.get(`7000001!D${share}`)).toMatchObject({ formula: `IF(C${share}=0,0,E${share}/C${share})`, rawValue: "0.1" });
    const broker = rowOf(cells, "7000001", "Broker (in-bond)");
    expect(cells.get(`7000001!D${broker}`)?.formula).toBe(`$D$${share}`);
    expect(cells.get(`7000001!E${broker}`)).toMatchObject({ formula: `C${broker}*D${broker}`, rawValue: "200" });
    const head = rowOf(cells, "7000001", "Lines") + 1;
    const col = (label: string) => columnOf(cells, "7000001", head, label);
    const line = head + 1;
    expect(cells.get(`7000001!${col("Purchase value")}${line}`)).toMatchObject({ formula: `${col("Quantity")}${line}*${col("Unit price")}${line}`, rawValue: "3800" });
    expect(cells.get(`7000001!${col("Customs duty")}${line}`)).toMatchObject({ formula: `${col("BCD")}${line}+${col("Health cess")}${line}+${col("SWS")}${line}`, rawValue: "500" });
    expect(cells.get(`7000001!${col("Broker")}${line}`)?.formula).toMatch(/^IF\(\$[A-Z]+\$\d+=0,0,\$E\$\d+\*[A-Z]+\d+\/\$[A-Z]+\$\d+\)$/);
    expect(cells.get(`7000001!${col("Total cost")}${line}`)?.rawValue).toBe("6120");
    const dutyCheck = rowOf(cells, "Checks", "7000001", "Customs duty costed = BCD + health cess + SWS on the bill");
    expect(cells.get(`Checks!C${dutyCheck}`)?.formula).toMatch(/^'7000001'!\$[A-Z]+\$\d+$/);
    expect(cells.get(`Checks!C${dutyCheck}`)?.rawValue).toBe("1250");
    expect(cells.get(`Checks!E${dutyCheck}`)).toMatchObject({ formula: `IF(ABS(C${dutyCheck}-D${dutyCheck})<=1,"OK","CHECK")`, rawValue: "OK" });
    expect(cells.get(`Checks!E${rowOf(cells, "Checks", "7000001", "Broker duty invoice = the bill's total duty")}`)?.rawValue).toBe("OK");
  });

  test("reports every gap instead of guessing", async () => {
    const { out } = await run({
      inBonds: [{ ...IN_BOND, allocatedBefore: { assessableValue: 95_000, cha: 1_950 } }],
      exBonds: [
        { billOfEntry: A, chaFee: 0, dutyInvoiceAmount: 1, lines: [
          { invoiceSerial: 1, itemSerial: 3, batch: "B1", quantity: 40 },
          { itemCode: "SYN-999", batch: "B9", quantity: 5, unitPrice: 10 },
        ] },
        { billOfEntry: { ...B, beNo: "7000002", warehouse: { wbeNo: "6000999" } }, chaFee: 3750, lines: [
          { itemCode: "SYN-200", batch: "B3", quantity: 100 },
        ] },
      ],
    });
    const messages = out.issues.map((issue: any) => `${issue.exBond ?? issue.inBond}: ${issue.message}`);
    expect(messages).toEqual([
      "7000001: No ex-bond broker fee was given; the broker's ex-bond invoice may be missing.",
      "7000001: Batch B9: no item on the bill starts with SYN-999; it carries no assessable value or duty.",
      "7000002: In-bond 6000999 is not in the in-bond cost table, so no in-bond costs were allocated.",
      "7000002: No broker duty invoice amount was given to check against the bill's total duty.",
      "7000002: Batch B3: item SYN-200 is on 2 invoices of the bill; give invoiceNo or the serial numbers. It carries no assessable value or duty.",
      "7000002: Batch B3 has no unit price and the bill gives none.",
      "7000001: Invoice 1 item 3: the lines add up to 40, the document to 100.",
      "7000002: Invoice 1 item 4 has no lines; its amounts are not allocated.",
      "7000002: Invoice 2 item 1 has no lines; its amounts are not allocated.",
      "7000002: Broker: 3,750.00 is to be spread over the lines, but their basis adds up to 0.00, so none of it is allocated.",
      `7000001: Broker duty invoice = the bill's total duty: 1.00 against ${A.summary.totalDuty!.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`,
      "7000002: Customs duty costed = BCD + health cess + SWS on the bill: 0.00 against 3,750.00.",
      "6000001: In-bond 6000001, Assessable value: 1,05,000.00 allocated, more than its total of 1,00,000.00.",
      "6000001: In-bond 6000001, Broker: 2,150.00 allocated, more than its total of 2,000.00.",
    ]);
    // A batch that matches nothing still carries its share of the ex-bond's freight and charges.
    expect(out.exBonds[0].lines[1]).toMatchObject({ batch: "B9", assessableValue: 0, duty: 0 });
    expect(out.exBonds[0].lines[1].freight).toBeGreaterThan(0);
  });

  test("refuses ambiguous input", async () => {
    await expect(run({ inBonds: [IN_BOND, IN_BOND], exBonds: [{ billOfEntry: A, chaFee: 1, lines: [{ invoiceSerial: 1, itemSerial: 3, batch: "B1", quantity: 1 }] }] })).rejects.toThrow(/listed twice/);
    await expect(run({ inBonds: [], exBonds: [{ billOfEntry: A, chaFee: 1, lines: [{ batch: "B1", quantity: 1 }] }] })).rejects.toThrow(/invoiceSerial and itemSerial, or the itemCode/);
    await expect(run({ inBonds: [], exBonds: [{ chaFee: 1, lines: [{ itemCode: "X", batch: "B1", quantity: 1 }] }] })).rejects.toThrow(/either billOfEntry or billOfEntryPath/);
  });
});
