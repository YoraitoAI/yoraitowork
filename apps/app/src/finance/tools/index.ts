import { FinanceToolRegistry } from "./registry";
import { statementParseTool } from "./statement-tool";
import { bankRecMatchTool } from "./bank-rec-tool";
import { calculationReceiptTool } from "./calc-tool";
import { localModelChatTool, localModelProbeTool } from "./local-model-tool";
import { analysisTools } from "./analysis-tools";
import { quickBooksTools } from "./quickbooks-tools";
import { createRecipeTools } from "./recipe-tools";
import { journalTools } from "./journal-tools";
import { quickBooksJournalTools } from "./quickbooks-journal-tools";
import { cloudTools } from "./cloud-tools";

import { MemoryRecipeStore } from "../recipes/memory-store";
import type { RecipeStore } from "../recipes/types";

export function createFinanceToolRegistry(options: { recipeStore?: RecipeStore } = {}): FinanceToolRegistry {
  const registry = new FinanceToolRegistry();
  const recipeStore = options.recipeStore ?? new MemoryRecipeStore();
  registry.register(statementParseTool);
  registry.register(bankRecMatchTool);
  registry.register(calculationReceiptTool);
  registry.register(localModelProbeTool);
  registry.register(localModelChatTool);
  for (const tool of analysisTools) registry.register(tool);
  for (const tool of quickBooksTools) registry.register(tool);
  for (const tool of createRecipeTools(registry, recipeStore)) registry.register(tool);
  for (const tool of journalTools) registry.register(tool);
  for (const tool of quickBooksJournalTools) registry.register(tool);
  for (const tool of cloudTools) registry.register(tool);
  return registry;
}

export const financeTools = createFinanceToolRegistry();
export {
  FinanceToolRegistry,
  defineFinanceTool,
  type FinanceTool,
  type FinanceToolDescriptor,
  type FinanceToolSideEffect,
  type McpToolDescriptor,
} from "./registry";
