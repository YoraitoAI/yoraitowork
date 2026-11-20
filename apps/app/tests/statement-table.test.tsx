import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"
import type { DynamicToolUIPart } from "ai"

import { StatementTable } from "../src/brand"
import { FinanceEvidenceCard, financeToolName } from "../src/components/tools/finance-evidence"
import { formatAmount, isQuickBooksReport, quickBooksReportToStatement, type StatementData } from "../src/finance/statement-shape"

beforeAll(() => GlobalRegistrator.register({ url: "https://web.example/" }))
afterAll(() => GlobalRegistrator.unregister())

const col = (value: string) => ({ value })
const qbRow = (...cells: string[]) => ({ ColData: cells.map(col) })

/** Invented two-column ledger. */
const ledger = {
  Header: { ReportName: "Ledger", EndPeriod: "2031-03-31", Currency: "XYZ" },
  Columns: { Column: [{ ColTitle: "" }, { ColTitle: "Debit" }, { ColTitle: "Credit" }] },
  Rows: { Row: [qbRow("Alpha", "1,000.50", ""), qbRow("Beta", "", "400.25"), qbRow("Gamma", "", "600.25")] },
}

/** Invented one-column report with a nested section and a grand total. */
const sectioned = {
  Header: { ReportName: "Results" },
  Columns: { Column: [{ ColTitle: "" }, { ColTitle: "Total" }] },
  Rows: {
    Row: [
      {
        Header: { ColData: [col("Income"), col("")] },
        Rows: { Row: [qbRow("Line one", "300.00"), qbRow("Line two", "(25.00)")] },
        Summary: { ColData: [col("Total income"), col("275.00")] },
      },
      { Summary: { ColData: [col("Net"), col("275.00")] } },
    ],
  },
}

function part(toolName: string, output: unknown): DynamicToolUIPart {
  return { type: "dynamic-tool", toolName, toolCallId: "c1", state: "output-available", input: {}, output: JSON.stringify(output) } as unknown as DynamicToolUIPart
}

describe("statement shape", () => {
  test("recognises a report and rejects other values", () => {
    expect(isQuickBooksReport(ledger)).toBe(true)
    expect(isQuickBooksReport({ rows: [] })).toBe(false)
    expect(isQuickBooksReport(null)).toBe(false)
  })

  test("flattens nested sections with heading, subtotal and total rows", () => {
    const statement = quickBooksReportToStatement(sectioned)
    expect(statement.columns).toEqual(["Total"])
    expect(statement.rows.map((row) => row.style)).toEqual(["heading", "normal", "normal", "subtotal", "total"])
    expect(statement.rows[2]?.values).toEqual([-25])
  })

  test("formats negatives in brackets", () => {
    expect(formatAmount(-1234.5)).toBe("(1,234.50)")
    expect(formatAmount(0)).toBe("0.00")
  })
})

describe("StatementTable", () => {
  const two: StatementData = quickBooksReportToStatement(ledger)

  test("renders every column and row it is given", () => {
    const html = renderToStaticMarkup(<StatementTable statement={two} />)
    expect(html).toContain('data-testid="statement-table"')
    expect(html).toContain("Debit")
    expect(html).toContain("Credit")
    expect(html).toContain("1,000.50")
    expect(html).toContain("600.25")
    expect(html).toContain("Gamma")
  })

  test("handles a statement with three columns and missing values", () => {
    const three: StatementData = {
      title: "Comparison",
      columns: ["This year", "Last year", "Change"],
      rows: [
        { label: "Item", values: [10, 8], style: "normal", indent: 1 },
        { label: "Total", values: [10, 8, 2], style: "total", indent: 0 },
      ],
    }
    const html = renderToStaticMarkup(<StatementTable statement={three} />)
    expect(html).toContain("This year")
    expect(html).toContain("Change")
    expect((html.match(/role="cell"/g) ?? []).length).toBe(6)
  })

  test("marks changed and selected cells and summarises hidden rows", () => {
    const html = renderToStaticMarkup(<StatementTable statement={two} changed={["1:1"]} selected="1:1" maxRows={2} />)
    expect((html.match(/data-changed="true"/g) ?? []).length).toBe(1)
    expect(html).toContain("yp-stmt-selected")
    expect(html).toContain("1 more row")
    expect(html).not.toContain("Gamma")
  })
})

describe("evidence card with statements", () => {
  test("a QuickBooks report under data renders as a statement table", () => {
    const html = renderToStaticMarkup(<FinanceEvidenceCard part={part("yoraito-finance_finance_quickbooks_trial_balance", { data: ledger })} />)
    expect(html).toContain('data-testid="finance-evidence-statement"')
    expect(html).toContain("1,000.50")
  })

  test("a trial balance check reports that debits equal credits", () => {
    const html = renderToStaticMarkup(
      <FinanceEvidenceCard part={part("yoraito-finance_check_trial_balance", { ok: true, label: "TB", accounts: 3, totalDebit: 1000.5, totalCredit: 1000.5, difference: 0, tolerance: 0.005, reportedTotal: null })} />,
    )
    expect(html).toContain('data-testid="finance-evidence-balance"')
    expect(html).toContain("Debits equal credits")
    expect(html).toContain("Trial balance check")
  })

  test("a statement pack result names the file and its size", () => {
    const html = renderToStaticMarkup(
      <FinanceEvidenceCard part={part("yoraito-finance_report_statements", { path: "C:\\work\\pack.xlsx", sha256: "a".repeat(64), bytes: 10, format: "xlsx", sheets: [{ name: "Cover", rows: 3 }, { name: "P&L", rows: 9 }] })} />,
    )
    expect(html).toContain("pack.xlsx")
    expect(html).toContain("XLSX, 2 sheets")
    expect(html).toContain("Statement pack")
  })

  test("recovers the underscore tool names", () => {
    expect(financeToolName("yoraito-finance_check_trial_balance")).toBe("check.trial_balance")
    expect(financeToolName("yoraito-finance_report_statements")).toBe("report.statements")
  })

  test("offers to open the written file only when the host can open that path", () => {
    const pack = part("yoraito-finance_report_statements", { path: "C:\work\pack.xlsx", sha256: "a".repeat(64), bytes: 10, format: "xlsx", sheets: [{ name: "Cover", rows: 3 }] })
    const offered: string[] = []
    const withOpen = renderToStaticMarkup(<FinanceEvidenceCard part={pack} resolveOpen={(path) => { offered.push(path); return () => {} }} />)
    expect(withOpen).toContain('data-testid="finance-evidence-open"')
    expect(withOpen).toContain("Open beside chat")
    expect(offered).toEqual(["C:\work\pack.xlsx"])

    const cannotOpen = renderToStaticMarkup(<FinanceEvidenceCard part={pack} resolveOpen={() => null} />)
    expect(cannotOpen).not.toContain("finance-evidence-open")
    expect(renderToStaticMarkup(<FinanceEvidenceCard part={pack} />)).not.toContain("finance-evidence-open")
  })

  test("the statement block is flat: a hairline, not a bordered box inside the card", () => {
    const html = renderToStaticMarkup(<FinanceEvidenceCard part={part("yoraito-finance_finance_quickbooks_trial_balance", { data: ledger })} />)
    const block = html.slice(html.indexOf('data-testid="finance-evidence-statement"') - 80, html.indexOf('data-testid="finance-evidence-statement"'))
    expect(block).toContain("border-t")
    expect(block).not.toContain("rounded-lg")
  })
})
