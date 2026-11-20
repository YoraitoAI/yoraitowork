import { z } from "zod";

export const financialPeriodSchema = z.object({
  revenue: z.number().optional(),
  cogs: z.number().optional(),
  gross_profit: z.number().optional(),
  operating_income: z.number().optional(),
  net_income: z.number().optional(),
  total_assets: z.number().optional(),
  total_equity: z.number().optional(),
  current_assets: z.number().optional(),
  current_liabilities: z.number().optional(),
  inventory: z.number().optional(),
  cash: z.number().optional(),
  total_debt: z.number().optional(),
  ebit: z.number().optional(),
  interest_expense: z.number().optional(),
  accounts_receivable: z.number().optional(),
  accounts_payable: z.number().optional(),
  operating_cash_flow: z.number().optional(),
  ebitda: z.number().optional(),
  /** How many days the revenue and cost figures cover: 365 for a year (the default), 30 for a month, 90 for a quarter. The day-based measures (DSO, DIO, DPO) scale with it. */
  period_days: z.number().int().positive().optional(),
  free_cash_flow: z.number().optional(),
  net_debt: z.number().optional(),
  growth_rate: z.number().optional(),
  wacc: z.number().optional(),
  discount_rate: z.number().optional(),
  terminal_growth: z.number().optional(),
  ev_ebitda_multiple: z.number().optional(),
  ev_revenue_multiple: z.number().optional(),
  pe_multiple: z.number().optional(),
});

export type FinancialPeriod = z.infer<typeof financialPeriodSchema>;

export const ratioAnalysisInputSchema = z.object({
  periods: z.record(z.string(), financialPeriodSchema),
});

export const ratioAnalysisOutputSchema = z.object({
  periods: z.record(z.string(), z.record(z.string(), z.number())),
  /** Per period, the inputs the ratios read that were not given. Absent when every input was given. */
  missing_inputs: z.record(z.string(), z.array(z.string())).optional(),
  insights: z.array(z.string()),
});

export const workingCapitalInputSchema = financialPeriodSchema.extend({
  revenue: z.number(),
  cogs: z.number(),
});

export const workingCapitalOutputSchema = z.object({
  cash_conversion_cycle: z.number(),
  dso: z.number(),
  dio: z.number(),
  dpo: z.number(),
  net_working_capital: z.number(),
  nwc_to_revenue: z.number(),
  optimization: z.array(z.object({
    area: z.string(),
    issue: z.string(),
    target: z.number().optional(),
    potential_release: z.number().optional(),
    description: z.string().optional(),
  })),
  insights: z.array(z.string()),
});

export const qualityOfEarningsInputSchema = financialPeriodSchema.extend({
  net_income: z.number(),
  operating_cash_flow: z.number().optional(),
  cfo: z.number().optional(),
  total_assets: z.number(),
});

export const qualityOfEarningsOutputSchema = z.object({
  cash_conversion: z.number(),
  accrual_ratio: z.number(),
  quality_score: z.number(),
  quality_rating: z.enum(["high", "medium", "low"]),
  flags: z.array(z.object({
    severity: z.enum(["high", "medium", "low"]),
    issue: z.string(),
    detail: z.string(),
  })),
  insights: z.array(z.string()),
});

export const valuationInputSchema = financialPeriodSchema.extend({
  ebitda: z.number(),
  revenue: z.number(),
  net_income: z.number(),
  method: z.enum(["all", "dcf", "multiples"]).optional(),
});

export const valuationOutputSchema = z.object({
  valuations: z.record(z.string(), z.record(z.string(), z.number())),
  summary: z.object({
    ev_low: z.number().optional(),
    ev_mid: z.number().optional(),
    ev_high: z.number().optional(),
    equity_mid: z.number(),
  }),
  insights: z.array(z.string()),
});

export const concentrationInputSchema = z.object({
  entityType: z.enum(["customer", "vendor"]).default("customer"),
  entities: z.array(z.object({
    name: z.string(),
    value: z.number(),
  })).min(1),
});

export const concentrationOutputSchema = z.object({
  hhi: z.number(),
  hhi_interpretation: z.string(),
  top_1: z.number(),
  top_3: z.number(),
  top_5: z.number(),
  top_10: z.number(),
  entity_count: z.number(),
  top_entities: z.array(z.object({ name: z.string(), value: z.number(), share_pct: z.number() })),
  flags: z.array(z.object({ severity: z.string(), issue: z.string(), detail: z.string() })),
  insights: z.array(z.string()),
});

export const synergyInputSchema = z.object({
  revenueSynergies: z.record(z.string(), z.number()).default({}),
  costSynergies: z.record(z.string(), z.number()).default({}),
  oneTimeCosts: z.number().default(0),
  discountRate: z.number().default(0.1),
});

export const synergyOutputSchema = z.object({
  revenue_synergies: z.number(),
  cost_synergies: z.number(),
  total_annual_synergy: z.number(),
  one_time_costs: z.number(),
  npv: z.number(),
  payback_years: z.number().nullable(),
  timeline: z.array(z.object({ year: z.number(), synergy: z.number(), cumulative: z.number(), pv: z.number() })),
  insights: z.array(z.string()),
});

export const trendInputSchema = z.object({
  series: z.array(z.object({ period: z.string(), value: z.number() })).min(2),
  analysisType: z.enum(["yoy", "qoq", "mom"]).default("yoy"),
});

export const trendOutputSchema = z.object({
  changes: z.array(z.object({ period: z.string(), prior: z.number(), value: z.number(), change: z.number(), change_pct: z.number() })),
  total_change_pct: z.number(),
  insights: z.array(z.string()),
});

export type RatioAnalysisInput = z.infer<typeof ratioAnalysisInputSchema>;
export type WorkingCapitalInput = z.infer<typeof workingCapitalInputSchema>;
export type QualityOfEarningsInput = z.infer<typeof qualityOfEarningsInputSchema>;
export type ValuationInput = z.infer<typeof valuationInputSchema>;
export type ConcentrationInput = z.infer<typeof concentrationInputSchema>;
export type SynergyInput = z.infer<typeof synergyInputSchema>;
export type TrendInput = z.infer<typeof trendInputSchema>;
