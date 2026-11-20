import type {
  ConcentrationInput,
  FinancialPeriod,
  QualityOfEarningsInput,
  TrendInput,
  ValuationInput,
  WorkingCapitalInput,
} from "./types";

function safe(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function round(value: number, digits = 2): number {
  return Math.round(safe(value) * 10 ** digits) / 10 ** digits;
}

/** The inputs the ratios read. A ratio whose inputs are absent comes out as 0, so absent inputs are listed rather than left looking like real zeros. */
const RATIO_INPUTS = ["current_assets", "current_liabilities", "inventory", "cash", "revenue", "gross_profit", "operating_income", "net_income", "total_assets", "total_equity", "total_debt", "interest_expense", "accounts_receivable", "accounts_payable", "cogs"] as const;

export function ratioAnalysis(periods: Record<string, FinancialPeriod>) {
  const result: Record<string, Record<string, number>> = {};
  const missingInputs: Record<string, string[]> = {};
  for (const [name, period] of Object.entries(periods)) {
    const missing = RATIO_INPUTS.filter((key) => period[key] === undefined);
    if (missing.length) missingInputs[name] = [...missing];
    const currentAssets = period.current_assets ?? 0;
    const currentLiabilities = period.current_liabilities ?? 0;
    const inventory = period.inventory ?? 0;
    const cash = period.cash ?? 0;
    const revenue = period.revenue ?? 0;
    const grossProfit = period.gross_profit ?? 0;
    const operatingIncome = period.operating_income ?? 0;
    const netIncome = period.net_income ?? 0;
    const totalAssets = period.total_assets ?? 0;
    const totalEquity = period.total_equity ?? 0;
    const totalDebt = period.total_debt ?? 0;
    const ebit = period.ebit ?? operatingIncome;
    const interest = period.interest_expense ?? 0;
    const receivables = period.accounts_receivable ?? 0;
    const days = period.period_days ?? 365;
    const payables = period.accounts_payable ?? 0;
    const cogs = period.cogs ?? 0;

    result[name] = {
      current_ratio: round(currentLiabilities ? currentAssets / currentLiabilities : 0),
      quick_ratio: round(currentLiabilities ? (currentAssets - inventory) / currentLiabilities : 0),
      cash_ratio: round(currentLiabilities ? cash / currentLiabilities : 0),
      gross_margin: round(revenue ? (grossProfit / revenue) * 100 : 0, 1),
      operating_margin: round(revenue ? (operatingIncome / revenue) * 100 : 0, 1),
      net_margin: round(revenue ? (netIncome / revenue) * 100 : 0, 1),
      roa: round(totalAssets ? (netIncome / totalAssets) * 100 : 0, 1),
      roe: round(totalEquity ? (netIncome / totalEquity) * 100 : 0, 1),
      debt_to_equity: round(totalEquity ? totalDebt / totalEquity : 0),
      debt_to_assets: round(totalAssets ? totalDebt / totalAssets : 0),
      interest_coverage: round(interest ? ebit / interest : 0),
      asset_turnover: round(totalAssets ? revenue / totalAssets : 0),
      inventory_days: round(cogs ? (inventory / cogs) * days : 0, 0),
      receivable_days: round(revenue ? (receivables / revenue) * days : 0, 0),
      payable_days: round(cogs ? (payables / cogs) * days : 0, 0),
    };
  }
  const insights = ["Ratios calculated across liquidity, profitability, leverage, and efficiency."];
  for (const [name, missing] of Object.entries(missingInputs)) insights.push(`${name}: not given ${missing.join(", ")}; ratios that need them show 0, not a measured value.`);
  return { periods: result, insights, ...(Object.keys(missingInputs).length ? { missing_inputs: missingInputs } : {}) };
}

export function workingCapital(input: WorkingCapitalInput) {
  const inventory = input.inventory ?? 0;
  const receivables = input.accounts_receivable ?? 0;
  const payables = input.accounts_payable ?? 0;
  const revenue = input.revenue;
  const cogs = input.cogs;
  const days = input.period_days ?? 365;
  const dio = cogs ? (inventory / cogs) * days : 0;
  const dso = revenue ? (receivables / revenue) * days : 0;
  const dpo = cogs ? (payables / cogs) * days : 0;
  const ccc = dio + dso - dpo;
  const nwc = inventory + receivables - payables;
  const optimization: { area: string; issue: string; target?: number; potential_release?: number; description?: string }[] = [];
  if (dio > 60) {
    optimization.push({
      area: "inventory",
      issue: `High inventory days (${round(dio, 0)})`,
      target: 45,
      potential_release: round(inventory * (1 - 45 / dio)),
    });
  }
  if (dso > 45) {
    optimization.push({
      area: "receivables",
      issue: `High DSO (${round(dso, 0)} days)`,
      target: 30,
      potential_release: round(receivables * (1 - 30 / dso)),
    });
  }
  if (dpo < 30) {
    optimization.push({ area: "payables", issue: `Low DPO (${round(dpo, 0)} days)`, target: 45, description: "Consider extending payment terms." });
  }
  return {
    cash_conversion_cycle: round(ccc, 0),
    dso: round(dso, 0),
    dio: round(dio, 0),
    dpo: round(dpo, 0),
    net_working_capital: round(nwc),
    nwc_to_revenue: round(revenue ? (nwc / revenue) * 100 : 0, 1),
    optimization,
    insights: [
      `Cash conversion cycle: ${round(ccc, 0)} days.`,
      `DSO ${round(dso, 0)}, DIO ${round(dio, 0)}, DPO ${round(dpo, 0)}.`,
      `${optimization.length} working-capital opportunities.`,
    ],
  };
}

export function qualityOfEarnings(input: QualityOfEarningsInput) {
  const netIncome = input.net_income;
  const cfo = input.operating_cash_flow ?? input.cfo ?? 0;
  const totalAssets = input.total_assets;
  const cashConversion = netIncome ? cfo / netIncome : 0;
  const accrualRatio = totalAssets ? (netIncome - cfo) / totalAssets : 0;
  const flags: { severity: "high" | "medium" | "low"; issue: string; detail: string }[] = [];
  if (cashConversion < 0.8) {
    flags.push({ severity: "high", issue: "low_cash_conversion", detail: `Cash conversion ${Math.round(cashConversion * 100)}% below 80%.` });
  }
  if (accrualRatio > 0.1) {
    flags.push({ severity: "medium", issue: "high_accruals", detail: `Accrual ratio ${round(accrualRatio * 100, 1)}% above 10%.` });
  }
  let score = 100;
  score -= Math.max(0, (1 - cashConversion) * 50);
  score -= Math.max(0, accrualRatio * 200);
  score -= flags.length * 10;
  score = Math.max(0, Math.min(100, Math.round(score)));
  const rating = score >= 80 ? "high" : score >= 60 ? "medium" : "low";
  return {
    cash_conversion: round(cashConversion),
    accrual_ratio: round(accrualRatio, 4),
    quality_score: score,
    quality_rating: rating as "high" | "medium" | "low",
    flags,
    insights: [`Earnings quality: ${rating} (${score}/100).`, `${flags.length} quality flags.`],
  };
}

export function valuation(input: ValuationInput) {
  const ebitda = input.ebitda;
  const revenue = input.revenue;
  const netIncome = input.net_income;
  const fcf = input.free_cash_flow ?? ebitda * 0.6;
  const growth = input.growth_rate ?? 0.05;
  const wacc = input.wacc ?? input.discount_rate ?? 0.1;
  const terminalGrowth = input.terminal_growth ?? 0.02;
  const netDebt = input.net_debt ?? 0;
  const method = input.method ?? "all";
  const valuations: Record<string, Record<string, number>> = {};

  if (method === "dcf" || method === "all") {
    if (wacc <= terminalGrowth) throw new Error("WACC must exceed terminal growth.");
    let current = fcf;
    let pvFcf = 0;
    const projections: { year: number; fcf: number; pv: number }[] = [];
    for (let year = 1; year <= 5; year += 1) {
      current *= 1 + growth;
      const pv = current / (1 + wacc) ** year;
      projections.push({ year, fcf: round(current), pv: round(pv) });
      pvFcf += pv;
    }
    const terminalValue = (current * (1 + terminalGrowth)) / (wacc - terminalGrowth);
    const pvTerminal = terminalValue / (1 + wacc) ** 5;
    valuations.dcf = {
      enterprise_value: round(pvFcf + pvTerminal),
      equity_value: round(pvFcf + pvTerminal - netDebt),
      terminal_value_pv: round(pvTerminal),
      wacc,
      terminal_growth: terminalGrowth,
      pv_fcf: round(pvFcf),
    };
  }

  if (method === "multiples" || method === "all") {
    valuations.multiples = {
      ev_from_ebitda: round(ebitda * (input.ev_ebitda_multiple ?? 10)),
      ev_from_revenue: round(revenue * (input.ev_revenue_multiple ?? 2)),
      equity_from_pe: round(netIncome * (input.pe_multiple ?? 15)),
      ebitda_multiple: input.ev_ebitda_multiple ?? 10,
      revenue_multiple: input.ev_revenue_multiple ?? 2,
      pe_multiple: input.pe_multiple ?? 15,
    };
  }

  const evs = Object.values(valuations)
    .map((value) => value.enterprise_value)
    .filter((value): value is number => typeof value === "number");
  const summary = evs.length
    ? {
        ev_low: Math.min(...evs),
        ev_mid: round(evs.reduce((sum, value) => sum + value, 0) / evs.length),
        ev_high: Math.max(...evs),
        equity_mid: round(evs.reduce((sum, value) => sum + value, 0) / evs.length - netDebt),
      }
    : { equity_mid: 0 };
  return {
    valuations,
    summary,
    insights: [`Enterprise value range: ${summary.ev_low ?? 0} – ${summary.ev_high ?? 0}.`, `Implied equity midpoint: ${summary.equity_mid}.`],
  };
}

export function concentration(input: ConcentrationInput) {
  const total = input.entities.reduce((sum, entity) => sum + entity.value, 0);
  if (total === 0) throw new Error("Total concentration value is zero.");
  const shares = input.entities
    .map((entity) => ({ name: entity.name, value: entity.value, share_pct: round((entity.value / total) * 100) }))
    .sort((a, b) => b.share_pct - a.share_pct);
  const hhi = round(shares.reduce((sum, entity) => sum + (entity.share_pct / 100) ** 2, 0) * 10_000, 0);
  const top = (count: number) => round(shares.slice(0, count).reduce((sum, entity) => sum + entity.share_pct, 0));
  const flags = [];
  if (shares[0] && shares[0].share_pct > 20) {
    flags.push({ severity: "high", issue: `${input.entityType}_concentration`, detail: `Top ${input.entityType} is ${shares[0].share_pct}% of value.` });
  }
  if (top(3) > 50) {
    flags.push({ severity: "high", issue: "top_3_concentration", detail: `Top 3 are ${top(3)}% of value.` });
  }
  if (hhi > 2500) {
    flags.push({ severity: "medium", issue: "high_hhi", detail: `HHI ${hhi} indicates high concentration.` });
  }
  return {
    hhi,
    hhi_interpretation: hhi < 1500 ? "competitive" : hhi < 2500 ? "moderately concentrated" : "highly concentrated",
    top_1: top(1),
    top_3: top(3),
    top_5: top(5),
    top_10: top(10),
    entity_count: shares.length,
    top_entities: shares.slice(0, 10),
    flags,
    insights: [`HHI ${hhi}: ${hhi < 1500 ? "competitive" : hhi < 2500 ? "moderately concentrated" : "highly concentrated"}.`],
  };
}

export function synergy(input: { revenueSynergies: Record<string, number>; costSynergies: Record<string, number>; oneTimeCosts: number; discountRate: number }) {
  const revenue = Object.values(input.revenueSynergies).reduce((sum, value) => sum + value, 0);
  const cost = Object.values(input.costSynergies).reduce((sum, value) => sum + value, 0);
  const annual = revenue + cost;
  const ramp = [0.25, 0.75, 1, 1, 1];
  let cumulative = 0;
  let npv = -input.oneTimeCosts;
  const timeline = ramp.map((pct, index) => {
    const year = index + 1;
    const value = annual * pct;
    cumulative += value;
    const pv = value / (1 + input.discountRate) ** year;
    npv += pv;
    return { year, synergy: round(value), cumulative: round(cumulative), pv: round(pv) };
  });
  let payback: number | null = null;
  let running = -input.oneTimeCosts;
  for (const entry of timeline) {
    running += entry.synergy;
    if (running >= 0 && payback === null) payback = entry.year;
  }
  return {
    revenue_synergies: round(revenue),
    cost_synergies: round(cost),
    total_annual_synergy: round(annual),
    one_time_costs: round(input.oneTimeCosts),
    npv: round(npv),
    payback_years: payback,
    timeline,
    insights: [`Annual synergies ${annual}.`, `NPV ${round(npv)}.`, payback ? `Payback in ${payback} years.` : "Payback beyond five years."],
  };
}

export function trend(input: TrendInput) {
  const changes = [];
  for (let index = 1; index < input.series.length; index += 1) {
    const prior = input.series[index - 1]!.value;
    const value = input.series[index]!.value;
    const change = value - prior;
    changes.push({
      period: input.series[index]!.period,
      prior,
      value,
      change: round(change),
      change_pct: round(prior ? (change / prior) * 100 : 0, 1),
    });
  }
  const first = input.series[0]!.value;
  const last = input.series[input.series.length - 1]!.value;
  return {
    changes,
    total_change_pct: round(first ? ((last - first) / first) * 100 : 0, 1),
    insights: [`${input.analysisType.toUpperCase()} change across ${changes.length} periods.`],
  };
}
