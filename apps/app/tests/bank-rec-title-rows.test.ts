import { describe, expect, test } from "bun:test";
import { writeXlsxWorkbook } from "@openwork/workbook";

import { detectHeaderRow, parseStatement, parseXlsx, runBankReconciliation } from "../src/finance/bank-rec";

type Cell = string | number;
const xlsx = async (rows: Cell[][]) => (await writeXlsxWorkbook([{ name: "Sheet1", rows }])).bytes;

// Shaped like real bank exports: title lines and account details above the headings. All values are invented.
const bankRows: Cell[][] = [
  ["Bank Statement - Example Bank"],
  ["Account: 000-111-222", "", "", ""],
  ["Period: 01-Sep-2026 to 30-Sep-2026"],
  [],
  ["Date", "Description", "Debit", "Credit", "Balance"],
  ["2026-09-02", "Customer receipt INV-1001", "", 1200, 11200],
  ["2026-09-05", "Supplier payment BILL-77", 450, "", 10750],
  ["2026-09-09", "Bank charges", 15, "", 10735],
];
const ledgerRows: Cell[][] = [
  ["Bank Ledger - Example Co"],
  [],
  ["Date", "Narration", "Debit", "Credit"],
  ["2026-09-02", "Receipt INV-1001", 1200, ""],
  ["2026-09-05", "Payment BILL-77", "", 450],
];

describe("detectHeaderRow", () => {
  test("finds the heading row below title lines", () => {
    expect(detectHeaderRow(bankRows.map((row) => row.map(String)))).toBe(4);
    expect(detectHeaderRow(ledgerRows.map((row) => row.map(String)))).toBe(2);
  });

  test("row 0 wins when it already looks like headings", () => {
    expect(detectHeaderRow([["Date", "Amount"], ["Date", "Amount"]])).toBe(0);
  });

  test("a sheet with no recognisable headings keeps row 0, as before", () => {
    expect(detectHeaderRow([["alpha", "beta"], ["1", "2"]])).toBe(0);
    expect(detectHeaderRow([])).toBe(0);
  });

  test("a date column alone is not enough to be a heading row", () => {
    expect(detectHeaderRow([["Notes", "x"], ["Date", "Reviewer"], ["Date", "Amount"]])).toBe(2);
  });

  test("only the first 30 rows are scanned", () => {
    const rows = [...Array.from({ length: 40 }, () => ["x", "y"]), ["Date", "Amount"]];
    expect(detectHeaderRow(rows)).toBe(0);
  });
});

describe("parseXlsx on bank exports with title rows", () => {
  test("headings, not the title, become the columns, and the transactions are found", async () => {
    const table = await parseXlsx(await xlsx(bankRows));
    expect(table.headers).toEqual(["Date", "Description", "Debit", "Credit", "Balance"]);
    expect(table.rows).toHaveLength(3);
    const parsed = parseStatement("bank", table);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows.map((row) => row.amount)).toEqual([1200, -450, -15]);
  });

  test("a file whose first row is already the heading parses exactly as before", async () => {
    const table = await parseXlsx(await xlsx([["Date", "Description", "Amount"], ["2026-09-01", "Receipt", 100]]));
    expect(table.headers).toEqual(["Date", "Description", "Amount"]);
    expect(table.rows).toHaveLength(1);
  });

  test("end to end: the bank and ledger from real-shaped exports reconcile", async () => {
    const bank = parseStatement("bank", await parseXlsx(await xlsx(bankRows)));
    const ledger = parseStatement("ledger", await parseXlsx(await xlsx(ledgerRows)));
    expect(bank.rows).toHaveLength(3);
    expect(ledger.rows).toHaveLength(2);
    const run = await runBankReconciliation(bank.rows, ledger.rows);
    expect(run.stats.matched).toBe(2);
    expect(run.exceptions.map((exception) => exception.kind)).toEqual(["unmatched_bank"]); // the bank charge is not in the books
    expect(run.exceptions[0]?.bank?.amount).toBe(-15);
  });
});

describe("opening and closing balance lines are not transactions", () => {
  const rows: Cell[][] = [
    ["Date", "Description", "Debit", "Credit", "Balance"],
    ["2026-09-01", "Opening Balance", "", "", 10000],
    ["2026-09-02", "Customer receipt INV-1", "", 1200, 11200],
    ["2026-09-30", "Closing Balance", "", "", 11200],
  ];

  test("balance lines are ignored and counted in a warning", async () => {
    const parsed = parseStatement("bank", await parseXlsx(await xlsx(rows)));
    expect(parsed.rows.map((row) => row.description)).toEqual(["Customer receipt INV-1"]);
    expect(parsed.warnings).toEqual(["Ignored 2 opening/closing balance lines; they are balances, not transactions."]);
  });

  test("a real transaction with a balance-like description and an amount still counts", async () => {
    const parsed = parseStatement("bank", await parseXlsx(await xlsx([
      ["Date", "Description", "Debit", "Credit"],
      ["2026-09-03", "Opening balance transfer", "", 5000],
      ["2026-09-04", "Brought forward interest", "", 12],
    ])));
    expect(parsed.rows.map((row) => row.amount)).toEqual([5000, 12]);
    expect(parsed.warnings).toEqual([]);
  });

  test("the reconciliation no longer reports them as exceptions", async () => {
    const bank = parseStatement("bank", await parseXlsx(await xlsx(rows)));
    const ledger = parseStatement("ledger", await parseXlsx(await xlsx([["Date", "Particulars", "Debit", "Credit"], ["2026-09-02", "Receipt INV-1", 1200, ""]])));
    const run = await runBankReconciliation(bank.rows, ledger.rows);
    expect(run.stats.matched).toBe(1);
    expect(run.exceptions).toEqual([]);
  });
});
