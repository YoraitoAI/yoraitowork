import { describe, expect, test } from "bun:test";
import { checkTrialBalanceTool } from "../src/finance/operations/checks";

function report(rows: Array<[string, string, string]>, total?: [string, string]) {
  return {
    Header: { ReportName: "TrialBalance", StartPeriod: "2026-02-01", EndPeriod: "2026-02-28" },
    Columns: { Column: [{ ColTitle: "" }, { ColTitle: "Debit" }, { ColTitle: "Credit" }] },
    Rows: {
      Row: [
        ...rows.map(([name, debit, credit]) => ({ type: "Data", ColData: [{ value: name }, { value: debit }, { value: credit }] })),
        ...(total ? [{ type: "Section", group: "GrandTotal", Summary: { ColData: [{ value: "TOTAL" }, { value: total[0] }, { value: total[1] }] } }] : []),
      ],
    },
  };
}
const run = (input: Record<string, unknown>) => checkTrialBalanceTool.run(input as never) as Promise<{ totalDebit: number; totalCredit: number; accounts: number; reportedTotal: unknown }>;

describe("check.trial_balance", () => {
  test("passes a balanced trial balance and reports the figures", async () => {
    const result = await run({ report: report([["Cash", "4,200.10", ""], ["Rent", "800.00", ""], ["Revenue", "", "5,000.10"]], ["5,000.10", "5,000.10"]) });
    expect(result).toMatchObject({ ok: true, accounts: 3, totalDebit: 5000.1, totalCredit: 5000.1, difference: 0, reportedTotal: { debit: 5000.1, credit: 5000.1 } });
  });

  test("passes without a TOTAL row", async () => {
    const result = await run({ report: report([["Cash", "10", ""], ["Revenue", "", "10"]]) });
    expect(result.reportedTotal).toBeNull();
  });

  test("fails an unbalanced trial balance with the exact figures", async () => {
    await expect(run({ label: "Feb TB", report: report([["Cash", "100", ""], ["Revenue", "", "90.50"]]) }))
      .rejects.toThrow("Feb TB does not balance: debits 100, credits 90.5 (difference 9.5).");
  });

  test("fails when the report's own TOTAL disagrees with its accounts", async () => {
    await expect(run({ report: report([["Cash", "100", ""], ["Revenue", "", "100"]], ["100", "120"]) }))
      .rejects.toThrow("TOTAL row (debit 100, credit 120) does not match the sum of its accounts (debit 100, credit 100)");
  });

  test("rejects a report that is not a two-column trial balance, and text in an amount", async () => {
    const oneColumn = { ...report([["Cash", "1", ""]]), Columns: { Column: [{ ColTitle: "" }, { ColTitle: "Total" }] } };
    await expect(run({ report: oneColumn })).rejects.toThrow();
    await expect(run({ report: report([["Cash", "n/a", ""], ["Revenue", "", "1"]]) })).rejects.toThrow('"Cash" has "n/a" in Debit, which is not a number');
  });
});

describe("check.trial_balance from any source", () => {
  const columns = { debit: "dr", credit: "cr", name: "acct" };

  test("balances rows from a query, with field names the caller chose", async () => {
    const result = await run({ accounts: [{ acct: "Stock", dr: 70, cr: 0 }, { acct: "Loan", dr: 0, cr: 30 }, { acct: "Equity", dr: null, cr: 40 }], columns });
    expect(result).toMatchObject({ ok: true, accounts: 3, totalDebit: 70, totalCredit: 70, difference: 0, reportedTotal: null });
  });

  test("a reported total is checked against the sums", async () => {
    const rows = [{ acct: "A", dr: 10, cr: 0 }, { acct: "B", dr: 0, cr: 10 }];
    expect(await run({ accounts: rows, columns, reportedTotal: { debit: 10, credit: 10 } })).toMatchObject({ reportedTotal: { debit: 10, credit: 10 } });
    await expect(run({ accounts: rows, columns, reportedTotal: { debit: 10, credit: 12 } })).rejects.toThrow("reported TOTAL (debit 10, credit 12) does not match");
  });

  test("an unbalanced set fails with the exact figures", async () => {
    await expect(run({ label: "Entity X", accounts: [{ dr: 5.5, cr: 0 }, { dr: 0, cr: 5 }], columns: { debit: "dr", credit: "cr" } }))
      .rejects.toThrow("Entity X does not balance: debits 5.5, credits 5 (difference 0.5).");
  });

  test("text in an amount, a missing field, no rows and wrong inputs are refused, not coerced", async () => {
    await expect(run({ accounts: [{ acct: "Cash", dr: "10", cr: 0 }], columns })).rejects.toThrow('"Cash" has "10" in dr, which is not a number');
    await expect(run({ accounts: [{ acct: "Cash", dr: 1 }], columns })).rejects.toThrow('row 1 has no "dr" or "cr" field (it has acct, dr)');
    await expect(run({ accounts: [], columns })).rejects.toThrow("no account rows");
    await expect(run({ accounts: [{ dr: 1, cr: 1 }] })).rejects.toThrow("needs columns");
    await expect(run({ report: report([["Cash", "1", "1"]]), accounts: [{ dr: 1, cr: 1 }], columns })).rejects.toThrow("either report");
    await expect(run({})).rejects.toThrow("either report");
  });
});
