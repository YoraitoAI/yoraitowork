import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";

import { freezeRecipe, recordRecipe, runRecipe, validateRecipe } from "../src/finance/recipes";
import { financeTools } from "../src/finance/tools";

const fixture = (name: string) => readFileSync(resolve(import.meta.dir, "../test-fixtures/bank-rec", name), "utf8");
const bank = fixture("bank-hdfc-sep-2026.csv");
const ledger = fixture("gl-qbo-sep-2026.csv");

function recorded() {
  return recordRecipe({
    id: "recorded-bank-rec",
    name: "Recorded bank reconciliation",
    createdAt: "2026-10-31T00:00:00.000Z",
    inputSlots: [
      { name: "bankFile", label: "Bank statement", shape: ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Chq/Ref No."] },
      { name: "ledgerFile", label: "General ledger", shape: ["Date", "Description", "Debit", "Credit"] },
    ],
    calls: [
      { id: "bank", tool: "finance.statement.parse", input: { kind: "bank", format: "csv", content: bank } },
      { id: "ledger", tool: "finance.statement.parse", input: { kind: "ledger", format: "csv", content: ledger } },
      { id: "match", tool: "finance.bank_rec.match", input: { bank: "{{bank.rows}}", ledger: "{{ledger.rows}}" } },
    ],
    bindings: [
      { slot: "bankFile", stepId: "bank", path: "content" },
      { slot: "ledgerFile", stepId: "ledger", path: "content" },
    ],
  });
}

describe("recipe recorder and validator", () => {
  test("turns a successful tool sequence into a runnable recipe", async () => {
    const recipe = recorded();
    expect(recipe.steps[0]?.input.content).toBe("{{bankFile}}");
    expect(JSON.stringify(recipe)).not.toContain("MONAHAN AND SONS");
    const validation = await validateRecipe(recipe, financeTools.get.bind(financeTools));
    expect(validation).toMatchObject({ ok: true, errors: [] });

    const frozen = await freezeRecipe(recipe);
    const run = await runRecipe(frozen, { bankFile: bank, ledgerFile: ledger }, { tools: financeTools });
    expect(run.status).toBe("ok");
    expect((run.output as { stats: { matched: number } }).stats.matched).toBe(21);
  });

  test("rejects unknown tools, write steps, bad bindings, and forward references", async () => {
    const recipe = recorded();
    const broken = {
      ...recipe,
      steps: [
        { id: "bank", tool: "finance.not_real", input: { content: "{{ledgerFile}}" } },
        { id: "ledger", tool: "finance.local_model.chat", input: { messages: [] } },
        { id: "match", tool: "finance.analysis.trend", input: { series: "{{match.changes}}" } },
      ],
    };
    const validation = await validateRecipe(broken, financeTools.get.bind(financeTools));
    expect(validation.ok).toBe(false);
    expect(validation.errors.join(" ")).toContain("Unknown tool: finance.not_real");
    expect(validation.errors.join(" ")).toContain("read-only");
    expect(validation.errors.join(" ")).toContain("runs later");

    expect(() => recordRecipe({
      ...recipe,
      bindings: [{ slot: "missing", stepId: "bank", path: "content" }],
    })).toThrow("unknown input slot");
  });

  test("fails a mutated frozen recipe at validation", async () => {
    const frozen = await freezeRecipe(recorded());
    const changed = { ...frozen, name: "Changed after freeze" };
    const validation = await validateRecipe(changed, financeTools.get.bind(financeTools));
    expect(validation.ok).toBe(false);
    expect(validation.errors.join(" ")).toContain("Frozen hash");
  });
});
