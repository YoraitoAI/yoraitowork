import { z } from "zod";

import {
  concentration,
  concentrationInputSchema,
  concentrationOutputSchema,
  qualityOfEarnings,
  qualityOfEarningsInputSchema,
  qualityOfEarningsOutputSchema,
  ratioAnalysis,
  ratioAnalysisInputSchema,
  ratioAnalysisOutputSchema,
  synergy,
  synergyInputSchema,
  synergyOutputSchema,
  trend,
  trendInputSchema,
  trendOutputSchema,
  valuation,
  valuationInputSchema,
  valuationOutputSchema,
  workingCapital,
  workingCapitalInputSchema,
  workingCapitalOutputSchema,
} from "../analysis";
import { defineFinanceTool } from "./registry";

export const ratioAnalysisTool = defineFinanceTool({
  name: "finance.analysis.ratios",
  title: "Financial ratio analysis",
  description:
    "Calculate liquidity, profitability, leverage, and efficiency ratios from one or more periods of financial data. Deterministic; no model arithmetic.",
  category: "calculation",
  sideEffect: "read",
  inputSchema: ratioAnalysisInputSchema,
  outputSchema: ratioAnalysisOutputSchema,
  async run(input) {
    return ratioAnalysis(input.periods);
  },
});

export const workingCapitalTool = defineFinanceTool({
  name: "finance.analysis.working_capital",
  title: "Working capital and cash conversion",
  description:
    "Calculate DSO, DIO, DPO, the cash conversion cycle, net working capital, and optimization opportunities. The day-based measures assume the revenue and cost figures cover a year (365 days); if they cover a month or a quarter, pass period_days (30, 90) so the days are right.",
  category: "calculation",
  sideEffect: "read",
  inputSchema: workingCapitalInputSchema,
  outputSchema: workingCapitalOutputSchema,
  async run(input) {
    return workingCapital(input);
  },
});

export const qualityOfEarningsTool = defineFinanceTool({
  name: "finance.analysis.quality_of_earnings",
  title: "Quality of earnings",
  description:
    "Measure cash conversion, accrual ratio, quality score, rating, and flags. Deterministic.",
  category: "calculation",
  sideEffect: "read",
  inputSchema: qualityOfEarningsInputSchema,
  outputSchema: qualityOfEarningsOutputSchema,
  async run(input) {
    return qualityOfEarnings(input);
  },
});

export const valuationTool = defineFinanceTool({
  name: "finance.analysis.valuation",
  title: "Valuation",
  description:
    "DCF and trading-multiple valuation with enterprise/equity value, midpoint, and assumptions. Deterministic formulas, not LLM estimates.",
  category: "calculation",
  sideEffect: "read",
  inputSchema: valuationInputSchema,
  outputSchema: valuationOutputSchema,
  async run(input) {
    return valuation(input);
  },
});

export const concentrationTool = defineFinanceTool({
  name: "finance.analysis.concentration",
  title: "Customer or vendor concentration",
  description:
    "Calculate HHI, top-1/3/5/10 concentration, and concentration-risk flags for customers or vendors.",
  category: "calculation",
  sideEffect: "read",
  inputSchema: concentrationInputSchema,
  outputSchema: concentrationOutputSchema,
  async run(input) {
    return concentration(input);
  },
});

export const synergyTool = defineFinanceTool({
  name: "finance.analysis.synergy",
  title: "M&A synergy model",
  description:
    "Model revenue and cost synergies, one-time costs, ramp, NPV, and payback. Deterministic.",
  category: "calculation",
  sideEffect: "read",
  inputSchema: synergyInputSchema,
  outputSchema: synergyOutputSchema,
  async run(input) {
    return synergy(input);
  },
});

export const trendTool = defineFinanceTool({
  name: "finance.analysis.trend",
  title: "Trend analysis",
  description:
    "Calculate period-over-period absolute and percentage change for a time series.",
  category: "calculation",
  sideEffect: "read",
  inputSchema: trendInputSchema,
  outputSchema: trendOutputSchema,
  async run(input) {
    return trend(input);
  },
});

export const analysisTools = [
  ratioAnalysisTool,
  workingCapitalTool,
  qualityOfEarningsTool,
  valuationTool,
  concentrationTool,
  synergyTool,
  trendTool,
];
