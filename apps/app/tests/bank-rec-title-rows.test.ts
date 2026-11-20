import { describe, expect, test } from "bun:test";
import { writeXlsxWorkbook } from "@openwork/workbook";

import { DEFAULT_BANK_REC_SETTINGS } from "../src/finance/bank-rec/types";
import { detectHeaderRow, parseDelimited, parseStatement, parseXlsx, runBankReconciliation } from "../src/finance/bank-rec";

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

  test("a real statement's long preamble is scanned, but only the first 100 rows", () => {
    const junk = (count: number) => Array.from({ length: count }, () => ["x", "y"]);
    expect(detectHeaderRow([...junk(40), ["Date", "Amount"]])).toBe(40);
    expect(detectHeaderRow([...junk(120), ["Date", "Amount"]])).toBe(0);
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

const NL = String.fromCharCode(10);

describe("CSV statements with an account-details preamble", () => {
  const preamble = [",,,,,,", "ACCOUNT DETAILS,,,,,,", "Account Name:,Example Co,Home Branch:,Main,,,", ...Array.from({ length: 26 }, (_, i) => `Detail ${i}:,x,,,,,`)];
  const csv = [...preamble, "Transaction Date,Transaction Details,Cheque ID,Value Date,Withdrawl Amt,Deposit Amt,Balance",
    '07/09/2026,PAYMENT TO SUPPLIER,,07/09/2026,"1,500.00",,"98,500.00"',
    '08/09/2026,RECEIPT FROM CUSTOMER,,08/09/2026,,"2,000.00","100,500.00"'].join(NL);

  test("the header is found far below the top, and the 'Withdrawl' spelling is read as the debit column", () => {
    const table = parseDelimited(csv);
    expect(table.headers.slice(0, 2)).toEqual(["Transaction Date", "Transaction Details"]);
    const parsed = parseStatement("bank", table, { ...DEFAULT_BANK_REC_SETTINGS, dateFormat: "DMY" });
    expect(parsed.rows.map((row) => row.amount)).toEqual([-1500, 2000]);
  });

  test("an explicit header row is still honoured, and plain CSVs are unchanged", () => {
    expect(parseDelimited(["junk", "Date,Amount", "2026-09-01,10"].join(NL), undefined, 1).headers).toEqual(["Date", "Amount"]);
    expect(parseDelimited(["Date,Amount", "2026-09-01,10"].join(NL)).headers).toEqual(["Date", "Amount"]);
    expect(parseDelimited(["a,b", "1,2"].join(NL)).headers).toEqual(["a", "b"]);
  });
});

describe("balance lines in any language", () => {
  const table = (rows: string[][]) => ({ headers: ["Fecha", "Concepto", "Debe", "Haber", "Saldo"], rows });
  const parse = (rows: string[][]) => parseStatement("bank", { headers: ["Date", "Description", "Debit", "Credit", "Balance"], rows: rows.map((row) => row) });

  test("a row that carries a balance but moves nothing is not a transaction, whatever it says", () => {
    const parsed = parse([
      ["2026-09-01", "Saldo inicial", "", "", "10000"],
      ["2026-09-02", "Pago de cliente", "", "1200", "11200"],
      ["2026-09-30", "Solde de cloture", "", "", "11200"],
    ]);
    expect(parsed.rows.map((row) => row.description)).toEqual(["Pago de cliente"]);
    expect(parsed.warnings[0]).toContain("Ignored 2");
  });

  test("a real movement is never dropped, even with a balance and an opening-sounding description", () => {
    const parsed = parse([["2026-09-03", "Opening balance transfer", "", "5000", "15000"]]);
    expect(parsed.rows.map((row) => row.amount)).toEqual([5000]);
  });

  test("with no balance column the wording rule still applies, and other zero rows are left alone", () => {
    const parsed = parseStatement("bank", { headers: ["Date", "Description", "Debit", "Credit"], rows: [
      ["2026-09-01", "Opening Balance", "", ""],
      ["2026-09-02", "Fee waived", "", ""],
    ] });
    expect(parsed.rows.map((row) => row.description)).toEqual(["Fee waived"]);
  });

  test("the balance column is found under common headings", () => {
    expect(parseStatement("bank", table([])).mapping.balance).toBeNull(); // "Saldo" is not a known heading: the wording rule is the fallback
    expect(parseStatement("bank", { headers: ["Date", "Narration", "Debit", "Credit", "Closing Balance"], rows: [] }).mapping.balance).toBe(4);
  });
});
