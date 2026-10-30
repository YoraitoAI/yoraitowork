import { describe, expect, test } from "bun:test";

import {
  buildCalculationReceipt,
  verifyCalculationReceipt,
} from "../src/finance/calc/receipt";
import { createCalcScenario } from "../src/finance/calc/scenario";

describe("buildCalculationReceipt", () => {
  test("certifies a matched total with sources and a stable hash", async () => {
    const scenario = createCalcScenario("match");
    const receipt = await buildCalculationReceipt(scenario.workbook, "TB", "D9", {
      engine: "builtin",
      createdAt: scenario.createdAt,
    });

    expect(receipt.formula).toBe("=SUM(D4:D8)");
    expect(receipt.cachedValue).toBe(1_240_500);
    expect(receipt.recalculatedValue).toBe(1_240_500);
    expect(receipt.difference).toBe(0);
    expect(receipt.status).toBe("match");
    expect(receipt.sourceCells).toEqual(["D4", "D5", "D6", "D7", "D8"]);
    expect(receipt.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(receipt.id.startsWith("calc_")).toBe(true);
  });

  test("exposes a stale cached total as a mismatch", async () => {
    const scenario = createCalcScenario("stale");
    const receipt = await buildCalculationReceipt(scenario.workbook, "TB", "D9", {
      createdAt: scenario.createdAt,
    });
    expect(receipt.status).toBe("mismatch");
    expect(receipt.cachedValue).toBe(1_200_000);
    expect(receipt.recalculatedValue).toBe(1_240_500);
    expect(receipt.difference).toBe(40_500);
  });

  test("marks a missing cached value rather than guessing", async () => {
    const scenario = createCalcScenario("missing");
    const receipt = await buildCalculationReceipt(scenario.workbook, "TB", "D9", {
      createdAt: scenario.createdAt,
    });
    expect(receipt.status).toBe("missing");
    expect(receipt.cachedValue).toBeNull();
    expect(receipt.difference).toBeNull();
  });

  test("hash is stable for the same workbook, cell, engine, and time", async () => {
    const scenario = createCalcScenario("match");
    const first = await buildCalculationReceipt(scenario.workbook, "TB", "D9", {
      createdAt: scenario.createdAt,
    });
    const second = await buildCalculationReceipt(scenario.workbook, "TB", "D9", {
      createdAt: scenario.createdAt,
    });
    expect(first.hash).toBe(second.hash);
  });

  test("verifies a receipt against the same workbook", async () => {
    const scenario = createCalcScenario("match");
    const receipt = await buildCalculationReceipt(scenario.workbook, "TB", "D9", {
      createdAt: scenario.createdAt,
    });
    const verified = await verifyCalculationReceipt(receipt, scenario.workbook);
    expect(verified.ok).toBe(true);
    expect(verified.reason).toBe("match");
  });
});
