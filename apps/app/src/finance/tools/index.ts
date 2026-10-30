import { FinanceToolRegistry } from "./registry";
import { statementParseTool } from "./statement-tool";
import { bankRecMatchTool } from "./bank-rec-tool";
import { calculationReceiptTool } from "./calc-tool";
import { localModelChatTool, localModelProbeTool } from "./local-model-tool";

export function createFinanceToolRegistry(): FinanceToolRegistry {
  const registry = new FinanceToolRegistry();
  registry.register(statementParseTool);
  registry.register(bankRecMatchTool);
  registry.register(calculationReceiptTool);
  registry.register(localModelProbeTool);
  registry.register(localModelChatTool);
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
