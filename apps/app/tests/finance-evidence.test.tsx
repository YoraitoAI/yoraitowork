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
