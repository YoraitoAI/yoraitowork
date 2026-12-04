import { FinanceToolRegistry } from "./registry";
import { analysisTools } from "./analysis-tools";
import { quickBooksTools } from "./quickbooks-tools";
import { createJournalTools } from "./journal-tools";
import { createQuickBooksJournalTools } from "./quickbooks-journal-tools";
import { createQuickBooksCategorizeTools } from "./quickbooks-categorize-tools";
import { cloudTools } from "./cloud-tools";
import { payrollTools } from "./payroll-tools";
import { bankFeedTools } from "./bank-feed-tools";
import { taxTools } from "./tax-tools";
import { connectorHealthTools } from "./connector-health-tools";
import { createCaptureTools } from "./capture-tools";
import { createOperationRunTools } from "./operation-run-tools";
import { createCapabilityTools } from "./capability-tools";
import { tallyTools } from "./tally-tools";
import { createSourceTools } from "../operations/source";
import type { SourceSyncStore } from "../sources";
import { artifactOperations, browserOperations, decisionOperations, documentOperations, billOfEntryOperations, layoutFormOperations, landedCostOperations, allocationOperations, stockVoucherOperations, documentOcrTools, sqlOperations, tableOperations, workbookTemplateOperations, reportOperations, statementOperations, checkOperations, shellOperations, computerOperations, humanOperations, dataSnapshotOperations, dataParquetOperations, duckdbQueryOperations, dataContractOperations, dataIngestOperations, dataRecordsOperations } from "../operations";
import { createFlowTools, type FlowApprovalStore, type FlowDraftStore, type FlowLedger, type FlowReplayStore, type FlowRunStateStore, type FlowRunStore, type FlowStore } from "../flows";
import type { ApprovalStoreLike } from "../approvals";

export function createFinanceToolRegistry(options: {
  flowStore?: FlowStore;
  flowRunStore?: FlowRunStore;
  flowRunStateStore?: FlowRunStateStore;
  flowApprovalStore?: FlowApprovalStore;
  journalApprovalStore?: ApprovalStoreLike;
  flowLedger?: FlowLedger;
  flowReplayStore?: FlowReplayStore;
  flowDraftStore?: FlowDraftStore;
  sourceSyncStore?: SourceSyncStore;
  sourceCacheDir?: string;
} = {}): FinanceToolRegistry {
  const registry = new FinanceToolRegistry();
  for (const operation of [...tableOperations, ...artifactOperations, ...sqlOperations, ...documentOperations, ...billOfEntryOperations, ...layoutFormOperations, ...landedCostOperations, ...allocationOperations, ...stockVoucherOperations, ...documentOcrTools, ...decisionOperations, ...browserOperations, ...workbookTemplateOperations, ...reportOperations, ...statementOperations, ...checkOperations, ...shellOperations, ...computerOperations, ...humanOperations, ...dataSnapshotOperations, ...dataParquetOperations, ...duckdbQueryOperations, ...dataContractOperations, ...dataIngestOperations, ...dataRecordsOperations]) registry.register(operation);
  for (const tool of analysisTools) registry.register(tool);
  for (const tool of quickBooksTools) registry.register(tool);
  for (const tool of createFlowTools(registry, {
    flowStore: options.flowStore,
    runStore: options.flowRunStore,
    stateStore: options.flowRunStateStore,
    approvals: options.flowApprovalStore,
    ledger: options.flowLedger,
    replay: options.flowReplayStore,
    draftStore: options.flowDraftStore,
  })) registry.register(tool);
  for (const tool of createJournalTools(options.journalApprovalStore)) registry.register(tool);
  for (const tool of createQuickBooksJournalTools(options.journalApprovalStore)) registry.register(tool);
  for (const tool of createQuickBooksCategorizeTools(options.journalApprovalStore)) registry.register(tool);
  for (const tool of cloudTools) registry.register(tool);
  for (const tool of payrollTools) registry.register(tool);
  for (const tool of bankFeedTools) registry.register(tool);
  for (const tool of taxTools) registry.register(tool);
  for (const tool of connectorHealthTools) registry.register(tool);
  for (const tool of tallyTools) registry.register(tool);
  for (const tool of createCaptureTools(registry, options.flowDraftStore)) registry.register(tool);
  for (const tool of createOperationRunTools(registry)) registry.register(tool);
  for (const tool of createSourceTools(registry, { store: options.sourceSyncStore, cacheDir: options.sourceCacheDir })) registry.register(tool);
  for (const tool of createCapabilityTools(registry)) registry.register(tool);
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
