import { z } from "zod";

import type { RecipeStore } from "../recipes/types";

import { freezeRecipe, MemoryRecipeCache, runRecipe } from "../recipes";
import { recipeInputsSchema, recipeRunResultSchema, recipeSchema } from "../recipes/schema";
import { defineFinanceTool, type FinanceToolRegistry } from "./registry";

export function createRecipeTools(registry: FinanceToolRegistry, store: RecipeStore) {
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

  const saveRecipeTool = defineFinanceTool({
    name: "finance.recipe.save",
    title: "Save a finance recipe",
    description: "Save a versioned finance recipe to the recipe library. Read-only with respect to the books.",
    category: "calculation",
    sideEffect: "read",
    inputSchema: z.object({ recipe: recipeSchema }),
    outputSchema: recipeSchema,
    async run(input) {
      return store.save(input.recipe);
    },
  });

  const listRecipesTool = defineFinanceTool({
    name: "finance.recipe.list",
    title: "List finance recipes",
    description: "List the latest version of every saved finance recipe.",
    category: "calculation",
    sideEffect: "read",
    inputSchema: z.object({}),
    outputSchema: z.array(recipeSchema),
    async run() {
      return store.list();
    },
  });

  const getRecipeTool = defineFinanceTool({
    name: "finance.recipe.get",
    title: "Get a finance recipe",
    description: "Read a saved finance recipe by id and optional version.",
    category: "calculation",
    sideEffect: "read",
    inputSchema: z.object({ id: z.string().min(1), version: z.number().int().positive().optional() }),
    outputSchema: recipeSchema.nullable(),
    async run(input) {
      return store.get(input.id, input.version);
    },
  });

  const runStoredRecipeTool = defineFinanceTool({
    name: "finance.recipe.run_stored",
    title: "Run a saved finance recipe",
    description: "Load a saved frozen recipe and run it with new inputs. Cached replay or plan replay, with drift pausing.",
    category: "calculation",
    sideEffect: "read",
    inputSchema: z.object({
      id: z.string().min(1),
      version: z.number().int().positive().optional(),
      inputs: recipeInputsSchema,
    }),
    outputSchema: recipeRunResultSchema,
    async run(input) {
      const recipe = await store.get(input.id, input.version);
      if (!recipe) throw new Error(`Unknown recipe: ${input.id}`);
      return runRecipe(recipe, input.inputs, { cache, tools: registry });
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

  return [runRecipeTool, freezeRecipeTool, saveRecipeTool, listRecipesTool, getRecipeTool, runStoredRecipeTool];
}
