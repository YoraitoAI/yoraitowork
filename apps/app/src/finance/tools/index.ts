import { FinanceToolRegistry } from "./registry";
import { statementParseTool } from "./statement-tool";
import { bankRecMatchTool } from "./bank-rec-tool";
import { calculationReceiptTool } from "./calc-tool";
import { localModelChatTool, localModelProbeTool } from "./local-model-tool";
import { analysisTools } from "./analysis-tools";
import { quickBooksTools } from "./quickbooks-tools";
import { createRecipeTools } from "./recipe-tools";
import { createJournalTools } from "./journal-tools";
import { createQuickBooksJournalTools } from "./quickbooks-journal-tools";
import { cloudTools } from "./cloud-tools";
import { artifactOperations, documentOperations, sqlOperations, tableOperations } from "../operations";
import { createFlowTools, type FlowApprovalStore, type FlowLedger, type FlowRunStateStore, type FlowRunStore, type FlowStore } from "../flows";
import type { ApprovalStoreLike } from "../approvals";

import { MemoryRecipeStore } from "../recipes/memory-store";
import type { RecipeStore } from "../recipes/types";

export function createFinanceToolRegistry(options: {
  recipeStore?: RecipeStore;
  flowStore?: FlowStore;
  flowRunStore?: FlowRunStore;
  flowRunStateStore?: FlowRunStateStore;
  flowApprovalStore?: FlowApprovalStore;
  journalApprovalStore?: ApprovalStoreLike;
  flowLedger?: FlowLedger;
} = {}): FinanceToolRegistry {
  const registry = new FinanceToolRegistry();
  const recipeStore = options.recipeStore ?? new MemoryRecipeStore();
  for (const operation of [...tableOperations, ...artifactOperations, ...sqlOperations, ...documentOperations]) registry.register(operation);
  registry.register(statementParseTool);
  registry.register(bankRecMatchTool);
  registry.register(calculationReceiptTool);
  registry.register(localModelProbeTool);
  registry.register(localModelChatTool);
  for (const tool of analysisTools) registry.register(tool);
  for (const tool of quickBooksTools) registry.register(tool);
  for (const tool of createRecipeTools(registry, recipeStore)) registry.register(tool);
  for (const tool of createFlowTools(registry, {
    flowStore: options.flowStore,
    runStore: options.flowRunStore,
    stateStore: options.flowRunStateStore,
    approvals: options.flowApprovalStore,
    ledger: options.flowLedger,
  })) registry.register(tool);
  for (const tool of createJournalTools(options.journalApprovalStore)) registry.register(tool);
  for (const tool of createQuickBooksJournalTools(options.journalApprovalStore)) registry.register(tool);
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
