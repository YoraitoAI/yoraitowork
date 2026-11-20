import type { WorkbookModel } from "./formula";
import type { CalculationEngine } from "./receipt";

export type CalcScenarioKind = "match" | "stale" | "missing";

export type CalcScenario = {
  id: string;
  title: string;
  description: string;
  workbook: WorkbookModel;
  sheet: string;
  target: string;
  engine: CalculationEngine;
  createdAt: string;
};

export const CALC_ROWS = [
  { ref: "4", code: "1000", name: "Cash at bank", debitRef: "D4", creditRef: "E4" },
  { ref: "5", code: "1100", name: "Accounts receivable", debitRef: "D5", creditRef: "E5" },
  { ref: "6", code: "2000", name: "Accrued liabilities", debitRef: "D6", creditRef: "E6" },
  { ref: "7", code: "3000", name: "Share capital", debitRef: "D7", creditRef: "E7" },
  { ref: "8", code: "4000", name: "Revenue", debitRef: "D8", creditRef: "E8" },
] as const;

function createWorkbook(kind: CalcScenarioKind): WorkbookModel {
  const cachedDebit = kind === "stale" ? 1_200_000 : kind === "missing" ? undefined : 1_240_500;
  return {
    id: "wb_example_2026_09",
    name: "Example Co September trial balance",
    sheets: [
      {
        name: "TB",
        cells: {
          D4: { ref: "D4", value: 1_000_000 },
          E4: { ref: "E4", value: 0 },
          D5: { ref: "D5", value: 240_500 },
          E5: { ref: "E5", value: 0 },
          D6: { ref: "D6", value: 0 },
          E6: { ref: "E6", value: 184_900 },
          D7: { ref: "D7", value: 0 },
          E7: { ref: "E7", value: 500_000 },
          D8: { ref: "D8", value: 0 },
          E8: { ref: "E8", value: 555_600 },
          D9: { ref: "D9", formula: "SUM(D4:D8)", value: cachedDebit },
          E9: { ref: "E9", formula: "SUM(E4:E8)", value: 1_240_500 },
        },
      },
    ],
  };
}

export function createCalcScenario(
  kind: CalcScenarioKind = "match",
  engine: CalculationEngine = "builtin",
): CalcScenario {
  return {
    id: `calc-scenario-${kind}`,
    title:
      kind === "match"
        ? "Matched calculation"
        : kind === "stale"
          ? "Stale cached total"
          : "Missing cached total",
    description:
      kind === "match"
        ? "The cached total and the recalculated total agree."
        : kind === "stale"
          ? "The workbook was saved with an old total; recalculation exposes it."
          : "The workbook has no cached value, so the receipt cannot certify it.",
    workbook: createWorkbook(kind),
    sheet: "TB",
    target: "D9",
    engine,
    createdAt: "2026-10-14T09:30:00.000Z",
  };
}
