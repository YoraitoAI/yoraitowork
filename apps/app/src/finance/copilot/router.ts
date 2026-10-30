export type CopilotIntent =
  | "ratios"
  | "working_capital"
  | "quality_of_earnings"
  | "valuation"
  | "concentration"
  | "synergy"
  | "trend";

export type CopilotRoute = {
  intent: CopilotIntent;
  tool: string;
  label: string;
  args: Record<string, unknown>;
};

export const SAMPLE_PERIOD = {
  revenue: 1_000_000,
  cogs: 600_000,
  gross_profit: 400_000,
  operating_income: 150_000,
  net_income: 100_000,
  total_assets: 800_000,
  total_equity: 400_000,
  current_assets: 300_000,
  current_liabilities: 150_000,
  inventory: 80_000,
  cash: 50_000,
  total_debt: 200_000,
  ebit: 160_000,
  interest_expense: 20_000,
  accounts_receivable: 120_000,
  accounts_payable: 70_000,
  operating_cash_flow: 60_000,
  ebitda: 220_000,
  free_cash_flow: 130_000,
  net_debt: 150_000,
  growth_rate: 0.08,
  wacc: 0.12,
  terminal_growth: 0.02,
  ev_ebitda_multiple: 8,
  ev_revenue_multiple: 1.5,
  pe_multiple: 12,
};

export const SAMPLE_CUSTOMERS = [
  { name: "Northwind", value: 500_000 },
  { name: "Contoso", value: 250_000 },
  { name: "Fabrikam", value: 150_000 },
  { name: "Tailspin", value: 60_000 },
  { name: "Adventure Works", value: 40_000 },
];

export const SAMPLE_TREND = [
  { period: "2024", value: 100 },
  { period: "2025", value: 120 },
  { period: "2026", value: 150 },
];

export function routeFinanceQuestion(question: string): CopilotRoute | null {
  const text = question.toLowerCase();
  if (/\b(working capital|ccc|cash conversion|dso|dio|dpo)\b/.test(text)) {
    return { intent: "working_capital", tool: "finance.analysis.working_capital", label: "Working capital", args: SAMPLE_PERIOD };
  }
  if (/\b(quality of earnings|qoe|earnings quality|accrual)\b/.test(text)) {
    return { intent: "quality_of_earnings", tool: "finance.analysis.quality_of_earnings", label: "Quality of earnings", args: SAMPLE_PERIOD };
  }
  if (/\b(valuation|value|dcf|enterprise value)\b/.test(text)) {
    const multiple = /(\d+(?:\.\d+)?)\s*x/.exec(text);
    return {
      intent: "valuation",
      tool: "finance.analysis.valuation",
      label: "Valuation",
      args: {
        ...SAMPLE_PERIOD,
        ev_ebitda_multiple: multiple ? Number(multiple[1]) : SAMPLE_PERIOD.ev_ebitda_multiple,
      },
    };
  }
  if (/\b(concentration|customers?|vendors?|hhi)\b/.test(text)) {
    return {
      intent: "concentration",
      tool: "finance.analysis.concentration",
      label: "Concentration",
      args: { entityType: "customer", entities: SAMPLE_CUSTOMERS },
    };
  }
  if (/\b(synergy|merger|acquisition)\b/.test(text)) {
    return {
      intent: "synergy",
      tool: "finance.analysis.synergy",
      label: "Synergy model",
      args: {
        revenueSynergies: { crossSell: 120_000 },
        costSynergies: { procurement: 180_000, headcount: 90_000 },
        oneTimeCosts: 150_000,
        discountRate: 0.1,
      },
    };
  }
  if (/\b(trend|growth|period.over.period)\b/.test(text)) {
    return {
      intent: "trend",
      tool: "finance.analysis.trend",
      label: "Trend",
      args: { series: SAMPLE_TREND, analysisType: "yoy" },
    };
  }
  if (/\b(ratios?|margins?|roe|roa|liquidity|leverage)\b/.test(text)) {
    return {
      intent: "ratios",
      tool: "finance.analysis.ratios",
      label: "Ratios",
      args: { periods: { FY26: SAMPLE_PERIOD } },
    };
  }
  return null;
}
