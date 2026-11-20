import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { DynamicToolUIPart } from "ai";

import {
  FinanceEvidenceCard,
  financeToolCard,
  financeToolName,
  financeToolOutput,
  isYoraitoFinanceTool,
} from "../src/components/tools/finance-evidence";

beforeAll(() => GlobalRegistrator.register({ url: "https://web.example/" }));
afterAll(() => GlobalRegistrator.unregister());

function part(overrides: Record<string, unknown> = {}): DynamicToolUIPart {
  return {
    type: "dynamic-tool",
    toolName: "yoraito-finance_finance_analysis_working_capital",
    toolCallId: "call-1",
    state: "output-available",
    input: {},
    output: JSON.stringify({
      cash_conversion_cycle: 47,
      dso: 44,
      dio: 49,
      dpo: 45,
      net_working_capital: 130000,
    }),
    ...overrides,
  } as unknown as DynamicToolUIPart;
}

describe("finance evidence card", () => {
  test("recognises projected finance tool names", () => {
    expect(isYoraitoFinanceTool(part())).toBe(true);
    expect(isYoraitoFinanceTool(part({ toolName: "yoraito_finance_finance_analysis_valuation" }))).toBe(true);
    expect(isYoraitoFinanceTool(part({ toolName: "notion_search" }))).toBe(false);
  });

  test("recovers the raw tool name", () => {
    expect(financeToolName("yoraito-finance_finance_analysis_working_capital")).toBe("finance.analysis.working_capital");
    expect(financeToolName("yoraito-finance_finance_quickbooks_profit_loss")).toBe("finance.quickbooks.profit_loss");
  });

  test("parses JSON string and MCP content output", () => {
    expect(financeToolOutput(part())).toMatchObject({ cash_conversion_cycle: 47 });
    const content = part({
      output: { content: [{ type: "text", text: JSON.stringify({ hhi: 3200 }) }] },
    });
    expect(financeToolOutput(content)).toEqual({ hhi: 3200 });
  });

  test("renders the tool, metrics, provenance, and evidence", () => {
    const html = renderToStaticMarkup(<FinanceEvidenceCard part={part()} />);
    expect(html).toContain('data-testid="finance-evidence-card"');
    expect(html).toContain("Working capital");
    expect(html).toContain("finance.analysis.working_capital");
    expect(html).toContain("Cash Conversion Cycle");
    expect(html).toContain('data-testid="provenance-line"');
    expect(html).toContain('data-testid="evidence-chip"');
  });

  test("the chat dispatcher returns the card only for finance tools", () => {
    const card = financeToolCard(part());
    expect(card).not.toBeNull();
    expect(renderToStaticMarkup(card!)).toContain('data-testid="finance-evidence-card"');
    expect(financeToolCard(part({ toolName: "notion_search" }))).toBeNull();
  });

  test("renders a failed tool without pretending it succeeded", () => {
    const html = renderToStaticMarkup(
      <FinanceEvidenceCard part={part({ state: "output-error", output: undefined, errorText: "Missing input: revenue" })} />,
    );
    expect(html).toContain("Missing input: revenue");
    expect(html).toContain('data-status="blocked"');
  });
});

describe("finance evidence card: any tabular result is a table, whatever the tool", () => {
  const html = (output: unknown, toolName = "yoraito-finance_query_duckdb") =>
    renderToStaticMarkup(<FinanceEvidenceCard part={part({ toolName, output: JSON.stringify(output) })} />);

  test("a query result (columns and records) shows its rows, first column as the label", () => {
    const out = html({ columns: ["region", "units", "sales"], rows: [{ region: "North", units: 12, sales: 340.5 }, { region: "South", units: 7, sales: 90 }], truncated: false });
    expect(out).toContain('data-testid="finance-evidence-statement"');
    expect(out).toContain("North");
    expect(out).toContain("340.50");
    expect(out).toContain("2 rows");
  });

  test("a table result (headers and records) reads the same way, with other column names", () => {
    const out = html({ headers: ["sku", "stock"], rows: [{ sku: "A-1", stock: 3 }, { sku: "B-2", stock: null }] }, "yoraito-finance_table_read");
    expect(out).toContain('data-testid="finance-evidence-statement"');
    expect(out).toContain("A-1");
  });

  test("records without declared columns take them from the first record", () => {
    const out = html({ rows: [{ account: "1000", balance: 5 }] });
    expect(out).toContain('data-testid="finance-evidence-statement"');
    expect(out).toContain("1 row");
  });

  test("a cut-off result and hidden columns are said, not hidden", () => {
    const wide = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`c${i}`, i]));
    const out = html({ rows: [wide], truncated: true });
    expect(out).toContain("cut off");
    expect(out).toContain("3 more columns are in the technical details");
  });

  test("a result that already is a statement keeps its own labels and styles", () => {
    const out = html({ title: "Cost summary", columns: ["Amount"], rows: [{ label: "Materials", values: [10], style: "normal" }, { label: "Total", values: [10], style: "total" }] }, "yoraito-finance_report_anything");
    expect(out).toContain("Materials");
    expect(out).toContain("Total");
  });

  test("results that are not tables are left to the other readings", () => {
    expect(html({ rows: [{ only: 1 }] })).not.toContain('data-testid="finance-evidence-statement"');
    expect(html({ rows: ["a", "b"] })).not.toContain('data-testid="finance-evidence-statement"');
    expect(html({ rows: [] })).not.toContain('data-testid="finance-evidence-statement"');
    expect(html({ cash_conversion_cycle: 47, dso: 44 })).toContain("Cash Conversion Cycle");
  });
});
