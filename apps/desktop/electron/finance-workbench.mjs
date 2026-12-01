import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { app, shell } from "electron";
import { financeConnectorEnv, financeConnectorSave, financeConnectorValues } from "./finance-connectors.mjs";
import { applyTokenHandoff, createTokenHandoff } from "./finance-token-handoff.mjs";
import { financeClientEnv } from "./finance-client-context.mjs";
import { duckdbRuntimeEnv } from "./finance-duckdb-runtime.mjs";
import { financeActorEnv, financeLocalActor as readLocalActor, signActorDecision } from "./finance-actor.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

function sidecarCommand() {
  const configured = process.env.YORAITO_FINANCE_MCP_COMMAND?.trim();
  if (configured) {
    const parts = JSON.parse(configured);
    if (Array.isArray(parts) && parts.every((part) => typeof part === "string") && parts[0]) {
      return { command: parts[0], args: parts.slice(1).filter(Boolean), env: { ...process.env } };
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

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function sha256(value) {
  return createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
}

async function financeEnv(clientId) {
  return financeClientEnv(clientId);
}

/**
 * The largest reply a finance server call may send. A flow run's reply carries every step's rows: a 45-step month of
 * a big client is about 20 MB, and the MCP SDK's 10 MB default closed the connection on it ("Connection closed").
 * The web version uses the same limit (apps/server/src/finance-web.ts).
 */
export const FINANCE_CALL_MAX_BYTES = 512 * 1024 * 1024;
/** How long one call may take. A month of a big client takes minutes; the SDK's default is 60 seconds. */
export const FINANCE_CALL_TIMEOUT_MS = 30 * 60_000;

async function call(tool, args = {}, clientId, extraEnv = {}) {
  const command = sidecarCommand();
  const serverPath = process.env.YORAITO_FINANCE_MCP_SERVER?.trim()
    || path.join(process.resourcesPath, "finance-mcp", "server.mjs");
  const env = {
    ...(await financeEnv(clientId)),
    ...duckdbRuntimeEnv(serverPath),
  };
  // A provider that replaces its refresh token when used (QuickBooks) hands the new one back through here.
  const handoff = createTokenHandoff(path.dirname(env.YORAITO_CONNECTOR_FILE ?? path.join(app.getPath("userData"), "finance", "connectors.enc")));
  const transport = new StdioClientTransport({
    command: command.command,
    args: command.args,
    env: { ...command.env, ...env, YORAITO_FINANCE_MCP_STDIO: "1", ...(await financeConnectorEnv(env.YORAITO_CONNECTOR_FILE)), ...(await financeActorEnv()), YORAITO_MODEL_SURFACE: "workbench", ...handoff.env, ...extraEnv },
    stderr: "pipe",
    maxBufferSize: FINANCE_CALL_MAX_BYTES,
  });
  // Read what the server writes to stderr: a pipe nobody reads fills up and stops the server. The end of it says why
  // a call failed.
  let said = "";
  transport.stderr?.on("data", (chunk) => { said = (said + String(chunk)).slice(-4000); });
  const client = new Client({ name: "yoraito-workbench", version: "1.0.0" });
  let failure;
  try {
    await client.connect(transport);
    const result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: FINANCE_CALL_TIMEOUT_MS });
    const content = Array.isArray(result.content) ? result.content : [];
    if (result.isError) throw new Error(content.map((entry) => entry.type === "text" ? entry.text : "").join("\n") || `${tool} failed`);
    const text = content.find((entry) => entry.type === "text")?.text ?? "null";
    return JSON.parse(text);
  } catch (error) {
    const tail = said.trim();
    failure = tail && error instanceof Error && !error.message.includes(tail)
      ? new Error(`${error.message}\nThe finance server said: ${tail.slice(-1500)}`)
      : error;
    throw failure;
  } finally {
    await client.close().catch(() => undefined);
    // Saved even when the call failed: the provider has already thrown the old token away. A failure to save is shown
    // unless the call had already failed, in which case the call's own error stays the one reported.
    try {
      await applyTokenHandoff(await handoff.collect(), { save: financeConnectorSave, values: financeConnectorValues });
    } catch (saveError) {
      if (failure === undefined) throw saveError;
      console.error("[yoraito] Could not save a replaced connector token:", saveError);
    }
  }
}

export function financeFlowList() {
  return call("finance_flow_list");
}

export function financeCapabilityList(query = {}) {
  return call("finance_capability_list", query);
}

export function financeSourceList() {
  return call("source_list");
}

export function financeSourceSync(input) {
  return call("source_sync", input);
}

export function financeDecisionList() {
  return call("decision_list");
}

export function financeDecisionRecord(id, decision, actor) {
  return call("decision_record", { id, decision, actor });
}

export function financeFlowDrafts() {
  return call("finance_flow_drafts");
}

export function financeFlowDraft(flow) {
  return call("finance_flow_draft", { flow });
}

export function financeFlowLocalDraft(input) {
  return call("finance_flow_local_draft", input);
}

export function financeFlowCapture(input) {
  return call("finance_flow_capture_session", input);
}

export function financeFlowFreeze(flow, approvalId) {
  return call("finance_flow_freeze", { flow, ...(approvalId ? { approvalId } : {}) });
}

export function financeFlowRunStored(id, inputs = {}, clientId) {
  return call("finance_flow_run_stored", { id, inputs }, clientId);
}

export function financeFlowRuns(flowId) {
  return call("finance_flow_runs", flowId ? { flowId } : {});
}

export function financeFlowEvidence(runId) {
  return call("finance_flow_evidence", { runId });
}

export async function financeDataSnapshotList() {
  const result = await call("finance_operation_run", { op: "data.snapshots", input: {} });
  return result?.output ?? { snapshots: [] };
}

export async function financeDataSnapshotInspect(snapshotId) {
  const id = String(snapshotId ?? "").trim();
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid snapshot id.");
  const result = await call("finance_operation_run", { op: "data.inspect", input: { snapshotId: id } });
  return result?.output ?? null;
}

export function financeFlowApprovals(runId) {
  return call("finance_flow_approvals", runId ? { runId } : {});
}

export async function financeFlowApprove(approvalId) {
  const id = String(approvalId ?? "").trim();
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid approval id.");
  const actor = await readLocalActor();
  if (!actor.roles.includes("reviewer") && !actor.roles.includes("admin")) throw new Error("This local actor does not have the reviewer role.");
  const dir = (await financeEnv()).YORAITO_APPROVAL_DIR;
  const file = path.join(dir, `${id}.json`);
  const { readFile, writeFile, mkdir, rename } = await import("node:fs/promises");
  const approval = JSON.parse(await readFile(file, "utf8"));
  if (approval.status !== "pending") throw new Error(`Approval ${id} is ${approval.status}.`);
  if (approval.proposedBy === actor.id || approval.proposedBy === actor.name) throw new Error("The proposer cannot approve their own action.");
  const at = new Date().toISOString();
  const decisionHash = sha256({ approval: approval.payloadHash, approver: actor.id, at, decision: "approved" });
  const signature = await signActorDecision({ approval: approval.payloadHash, actorId: actor.id, role: "reviewer", at, decision: "approved" });
  const next = { ...approval, status: "approved", approvedBy: actor.name, approvedById: actor.id, approvedRole: "reviewer", approvedAt: at, decisionHash, decisionSignature: signature };
  await mkdir(dir, { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(next, null, 2), { mode: 0o600 });
  await rename(temporary, file);
  return next;
}

// --- Journal entries: a deterministic form, no model. -------------------------------------------------------------
// The proposer is the signed-in local actor, never text from the form, and approval runs through the same server
// tool as everything else, which enforces the reviewer role and that the proposer cannot approve their own entry.
const JOURNAL_ID = /^[A-Za-z0-9_-]{1,80}$/;

export async function financeJournalPropose(journal) {
  if (!journal || typeof journal !== "object") throw new Error("A journal is required.");
  const actor = await readLocalActor();
  if (!actor.roles.includes("preparer") && !actor.roles.includes("admin")) throw new Error("This local actor does not have the preparer role.");
  // The agent-facing propose tool records the agent as proposer; this form opts in to the one that records the signed-in user.
  return call("finance_journal_propose_as_user", { journal }, undefined, { YORAITO_EXTRA_TOOLS: "finance.journal.propose_as_user" });
}

export function financeJournalList() {
  return call("finance_journal_list", {});
}

export async function financeJournalApprove(proposalId) {
  const id = String(proposalId ?? "").trim();
  if (!JOURNAL_ID.test(id)) throw new Error("Invalid proposal id.");
  const actor = await readLocalActor();
  if (!actor.roles.includes("reviewer") && !actor.roles.includes("admin")) throw new Error("This local actor does not have the reviewer role.");
  // finance_journal_approve is not offered to a model; this person-driven call opts in by name.
  return call("finance_journal_approve", { proposalId: id, approver: actor.name }, undefined, { YORAITO_EXTRA_TOOLS: "finance.journal.approve", YORAITO_ALLOW_SELF_APPROVAL: "1" });
}

export async function financeJournalCommit(proposalId, journal) {
  const id = String(proposalId ?? "").trim();
  if (!JOURNAL_ID.test(id)) throw new Error("Invalid proposal id.");
  const actor = await readLocalActor();
  if (!actor.roles.includes("preparer") && !actor.roles.includes("admin")) throw new Error("This local actor does not have the preparer role.");
  return call("finance_journal_commit", { proposalId: id, journal });
}

export function financeFlowResume(runId, approvalId) {
  return call("finance_flow_resume", { runId, approvalId });
}

export function financeConnectorHealth(id) {
  return call("finance_connector_health", { id });
}

export function financeLocalActor() {
  return readLocalActor().then((actor) => ({ username: actor.name, ...actor }));
}


export function financeFlowRevealArtifact(path) {
  const target = String(path ?? "").trim();
  if (!target) throw new Error("An artifact path is required.");
  shell.showItemInFolder(target);
  return { ok: true, path: target };
}

const ARTIFACT_TEXT_EXTENSIONS = new Set([".csv", ".htm", ".html", ".json", ".log", ".md", ".mdx", ".mmd", ".sql", ".tsv", ".txt", ".xml", ".yaml", ".yml"]);
const ARTIFACT_CONTENT_TYPES = {
  ".csv": "text/csv; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".mdx": "text/markdown; charset=utf-8",
  ".mmd": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".zip": "application/zip",
};

export async function financeArtifactStat(pathInput) {
  const target = String(pathInput ?? "").trim();
  if (!target) throw new Error("An artifact path is required.");
  const { stat } = await import("node:fs/promises");
  try {
    const info = await stat(target);
    return { exists: true, isFile: info.isFile(), size: info.size, updatedAt: info.mtimeMs };
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") {
      return { exists: false, isFile: false, size: 0, updatedAt: null };
    }
    throw error;
  }
}

// The Flows page only opens paths recorded as run outputs. This is a preview bridge, not a general file API.
export async function financeArtifactRead(pathInput) {
  const target = String(pathInput ?? "").trim();
  if (!target) throw new Error("An artifact path is required.");
  const { stat, readFile } = await import("node:fs/promises");
  const info = await stat(target);
  if (!info.isFile()) throw new Error("This artifact is not a file.");
  if (info.size > 50 * 1024 * 1024) throw new Error("This artifact is larger than 50 MB. Open it externally instead.");
  const extension = path.extname(target).toLowerCase();
  const contentType = ARTIFACT_CONTENT_TYPES[extension] ?? "application/octet-stream";
  const bytes = await readFile(target);
  if (ARTIFACT_TEXT_EXTENSIONS.has(extension)) {
    return { kind: "text", data: bytes.toString("utf8"), contentType, updatedAt: info.mtimeMs };
  }
  return { kind: "binary", data: new Uint8Array(bytes), contentType, updatedAt: info.mtimeMs };
}
