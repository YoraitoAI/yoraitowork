import { z } from "zod";

import { freezeRecipe, MemoryRecipeCache, runRecipe } from "../recipes";
import { recipeInputsSchema, recipeRunResultSchema, recipeSchema } from "../recipes/schema";
import { defineFinanceTool, type FinanceToolRegistry } from "./registry";

export function createRecipeTools(registry: FinanceToolRegistry) {
  const cache = new MemoryRecipeCache();

  const runRecipeTool = defineFinanceTool({
    name: "finance.recipe.run",
    title: "Run a finance recipe",
    description:
      "Run a frozen read-only finance recipe with new inputs. Reuses cached step results for identical inputs; otherwise replays the same steps. Pauses on shape drift or a changed frozen hash.",
    category: "calculation",
    sideEffect: "read",
    inputSchema: z.object({ recipe: recipeSchema, inputs: recipeInputsSchema }),
    outputSchema: recipeRunResultSchema,
    async run(input) {
      return runRecipe(input.recipe, input.inputs, { cache, tools: registry });
    },
  });

  const freezeRecipeTool = defineFinanceTool({
    name: "finance.recipe.freeze",
    title: "Freeze a finance recipe",
    description: "Compute and attach the content hash that makes a finance recipe replayable. Read-only.",
    category: "calculation",
    sideEffect: "read",
    inputSchema: z.object({ recipe: recipeSchema }),
    outputSchema: recipeSchema,
    async run(input) {
      return freezeRecipe(input.recipe);
    },
  });

  return [runRecipeTool, freezeRecipeTool];
}
