import { FinanceToolRegistry } from "./registry";
import { statementParseTool } from "./statement-tool";
import { bankRecMatchTool } from "./bank-rec-tool";
import { calculationReceiptTool } from "./calc-tool";
import { localModelChatTool, localModelProbeTool } from "./local-model-tool";
import { analysisTools } from "./analysis-tools";
import { quickBooksTools } from "./quickbooks-tools";
import { createRecipeTools } from "./recipe-tools";
import { journalTools } from "./journal-tools";

export function createFinanceToolRegistry(): FinanceToolRegistry {
  const registry = new FinanceToolRegistry();
  registry.register(statementParseTool);
  registry.register(bankRecMatchTool);
  registry.register(calculationReceiptTool);
  registry.register(localModelProbeTool);
  registry.register(localModelChatTool);
  for (const tool of analysisTools) registry.register(tool);
  for (const tool of quickBooksTools) registry.register(tool);
  for (const tool of createRecipeTools(registry)) registry.register(tool);
  for (const tool of journalTools) registry.register(tool);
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
