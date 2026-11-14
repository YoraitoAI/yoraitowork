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
