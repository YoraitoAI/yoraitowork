import { describe, expect, test } from "bun:test";

import { CALC_ROWS, createCalcScenario } from "../src/finance/calc/scenario";

describe("createCalcScenario", () => {
  test("provides a balanced match scenario", () => {
    const scenario = createCalcScenario("match");
    expect(scenario.target).toBe("D9");
    expect(scenario.workbook.sheets[0]?.cells.D9?.value).toBe(1_240_500);
    expect(CALC_ROWS).toHaveLength(5);
  });

  test("stale and missing scenarios differ only in the cached total", () => {
    const match = createCalcScenario("match");
    const stale = createCalcScenario("stale");
    const missing = createCalcScenario("missing");
    expect(match.workbook.sheets[0]?.cells.D9?.formula).toBe("SUM(D4:D8)");
    expect(stale.workbook.sheets[0]?.cells.D9?.value).toBe(1_200_000);
    expect(missing.workbook.sheets[0]?.cells.D9?.value).toBeUndefined();
  });

  test("does not share workbook objects between calls", () => {
    const first = createCalcScenario("match");
    const second = createCalcScenario("match");
    first.workbook.name = "mutated";
    expect(second.workbook.name).toBe("Example Co September trial balance");
  });
});
