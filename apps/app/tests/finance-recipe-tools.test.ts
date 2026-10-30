import { describe, expect, test } from "bun:test";

import { financeTools } from "../src/finance/tools";
import type { Recipe } from "../src/finance/recipes";

const recipe: Recipe = {
  schemaVersion: 1,
  id: "concentration-tool",
  name: "Customer concentration",
  version: 1,
  createdAt: "2026-10-31T00:00:00.000Z",
  inputSlots: [],
  steps: [{
    id: "concentration",
    tool: "finance.analysis.concentration",
    input: { entities: [{ name: "A", value: 80 }, { name: "B", value: 20 }] },
  }],
};

describe("recipe tools", () => {
  test("freezes and runs a recipe through the registry", async () => {
    const frozen = await financeTools.call("finance.recipe.freeze", { recipe }) as Recipe;
    expect(frozen.frozenHash).toHaveLength(64);
    const first = await financeTools.call("finance.recipe.run", { recipe: frozen, inputs: {} }) as { status: string; mode: string; output: { hhi: number } };
    expect(first.status).toBe("ok");
    expect(first.mode).toBe("plan");
    expect(first.output.hhi).toBe(6800);
    const second = await financeTools.call("finance.recipe.run", { recipe: frozen, inputs: {} }) as { mode: string };
    expect(second.mode).toBe("cached");
  });

  test("refuses a write or network step before the approval rail", async () => {
    const unsafe = await financeTools.call("finance.recipe.freeze", {
      recipe: {
        ...recipe,
        id: "unsafe",
        steps: [{ id: "chat", tool: "finance.local_model.chat", input: { messages: [] } }],
      },
    }) as Recipe;
    const result = await financeTools.call("finance.recipe.run", { recipe: unsafe, inputs: {} }) as { status: string; error: string };
    expect(result.status).toBe("failed");
    expect(result.error).toContain("read-only");
  });
});
