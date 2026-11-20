import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { quickBooksReportToStatement } from "./statements";

const money = (value: number) => Math.round(value * 100) / 100;

type Row = { name: string; debit: unknown; credit: unknown };
type Total = { debit: number; credit: number };

/** The check itself, on rows from any source: debits must equal credits, and a reported total must agree with the sums. */
function checkBalance(label: string, rows: Row[], reported: Total | null, tolerance: number, columns: [string, string], totalName: string) {
  const number = (value: unknown, row: string, column: string): number => {
    if (value === null || value === undefined) return 0;
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label}: "${row}" has "${String(value)}" in ${column}, which is not a number.`);
    return value;
  };
  let totalDebit = 0;
  let totalCredit = 0;
  for (const row of rows) {
    totalDebit += number(row.debit, row.name, columns[0]);
    totalCredit += number(row.credit, row.name, columns[1]);
  }
  if (rows.length === 0) throw new Error(`${label}: there are no account rows to check.`);
  totalDebit = money(totalDebit);
  totalCredit = money(totalCredit);
  const difference = money(totalDebit - totalCredit);
  if (Math.abs(difference) > tolerance) {
    throw new Error(`${label} does not balance: debits ${totalDebit}, credits ${totalCredit} (difference ${difference}).`);
  }
  if (reported && (Math.abs(reported.debit - totalDebit) > tolerance || Math.abs(reported.credit - totalCredit) > tolerance)) {
    throw new Error(`${label}: ${totalName} (debit ${reported.debit}, credit ${reported.credit}) does not match the sum of its accounts (debit ${totalDebit}, credit ${totalCredit}).`);
  }
  return { ok: true as const, label, accounts: rows.length, totalDebit, totalCredit, difference, tolerance, reportedTotal: reported };
}

const totalSchema = z.object({ debit: z.number(), credit: z.number() });

export const checkTrialBalanceTool = defineFinanceTool({
  name: "check.trial_balance",
  title: "Check a trial balance balances",
  description:
    "Deterministic gate for a trial balance from any source. Give either `accounts` (a list of records, from a query, a table or a connector) with `columns` naming the debit and credit fields (and optionally the account name field), or `report` (the data of finance.quickbooks.trial_balance). Sums the rows and fails the flow unless total debits equal total credits, and a reported total (`reportedTotal`, or the report's own TOTAL row) agrees with the sums. A value that is not a number is refused with its row and column. Reports every figure; nothing is rounded away beyond the tolerance.",
  category: "workflow",
  sideEffect: "read",
  inputSchema: z.object({
    label: z.string().min(1).optional(),
    /** A QuickBooks trial balance report. */
    report: z.unknown().optional(),
    /** Account rows from any source. Each record carries a debit and a credit, in the fields named by `columns`. */
    accounts: z.array(z.record(z.string(), z.unknown())).optional(),
    columns: z.object({ debit: z.string().min(1), credit: z.string().min(1), name: z.string().min(1).optional() }).optional(),
    /** The source's own total, to check against the sums. */
    reportedTotal: totalSchema.optional(),
    tolerance: z.number().nonnegative().optional(),
  })
    .refine((value) => (value.report !== undefined) !== (value.accounts !== undefined), { message: "Give either report (a QuickBooks trial balance) or accounts, not both and not neither." })
    .refine((value) => value.accounts === undefined || value.columns !== undefined, { message: "accounts needs columns: the names of the debit and credit fields." }),
  outputSchema: z.object({
    ok: z.literal(true),
    label: z.string(),
    accounts: z.number().int(),
    totalDebit: z.number(),
    totalCredit: z.number(),
    difference: z.number(),
    tolerance: z.number(),
    reportedTotal: totalSchema.nullable(),
  }),
  async run(input) {
    const label = input.label ?? "Trial balance";
    const tolerance = input.tolerance ?? 0.005;

    if (input.accounts) {
      const { debit, credit, name } = input.columns!;
      const missing = input.accounts.findIndex((record) => !(debit in record) || !(credit in record));
      if (missing >= 0) throw new Error(`${label}: row ${missing + 1} has no "${debit}" or "${credit}" field (it has ${Object.keys(input.accounts[missing]!).join(", ") || "no fields"}).`);
      const rows = input.accounts.map((record, index) => ({
        name: name && record[name] !== undefined && record[name] !== null ? String(record[name]) : `row ${index + 1}`,
        debit: record[debit],
        credit: record[credit],
      }));
      return checkBalance(label, rows, input.reportedTotal ?? null, tolerance, [debit, credit], "the reported TOTAL");
    }

    const statement = quickBooksReportToStatement(input.report);
    if (statement.columns.length !== 2) {
      throw new Error(`${label}: a trial balance has a Debit and a Credit column, but this report has ${statement.columns.length} value column(s) (${statement.columns.join(", ")}).`);
    }
    const columns: [string, string] = [statement.columns[0]!, statement.columns[1]!];
    const rows = statement.rows.filter((row) => row.style === "normal").map((row) => ({ name: row.label, debit: row.values[0], credit: row.values[1] }));
    const totalRow = statement.rows.find((row) => row.style === "total");
    let reported: Total | null = input.reportedTotal ?? null;
    if (totalRow) {
      const amount = (index: number): number => {
        const value = totalRow.values[index];
        if (value === null || value === undefined) return 0;
        if (typeof value !== "number") throw new Error(`${label}: "${totalRow.label}" has "${String(value)}" in ${columns[index]}, which is not a number.`);
        return value;
      };
      reported = { debit: amount(0), credit: amount(1) };
    }
    return checkBalance(label, rows, reported, tolerance, columns, totalRow ? "the report's TOTAL row" : "the reported TOTAL");
  },
});

export const checkOperations: FinanceTool[] = [checkTrialBalanceTool];
