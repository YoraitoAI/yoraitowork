import { describe, expect, test } from "bun:test";

import { routeFinanceQuestion } from "../src/finance/copilot";
import { financeTools } from "../src/finance/tools";

describe("finance copilot router", () => {
  test("routes plain-English questions to deterministic tools", () => {
    expect(routeFinanceQuestion("What is our working capital and cash conversion cycle?")).toMatchObject({
      intent: "working_capital",
      tool: "finance.analysis.working_capital",
    });
    expect(routeFinanceQuestion("Value the company at 10x EBITDA")).toMatchObject({
      intent: "valuation",
      tool: "finance.analysis.valuation",
      args: { ev_ebitda_multiple: 10 },
    });
    expect(routeFinanceQuestion("How concentrated are our customers?")).toMatchObject({
      intent: "concentration",
      tool: "finance.analysis.concentration",
    });
    expect(routeFinanceQuestion("Is earnings quality high?")).toMatchObject({
      intent: "quality_of_earnings",
      tool: "finance.analysis.quality_of_earnings",
    });
    expect(routeFinanceQuestion("Show our margins and return on equity")).toMatchObject({
      intent: "ratios",
      tool: "finance.analysis.ratios",
    });
  });

  test("returns null for an unrelated question", () => {
    expect(routeFinanceQuestion("What is the weather?")).toBeNull();
  });

  test("every route resolves to a registered tool", () => {
    const names = new Set(financeTools.list().map((tool) => tool.name));
    for (const question of [
      "working capital",
      "ratios",
      "valuation",
      "customer concentration",
      "quality of earnings",
      "merger synergy",
      "revenue trend",
    ]) {
      const route = routeFinanceQuestion(question);
      expect(route).not.toBeNull();
      expect(names.has(route!.tool)).toBe(true);
    }
  });
});
