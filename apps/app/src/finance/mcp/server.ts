import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { join } from "node:path";
import { z } from "zod";

import { createFinanceToolRegistry } from "../tools";
import { FileFlowApprovalStore, FileFlowDraftStore, FileFlowLedger, FileFlowReplayStore, FileFlowRunStateStore, FileFlowRunStore, FileFlowStore } from "../flows";
import { FileApprovalStore } from "../approvals/file-store";
import { FileSourceSyncStore } from "../sources";

const SERVER = { name: "yoraito-finance", version: "0.1.0" } as const;

/**
 * The same registry the UI, flows, and copilot use, exposed as MCP tools.
 * Read tools are safe by default; write tools must carry a propose/approve label.
 */
export function createFinanceMcpServer(): McpServer {
  const server = new McpServer(SERVER);
  const flowDir = process.env.YORAITO_FLOW_DIR?.trim();
  const runDir = process.env.YORAITO_RUN_DIR?.trim();
  const stateDir = process.env.YORAITO_RUN_STATE_DIR?.trim();
  const approvalDir = process.env.YORAITO_APPROVAL_DIR?.trim();
  const journalApprovalDir = process.env.YORAITO_JOURNAL_APPROVAL_DIR?.trim();
  const ledgerPath = process.env.YORAITO_LEDGER_PATH?.trim();
  const replayDir = process.env.YORAITO_REPLAY_DIR?.trim();
  const draftDir = process.env.YORAITO_DRAFT_DIR?.trim();
  const sourceDir = process.env.YORAITO_SOURCE_DIR?.trim();
  const sourceCacheDir = process.env.YORAITO_SOURCE_CACHE_DIR?.trim();
  const financeTools = createFinanceToolRegistry({
    flowStore: flowDir ? new FileFlowStore(flowDir) : undefined,
    flowRunStore: runDir ? new FileFlowRunStore(runDir) : undefined,
    flowRunStateStore: stateDir ? new FileFlowRunStateStore(stateDir) : undefined,
    flowApprovalStore: approvalDir ? new FileFlowApprovalStore(approvalDir) : undefined,
    journalApprovalStore: journalApprovalDir ? new FileApprovalStore(journalApprovalDir) : undefined,
    flowLedger: ledgerPath ? new FileFlowLedger(ledgerPath) : undefined,
    flowReplayStore: replayDir ? new FileFlowReplayStore(replayDir) : undefined,
    flowDraftStore: draftDir ? new FileFlowDraftStore(draftDir) : undefined,
    sourceSyncStore: sourceDir ? new FileSourceSyncStore(sourceDir) : undefined,
    sourceCacheDir,
  });
  const modelSurface = process.env.YORAITO_MODEL_SURFACE?.trim();
  const descriptors = modelSurface === "flow"
    ? financeTools.list().filter((descriptor) => descriptor.exposure === "flow")
    : modelSurface === "flow-analysis"
      ? financeTools.list().filter((descriptor) => descriptor.exposure === "flow" || descriptor.name.startsWith("finance.analysis."))
      : financeTools.modelFacingTools();
  // Tests and demos that play the human reviewer can ask for specific internal tools by name. A model is never
  // given this variable: the launcher sets it only for scripted runs.
  const extra = (process.env.YORAITO_EXTRA_TOOLS ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  const chosen: Array<{ name: string; description: string }> = descriptors.map(({ name, description }) => ({ name, description }));
  for (const name of extra) {
    const tool = financeTools.get(name);
    if (tool && !chosen.some((entry) => entry.name === name)) chosen.push({ name: tool.name, description: tool.description });
  }
  for (const descriptor of chosen) {
    const tool = financeTools.get(descriptor.name);
    if (!tool) continue;
    const inputSchema = tool.inputSchema instanceof z.ZodObject ? tool.inputSchema.shape : {};
    // MCP tool names are projected to the portable [A-Za-z0-9_-] alphabet.
    // Dots stay the registry's internal identity; the UI maps projected names
    // back with financeToolName().
    const mcpName = descriptor.name.replace(/[^a-zA-Z0-9_-]/g, "_");
    server.registerTool(
      mcpName,
      { description: descriptor.description, inputSchema },
      async (args: unknown) => {
        try {
          const result = await financeTools.call(descriptor.name, args);
          return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
        } catch (error) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: error instanceof Error ? error.message : "Finance tool failed." }],
          };
        }
      },
    );
  }
  return server;
}

// Launchers set YORAITO_FINANCE_MCP_STDIO=1 so a renamed bundle still starts;
// the file-name match keeps direct `node server.mjs` runs working.
const runAsStdioServer = typeof process !== "undefined" && (
  process.env.YORAITO_FINANCE_MCP_STDIO === "1"
  || Boolean(process.argv[1] && /(?:^|[\\/])server\.(?:ts|mjs|js)$/.test(process.argv[1]))
);

if (runAsStdioServer) {
  const server = createFinanceMcpServer();
  await server.connect(new StdioServerTransport());
}
