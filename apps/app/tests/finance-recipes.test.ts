import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";

import { financeTools } from "../src/finance/tools";
import { freezeRecipe, hashRecipe, MemoryRecipeCache, runRecipe, type Recipe } from "../src/finance/recipes";

const fixture = (name: string) => readFileSync(resolve(import.meta.dir, "../test-fixtures/bank-rec", name), "utf8");
const bank = fixture("bank-hdfc-sep-2026.csv");
const ledger = fixture("gl-qbo-sep-2026.csv");
const shape = {
  bankFile: ["Date", "Description", "Debit", "Credit"],
  ledgerFile: ["Date", "Description", "Debit", "Credit"],
};

function recipe(): Recipe {
  return {
    schemaVersion: 1,
    id: "bank-rec",
    name: "Monthly bank reconciliation",
    version: 1,
    createdAt: "2026-10-31T00:00:00.000Z",
    inputSlots: [
      { name: "bankFile", label: "Bank statement", shape: shape.bankFile },
      { name: "ledgerFile", label: "General ledger", shape: shape.ledgerFile },
    ],
    steps: [
      { id: "bank", tool: "finance.statement.parse", input: { kind: "bank", format: "csv", content: "{{bankFile}}" } },
      { id: "ledger", tool: "finance.statement.parse", input: { kind: "ledger", format: "csv", content: "{{ledgerFile}}" } },
      { id: "match", tool: "finance.bank_rec.match", input: { bank: "{{bank.rows}}", ledger: "{{ledger.rows}}" } },
    ],
  };
}

describe("recipe replay", () => {
  test("plans, caches, replays, and detects drift", async () => {
    const frozen = await freezeRecipe(recipe());
    const cache = new MemoryRecipeCache();
    let calls = 0;
    const call = async (name: string, input: unknown) => {
      calls += 1;
      return financeTools.call(name, input);
    };

    const first = await runRecipe(frozen, { bankFile: bank, ledgerFile: ledger, __shape: shape }, { cache, call, tools: financeTools });
    expect(first.status).toBe("ok");
    expect(first.mode).toBe("plan");
    expect(first.steps.map((step) => step.mode)).toEqual(["executed", "executed", "executed"]);
    expect((first.output as { stats: { matched: number; exceptionCount: number } }).stats).toMatchObject({ matched: 21, exceptionCount: 6 });
    expect(calls).toBe(3);

    calls = 0;
    const second = await runRecipe(frozen, { bankFile: bank, ledgerFile: ledger, __shape: shape }, { cache, call, tools: financeTools });
    expect(second.status).toBe("ok");
    expect(second.mode).toBe("cached");
    expect(second.steps.map((step) => step.mode)).toEqual(["cached", "cached", "cached"]);
    expect(calls).toBe(0);
    expect(second.output).toEqual(first.output);
    expect(second.manifest?.runHash).toBe(first.manifest?.runHash);

    const changedBank = bank.replace("MONAHAN AND SONS", "MONAHAN AND SONS LTD");
    const third = await runRecipe(frozen, { bankFile: changedBank, ledgerFile: ledger, __shape: shape }, { cache, call, tools: financeTools });
    expect(third.status).toBe("ok");
    expect(third.mode).toBe("plan");
    expect(calls).toBeGreaterThan(0);

    const drifted = await runRecipe(frozen, {
      bankFile: bank,
      ledgerFile: ledger,
      __shape: { bankFile: ["Date", "Narration", "Withdrawal", "Deposit"], ledgerFile: shape.ledgerFile },
    }, { cache, call, tools: financeTools });
    expect(drifted.status).toBe("paused");
    expect(drifted.paused?.reason).toBe("shape_drift");
    expect(drifted.paused?.actual).toEqual(["Date", "Deposit", "Narration", "Withdrawal"]);
  });

  test("pauses when a frozen recipe changes", async () => {
    const frozen = await freezeRecipe(recipe());
    const changed = { ...frozen, steps: [...frozen.steps, { id: "extra", tool: "finance.analysis.trend", input: {} }] };
    const result = await runRecipe(changed, { bankFile: bank, ledgerFile: ledger, __shape: shape }, { tools: financeTools });
    expect(result.status).toBe("paused");
    expect(result.paused?.reason).toBe("frozen_hash_mismatch");
    expect(await hashRecipe(frozen)).not.toBe(await hashRecipe(changed));
  });

  test("pauses when a required input is missing", async () => {
    const frozen = await freezeRecipe(recipe());
    const result = await runRecipe(frozen, { bankFile: bank }, { tools: financeTools });
    expect(result.status).toBe("paused");
    expect(result.paused?.reason).toBe("missing_input");
  });
});
