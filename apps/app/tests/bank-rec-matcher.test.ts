import { describe, expect, test } from "bun:test";

import { runBankReconciliation } from "../src/finance/bank-rec/matcher";
import { parseDelimited, parseStatement } from "../src/finance/bank-rec/parse";
import {
  createBankRecScenario,
  scenarioToDelimited,
  type BankRecScenarioKind,
} from "../src/finance/bank-rec/scenario";
import type { BankRecTxn } from "../src/finance/bank-rec/types";

const txn = (overrides: Partial<BankRecTxn> & Pick<BankRecTxn, "id" | "date" | "description" | "amount">): BankRecTxn => ({
  reference: "",
  account: "",
  raw: [],
  ...overrides,
});

async function runKind(kind: BankRecScenarioKind) {
  const scenario = createBankRecScenario(kind);
  const bank = parseStatement("bank", scenario.bank, scenario.settings);
  const ledger = parseStatement("ledger", scenario.ledger, scenario.settings);
  return { scenario, bank, ledger, run: await runBankReconciliation(bank.rows, ledger.rows, scenario.settings, { createdAt: scenario.createdAt }) };
}

describe("bank reconciliation matcher", () => {
  test("matches a clean one-to-one statement", async () => {
    const { run } = await runKind("clean");
    expect(run.matches).toHaveLength(8);
    expect(run.exceptions).toHaveLength(0);
    expect(run.stats.autoMatchRate).toBe(1);
    expect(run.matches[0]?.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  test("does not use the same ledger entry twice", async () => {
    const bank = [
      txn({ id: "b1", date: "2026-09-01", description: "ACME", amount: 100 }),
      txn({ id: "b2", date: "2026-09-01", description: "ACME", amount: 100 }),
    ];
    const ledger = [txn({ id: "l1", date: "2026-09-01", description: "ACME", amount: 100 })];
    const run = await runBankReconciliation(bank, ledger);
    expect(run.matches).toHaveLength(1);
    expect(run.exceptions.some((exception) => exception.kind === "duplicate_bank")).toBe(true);
  });

  test("matches within the date window and exposes timing differences", async () => {
    const clean = await runKind("clean");
    expect(clean.run.matches.every((match) => match.dateDelta <= 3)).toBe(true);

    const timing = await runKind("timing");
    expect(timing.run.matches).toHaveLength(7);
    expect(timing.run.exceptions.filter((exception) => exception.kind === "timing_difference")).toHaveLength(1);
  });

  test("flags duplicates", async () => {
    const { run } = await runKind("duplicate");
    expect(run.stats.duplicateCount).toBe(1);
    expect(run.exceptions.some((exception) => exception.kind === "duplicate_bank")).toBe(true);
  });

  test("flags an amount mismatch instead of silently matching", async () => {
    const { run } = await runKind("amount_mismatch");
    expect(run.matches).toHaveLength(7);
    expect(run.stats.amountMismatchCount).toBe(1);
    const exception = run.exceptions.find((item) => item.kind === "amount_mismatch");
    expect(exception?.bank?.amount).toBe(125000);
    expect(exception?.ledger?.amount).toBe(124500);
  });

  test("flags an ambiguous match rather than guessing", async () => {
    const { run } = await runKind("ambiguous");
    expect(run.matches).toHaveLength(7);
    expect(run.stats.ambiguousCount).toBe(1);
    expect(run.exceptions.find((item) => item.kind === "ambiguous")?.candidates.length).toBeGreaterThan(1);
  });

  test("works with DMY, ₹, withdrawal/deposit, and signed amount formats", async () => {
    for (const kind of ["dmy", "amount_column", "tsv"] as const) {
      const scenario = createBankRecScenario(kind);
      const bankTable =
        kind === "tsv"
          ? parseDelimited(scenarioToDelimited(scenario, "bank", "\t"), "\t")
          : scenario.bank;
      const ledgerTable =
        kind === "tsv"
          ? parseDelimited(scenarioToDelimited(scenario, "ledger", "\t"), "\t")
          : scenario.ledger;
      const bank = parseStatement("bank", bankTable, scenario.settings);
      const ledger = parseStatement("ledger", ledgerTable, scenario.settings);
      const run = await runBankReconciliation(bank.rows, ledger.rows, scenario.settings, {
        createdAt: scenario.createdAt,
      });
      expect(run.matches).toHaveLength(8);
      expect(run.exceptions).toHaveLength(0);
    }
  });

  test("is deterministic for the same inputs", async () => {
    const first = await runKind("clean");
    const second = await runKind("clean");
    expect(first.run.hash).toBe(second.run.hash);
    expect(first.run.matches.map((match) => match.hash)).toEqual(
      second.run.matches.map((match) => match.hash),
    );
  });

  test("normalizes UPI/NEFT noise in narration", async () => {
    const bank = [txn({ id: "b1", date: "2026-09-01", description: "UPI/ACME LTD/INV1001", amount: 5000 })];
    const ledger = [txn({ id: "l1", date: "2026-09-01", description: "ACME LTD", amount: 5000 })];
    const run = await runBankReconciliation(bank, ledger);
    expect(run.matches).toHaveLength(1);
  });
});
