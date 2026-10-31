import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

function sidecarCommand() {
  const configured = process.env.YORAITO_FINANCE_MCP_COMMAND?.trim();
  if (configured) {
    const parts = JSON.parse(configured);
    if (Array.isArray(parts) && parts.every((part) => typeof part === "string") && parts[0]) {
      return { command: parts[0], args: [parts[1] ?? ""].filter(Boolean), env: { ...process.env } };
    }
  }
  const server = process.env.YORAITO_FINANCE_MCP_SERVER?.trim()
    || path.join(process.resourcesPath, "finance-mcp", "server.mjs");
  return {
    command: process.execPath,
    args: [server],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  };
}

function financeEnv() {
  const root = app.getPath("userData");
  return {
    YORAITO_FLOW_DIR: process.env.YORAITO_FLOW_DIR ?? path.join(root, "finance", "flows"),
    YORAITO_RUN_DIR: process.env.YORAITO_RUN_DIR ?? path.join(root, "finance", "runs"),
    YORAITO_RUN_STATE_DIR: process.env.YORAITO_RUN_STATE_DIR ?? path.join(root, "finance", "run-states"),
    YORAITO_APPROVAL_DIR: process.env.YORAITO_APPROVAL_DIR ?? path.join(root, "finance", "approvals"),
    YORAITO_JOURNAL_APPROVAL_DIR: process.env.YORAITO_JOURNAL_APPROVAL_DIR ?? path.join(root, "finance", "journal-approvals"),
    YORAITO_LEDGER_PATH: process.env.YORAITO_LEDGER_PATH ?? path.join(root, "finance", "ledger.jsonl"),
  };
}

async function call(tool, args = {}) {
  const command = sidecarCommand();
  const transport = new StdioClientTransport({
    command: command.command,
    args: command.args,
    env: { ...command.env, ...financeEnv() },
    stderr: "pipe",
  });
  const client = new Client({ name: "yoraito-workbench", version: "1.0.0" });
  try {
    await client.connect(transport);
    const result = await client.callTool({ name: tool, arguments: args });
    if (result.isError) throw new Error(result.content?.map((entry) => entry.type === "text" ? entry.text : "").join("\n") || `${tool} failed`);
    const text = result.content?.find((entry) => entry.type === "text")?.text ?? "null";
    return JSON.parse(text);
  } finally {
    await client.close().catch(() => undefined);
  }
}

export function financeFlowList() {
  return call("finance_flow_list");
}

export function financeFlowRuns(flowId) {
  return call("finance_flow_runs", flowId ? { flowId } : {});
}

export function financeFlowApprovals(runId) {
  return call("finance_flow_approvals", runId ? { runId } : {});
}

export function financeFlowApprove(approvalId, approver) {
  return call("finance_flow_approve", { approvalId, approver });
}

export function financeFlowResume(runId, approvalId) {
  return call("finance_flow_resume", { runId, approvalId });
}

export function financeLocalActor() {
  return { username: os.userInfo().username };
}
