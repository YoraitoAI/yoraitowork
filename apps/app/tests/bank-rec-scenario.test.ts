import { describe, expect, test } from "bun:test";

import { createBankRecScenario, scenarioToDelimited } from "../src/finance/bank-rec/scenario";

describe("bank-rec scenario factory", () => {
  test("clean scenario is deterministic and self-consistent", () => {
    const first = createBankRecScenario("clean");
    const second = createBankRecScenario("clean");
    expect(first.bank.rows).toEqual(second.bank.rows);
    expect(first.expected.matched).toBe(8);
    expect(first.bank.rows).toHaveLength(8);
    expect(first.ledger.rows).toHaveLength(8);
  });

  test("serializes to CSV and TSV", () => {
    const scenario = createBankRecScenario("clean");
    expect(scenarioToDelimited(scenario, "bank").split("\n")).toHaveLength(9);
    expect(scenarioToDelimited(scenario, "bank", "\t").split("\n")[0]).toContain("\t");
  });

  test("covers every failure kind with an expected count", () => {
    expect(createBankRecScenario("timing").expected.exceptions.timing_difference).toBe(1);
    expect(createBankRecScenario("duplicate").expected.exceptions.duplicate_bank).toBe(1);
    expect(createBankRecScenario("amount_mismatch").expected.exceptions.amount_mismatch).toBe(1);
    expect(createBankRecScenario("ambiguous").expected.exceptions.ambiguous).toBe(1);
  });

  test("does not share nested rows between scenarios", () => {
    const first = createBankRecScenario("clean");
    const second = createBankRecScenario("clean");
    first.bank.rows[0]![1] = "mutated";
    expect(second.bank.rows[0]![1]).not.toBe("mutated");
  });
});
