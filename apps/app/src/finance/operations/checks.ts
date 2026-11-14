import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";
import { quickBooksReportToStatement } from "./statements";

const money = (value: number) => Math.round(value * 100) / 100;

export const checkTrialBalanceTool = defineFinanceTool({
  name: "check.trial_balance",
  title: "Check a trial balance balances",
  description:
    "Deterministic gate for a QuickBooks trial balance (the data of finance.quickbooks.trial_balance). Sums the account rows and fails the flow unless total debits equal total credits, and the report's own TOTAL row (when present) agrees with the sums. Reports every figure; nothing is rounded away beyond the tolerance.",
  category: "workflow",
  sideEffect: "read",
  inputSchema: z.object({
    label: z.string().min(1).optional(),
    report: z.unknown(),
    tolerance: z.number().nonnegative().optional(),
  }),
  outputSchema: z.object({
    ok: z.literal(true),
    label: z.string(),
    accounts: z.number().int(),
    totalDebit: z.number(),
    totalCredit: z.number(),
    difference: z.number(),
    tolerance: z.number(),
    reportedTotal: z.object({ debit: z.number(), credit: z.number() }).nullable(),
  }),
  async run(input) {
    const label = input.label ?? "Trial balance";
    const tolerance = input.tolerance ?? 0.005;
    const statement = quickBooksReportToStatement(input.report);
    if (statement.columns.length !== 2) {
      throw new Error(`${label}: a trial balance has a Debit and a Credit column, but this report has ${statement.columns.length} value column(s) (${statement.columns.join(", ")}).`);
    }
    const number = (value: unknown, row: string, column: string): number => {
      if (value === null || value === undefined) return 0;
      if (typeof value !== "number") throw new Error(`${label}: "${row}" has "${String(value)}" in ${column}, which is not a number.`);
      return value;
    };
    let totalDebit = 0;
    let totalCredit = 0;
    let accounts = 0;
    let reported: { debit: number; credit: number } | null = null;
    for (const row of statement.rows) {
      if (row.style === "normal") {
        totalDebit += number(row.values[0], row.label, statement.columns[0]!);
        totalCredit += number(row.values[1], row.label, statement.columns[1]!);
        accounts += 1;
      } else if (row.style === "total") {
        reported = { debit: number(row.values[0], row.label, statement.columns[0]!), credit: number(row.values[1], row.label, statement.columns[1]!) };
      }
    }
    if (accounts === 0) throw new Error(`${label}: the report has no account rows to check.`);
    totalDebit = money(totalDebit);
    totalCredit = money(totalCredit);
    const difference = money(totalDebit - totalCredit);
    if (Math.abs(difference) > tolerance) {
      throw new Error(`${label} does not balance: debits ${totalDebit}, credits ${totalCredit} (difference ${difference}).`);
    }
    if (reported && (Math.abs(reported.debit - totalDebit) > tolerance || Math.abs(reported.credit - totalCredit) > tolerance)) {
      throw new Error(`${label}: the report's TOTAL row (debit ${reported.debit}, credit ${reported.credit}) does not match the sum of its accounts (debit ${totalDebit}, credit ${totalCredit}).`);
    }
    return { ok: true as const, label, accounts, totalDebit, totalCredit, difference, tolerance, reportedTotal: reported };
  },
});

export const checkOperations: FinanceTool[] = [checkTrialBalanceTool];
