import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { documentExtractTool } from "../src/finance/operations/document";
import { formatAmount, parseReportValue, quickBooksReportToStatement, reportStatementsTool } from "../src/finance/operations/statements";

/** The shape QuickBooks returns for a profit and loss: sections with headers, data rows and summaries. */
const profitLoss = {
  Header: { ReportName: "ProfitAndLoss", StartPeriod: "2026-02-01", EndPeriod: "2026-02-28", ReportBasis: "Accrual", Currency: "USD" },
  Columns: { Column: [{ ColTitle: "", ColType: "Account" }, { ColTitle: "Total", ColType: "Money" }] },
  Rows: {
    Row: [
      {
        type: "Section",
        group: "Income",
        Header: { ColData: [{ value: "Income" }, { value: "" }] },
        Rows: { Row: [
          { type: "Data", ColData: [{ value: "Quantum" }, { value: "12,000.50" }] },
          { type: "Data", ColData: [{ value: "Refunds" }, { value: "-1,500.00" }] },
        ] },
        Summary: { ColData: [{ value: "Total Income" }, { value: "10,500.50" }] },
      },
      { type: "Section", group: "NetIncome", Summary: { ColData: [{ value: "Net Income" }, { value: "10,500.50" }] } },
    ],
  },
};

async function build(dir: string, statements: unknown[], extra: Record<string, unknown> = {}) {
  const path = join(dir, "pack.pdf");
  const result = await reportStatementsTool.run({
    path, title: "February close pack", entity: "Elite Research", period: "February 2026", basis: "Accrual", preparedBy: "Priya", preparedOn: "2026-03-05",
    statements, ...extra,
  } as never) as { pages: number; statements: Array<{ title: string; rows: number; firstPage: number }>; bytes: number; sha256: string };
  const text = ((await documentExtractTool.run({ path, format: "pdf" } as never)) as { text: string }).text;
  return { path, result, text };
}

describe("formatting", () => {
  test("amounts are grouped, two decimals, negatives in brackets", () => {
    expect(formatAmount(1234.5)).toBe("1,234.50");
    expect(formatAmount(-5)).toBe("(5.00)");
    expect(formatAmount(0)).toBe("0.00");
    expect(formatAmount(-0.001)).toBe("0.00");
  });

  test("report values: numbers parsed, blanks null, text kept", () => {
    expect(parseReportValue("1,234.50")).toBe(1234.5);
    expect(parseReportValue("-5")).toBe(-5);
    expect(parseReportValue("(5.00)")).toBe(-5);
    expect(parseReportValue("")).toBeNull();
    expect(parseReportValue("n/a")).toBe("n/a");
  });
});

describe("QuickBooks report -> statement", () => {
  test("keeps sections, indents, subtotals and the report's own basis and period", () => {
    const statement = quickBooksReportToStatement(profitLoss);
    expect(statement.title).toBe("ProfitAndLoss");
    expect(statement.subtitle).toBe("2026-02-01 to 2026-02-28 | Accrual basis | USD");
    expect(statement.columns).toEqual(["Total"]);
    expect(statement.rows.map((row) => [row.label, row.style, row.indent, row.values[0] ?? null])).toEqual([
      ["Income", "heading", 0, null],
      ["Quantum", "normal", 1, 12000.5],
      ["Refunds", "normal", 1, -1500],
      ["Total Income", "subtotal", 0, 10500.5],
      ["Net Income", "total", 0, 10500.5],
    ]);
  });

  test("rejects what is not a QuickBooks report, and a row with the wrong number of values", () => {
    expect(() => quickBooksReportToStatement({ nope: true })).toThrow("This is not a QuickBooks report");
    const broken = structuredClone(profitLoss) as typeof profitLoss;
    broken.Rows.Row[0]!.Rows!.Row[0]!.ColData.push({ value: "1" });
    expect(() => quickBooksReportToStatement(broken)).toThrow('row "Quantum" has 2 values but the report has 1 value columns');
  });
});

describe("report.statements", () => {
  test("builds cover, contents and statements with real page numbers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-stmt-"));
    try {
      const { path, result, text } = await build(dir, [
        { title: "Profit and loss", quickbooks: profitLoss },
        {
          title: "Trial balance", columns: ["Debit", "Credit"],
          rows: [
            { label: "Cash at bank", values: [4200, null] },
            { label: "Revenue", values: [null, 4200] },
            { label: "Total", values: [4200, 4200], style: "total" },
          ],
          notes: "Prepared from the February ledger.",
        },
      ]);
      expect(readFileSync(path).subarray(0, 4).toString()).toBe("%PDF");
      expect(result.pages).toBe(4);
      expect(result.statements).toEqual([
        { title: "Profit and loss", rows: 5, firstPage: 3 },
        { title: "Trial balance", rows: 3, firstPage: 4 },
      ]);
      for (const expected of ["February close pack", "Elite Research", "February 2026", "Prepared by", "Priya", "Contents", "Profit and loss", "Trial balance",
        "Quantum", "12,000.50", "(1,500.00)", "Total Income", "Net Income", "Cash at bank", "4,200.00", "Prepared from the February ledger.", "Page 4 of 4", "2026-02-01 to 2026-02-28"]) {
        expect(text).toContain(expected);
      }
      expect(result.sha256).toHaveLength(64);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a long statement continues on the next page and repeats its column header", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-stmt-"));
    try {
      const rows = Array.from({ length: 120 }, (_, index) => ({ label: `Account ${index + 1}`, values: [index + 1] as number[] }));
      const { result, text } = await build(dir, [{ title: "Ledger", columns: ["Balance"], rows }]);
      expect(result.pages).toBeGreaterThan(3);
      expect(text).toContain("Ledger (continued)");
      expect(text).toContain("Account 120");
      expect((text.match(/Balance/g) ?? []).length).toBe(result.pages - 2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a label wider than its column wraps and is never cut off", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-stmt-"));
    try {
      const long = "Accrued professional fees for the audit and review of the consolidated financial statements for the year";
      const { text } = await build(dir, [{ title: "Accruals", columns: ["Amount"], rows: [{ label: long, values: [10] }] }]);
      for (const word of long.split(" ")) expect(text).toContain(word);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("rejects text the font cannot print, naming it, and writes no file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-stmt-"));
    try {
      await expect(build(dir, [{ title: "Revenue", columns: ["Amount"], rows: [{ label: "Sales ₹", values: [1] }] }]))
        .rejects.toThrow('A row label in "Revenue" contains "₹" (U+20B9)');
      expect(await Bun.file(join(dir, "pack.pdf")).exists()).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("rejects a row with more values than columns", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yoraito-stmt-"));
    try {
      await expect(build(dir, [{ title: "TB", columns: ["Debit"], rows: [{ label: "Cash", values: [1, 2] }] }]))
        .rejects.toThrow('Statement "TB", row "Cash" has 2 values but the statement has 1 columns');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
