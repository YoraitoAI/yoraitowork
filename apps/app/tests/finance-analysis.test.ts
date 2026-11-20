import { describe, expect, test } from "bun:test";

import {
  concentration,
  qualityOfEarnings,
  ratioAnalysis,
  synergy,
  trend,
  valuation,
  workingCapital,
} from "../src/finance/analysis";
import { financeTools } from "../src/finance/tools";

const period = {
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

describe("finance analysis", () => {
  test("inputs that were not given are listed, not passed off as zeros", () => {
    const result = ratioAnalysis({ Q1: { revenue: 100, net_income: 10 } });
    expect(result.missing_inputs?.Q1).toContain("total_assets");
    expect(result.missing_inputs?.Q1).not.toContain("revenue");
    expect(result.insights.join(" ")).toContain("Q1: not given");
  });

  test("a period with every input given has no missing_inputs", () => {
    const full = Object.fromEntries(["current_assets", "current_liabilities", "inventory", "cash", "revenue", "gross_profit", "operating_income", "net_income", "total_assets", "total_equity", "total_debt", "interest_expense", "accounts_receivable", "accounts_payable", "cogs"].map((k) => [k, 1]));
    expect(ratioAnalysis({ P: full }).missing_inputs).toBeUndefined();
  });

  test("ratios are deterministic", () => {
    const result = ratioAnalysis({ FY26: period });
    expect(result.periods.FY26?.current_ratio).toBe(2);
    expect(result.periods.FY26?.gross_margin).toBe(40);
    expect(result.periods.FY26?.net_margin).toBe(10);
    expect(result.periods.FY26?.debt_to_equity).toBe(0.5);
  });

  test("the day-based measures follow the number of days the figures cover", () => {
    const month = { revenue: 100_000, cogs: 60_000, accounts_receivable: 20_000, inventory: 15_000, accounts_payable: 10_000 };
    const yearly = workingCapital(month);
    const monthly = workingCapital({ ...month, period_days: 30 });
    expect(yearly.dso).toBe(73);
    expect(monthly.dso).toBe(6);
    expect(monthly.dpo).toBe(5);
    expect(monthly.dio).toBe(8);
    // Nothing else changes with the period: only the day counts do.
    expect(monthly.net_working_capital).toBe(yearly.net_working_capital);
    expect(ratioAnalysis({ M: { ...month, period_days: 30 } }).periods.M?.receivable_days).toBe(6);
    expect(ratioAnalysis({ Y: month }).periods.Y?.receivable_days).toBe(73);
  });

  test("working capital exposes DSO, DIO, DPO, and CCC", () => {
    const result = workingCapital(period);
    expect(result.dso).toBe(44);
    expect(result.dio).toBe(49);
    expect(result.dpo).toBe(43);
    expect(result.cash_conversion_cycle).toBe(50);
    expect(result.net_working_capital).toBe(130_000);
  });

  test("quality of earnings flags low cash conversion", () => {
    const result = qualityOfEarnings(period);
    expect(result.cash_conversion).toBe(0.6);
    expect(result.quality_rating).toBe("medium");
    expect(result.flags.some((flag) => flag.issue === "low_cash_conversion")).toBe(true);
  });

  test("valuation returns DCF and multiples", () => {
    const result = valuation(period);
    expect(result.valuations.dcf?.enterprise_value).toBeGreaterThan(0);
    expect(result.valuations.multiples?.ev_from_ebitda).toBe(1_760_000);
    expect(result.summary.equity_mid).toBeGreaterThan(0);
  });

  test("concentration calculates HHI and top shares", () => {
    const result = concentration({
      entityType: "customer",
      entities: [
        { name: "A", value: 50 },
        { name: "B", value: 30 },
        { name: "C", value: 20 },
      ],
    });
    expect(result.top_1).toBe(50);
    expect(result.top_3).toBe(100);
    expect(result.hhi).toBe(3_800);
    expect(result.flags.length).toBeGreaterThan(0);
  });

  test("synergy model has NPV and payback", () => {
    const result = synergy({
      revenueSynergies: { crossSell: 100 },
      costSynergies: { procurement: 200 },
      oneTimeCosts: 50,
      discountRate: 0.1,
    });
    expect(result.total_annual_synergy).toBe(300);
    expect(result.npv).toBeGreaterThan(0);
    expect(result.payback_years).toBe(1);
  });

  test("trend reports period changes", () => {
    const result = trend({
      series: [
        { period: "2024", value: 100 },
        { period: "2025", value: 120 },
        { period: "2026", value: 150 },
      ],
      analysisType: "yoy",
    });
    expect(result.changes[0]?.change_pct).toBe(20);
    expect(result.total_change_pct).toBe(50);
  });
});

describe("analysis tools", () => {
  test("are registered and callable through financeTools", async () => {
    const names = financeTools.list().map((tool) => tool.name);
    expect(names).toContain("finance.analysis.ratios");
    expect(names).toContain("finance.analysis.working_capital");
    expect(names).toContain("finance.analysis.valuation");
    expect(names).toContain("finance.analysis.concentration");
    const result = (await financeTools.call("finance.analysis.working_capital", period)) as {
      cash_conversion_cycle: number;
    };
    expect(result.cash_conversion_cycle).toBe(50);
  });

  test("reject invalid input", async () => {
    await expect(financeTools.call("finance.analysis.valuation", {})).rejects.toThrow();
  });
});
